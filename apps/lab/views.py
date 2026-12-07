"""apps/lab/views.py — the lab technician's screens and the doctor's test orders.

A test is billed as a price-list service (the hospital admin sets the price in Billing Setup). Ordering a test puts it on the visit's bill; the lab technician can
attach a report only once that bill is paid, at the front desk."""
import base64
import logging

from django.db import transaction
from django.utils import timezone
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from apps.billing.models import BillingService
from apps.billing.services import BillingError, add_visit_charges
from apps.hospital_setup.models import Branch, NextNumber, OptionList
from apps.lab.models import LabReport, LabReportItem, LabRequest, LabTest
from apps.lab.serializers import LabReportSerializer, LabRequestSerializer, LabTestSerializer, SampleTypeSerializer
from core import storage as blob_storage
from core.api.pagination import paginate_queryset
from core.api.permissions import IsDoctor, IsHospitalAdmin, IsHospitalStaff, IsLabTech
from core.api.response import created, error, not_found, success
from core.validation import FileValidationError, validate_data_uri

logger = logging.getLogger(__name__)

_DEFAULT_SAMPLE_TYPES = [("blood", "Blood"), ("urine", "Urine"), ("stool", "Stool"), ("sputum", "Sputum"), ("swab", "Swab"), ("other", "Other")]


def _ensure_sample_types(db):
    """The hospital's sample types, with the usual ones added the first time they are needed."""
    if not OptionList.objects.using(db).filter(list_type=OptionList.LIST_SAMPLE_TYPE).exists():
        for order, (value, label) in enumerate(_DEFAULT_SAMPLE_TYPES):
            OptionList.objects.using(db).get_or_create(list_type=OptionList.LIST_SAMPLE_TYPE, value=value,
                                                       defaults={"label": label, "is_system": True, "sort_order": order})


def _branch_id(request, db):
    branch_id = getattr(request.user, "branch_id", None)
    if branch_id:
        return branch_id
    branch = Branch.objects.using(db).filter(is_active=True).order_by("pk").first()
    return branch.pk if branch else None


class _LabOrAdmin(IsAuthenticated):
    """Lab technician or hospital admin."""
    def has_permission(self, request, view):
        return super().has_permission(request, view) and (IsLabTech().has_permission(request, view) or IsHospitalAdmin().has_permission(request, view))


class LabCatalogView(APIView):
    """GET /api/v1/lab/catalog/ — the tests (active ones unless ?include_inactive=1). POST — add a test: {service, sample_type, turnaround_hours, description?}."""

    def get_permissions(self):
        return [_LabOrAdmin()] if self.request.method == "POST" else [IsAuthenticated(), IsHospitalStaff()]

    def get(self, request):
        db = request.hospital_db
        tests = LabTest.objects.using(db).select_related("service")
        if request.query_params.get("include_inactive") != "1":
            tests = tests.filter(is_active=True)
        return success(data=LabTestSerializer(tests, many=True).data)

    def post(self, request):
        db = request.hospital_db
        _ensure_sample_types(db)
        s = LabTestSerializer(data=request.data, context={"hospital_db": db})
        if not s.is_valid():
            return error("Validation error.", errors=s.errors)
        data = dict(s.validated_data)
        data["name"] = data.get("name") or data["service"].name
        if not data.get("code"):
            branch_id = _branch_id(request, db)
            data["code"] = NextNumber.next(branch_id, "lab_test", db)[0] if branch_id else ""
        test = LabTest.objects.using(db).create(**data)
        from apps.lab.orders import backfill_for_test
        earlier = backfill_for_test(test, db)           # patients already billed for it in the last two weeks
        note = f" {earlier} earlier bill line(s) for it are now in the lab's requests." if earlier else ""
        return created(data=LabTestSerializer(test).data, message="Test added to the catalogue." + note)


class LabTestDetailView(APIView):
    """PATCH /api/v1/lab/catalog/<id>/ — change a test's sample type, turnaround, description, or switch it off."""
    permission_classes = [_LabOrAdmin]

    def patch(self, request, pk):
        db = request.hospital_db
        _ensure_sample_types(db)
        test = LabTest.objects.using(db).select_related("service").filter(pk=pk).first()
        if test is None:
            return not_found("Test not found.")
        s = LabTestSerializer(test, data=request.data, partial=True, context={"hospital_db": db})
        if not s.is_valid():
            return error("Validation error.", errors=s.errors)
        s.save()
        return success(data=LabTestSerializer(test).data, message="Test updated.")


class LabServicesView(APIView):
    """GET /api/v1/lab/catalog/services/ — price-list services that are not yet a lab test, to pick from when adding one. The admin makes the services in Billing Setup."""
    permission_classes = [_LabOrAdmin]

    def get(self, request):
        db = request.hospital_db
        taken = LabTest.objects.using(db).values_list("service_id", flat=True)
        services = BillingService.objects.using(db).filter(is_active=True).exclude(pk__in=list(taken)).select_related("category").order_by("category__name", "name")
        return success(data=[{"id": s.pk, "name": s.name, "category": s.category.name if s.category_id else "", "unit_price": str(s.unit_price)} for s in services])


class SampleTypeListCreateView(APIView):
    """GET /api/v1/lab/sample-types/ — the hospital's sample types. POST {name} — add one."""

    def get_permissions(self):
        return [_LabOrAdmin()] if self.request.method == "POST" else [IsAuthenticated(), IsHospitalStaff()]

    def get(self, request):
        db = request.hospital_db
        _ensure_sample_types(db)
        types = OptionList.objects.using(db).filter(list_type=OptionList.LIST_SAMPLE_TYPE)
        if request.query_params.get("include_inactive") != "1":
            types = types.filter(is_active=True)
        return success(data=SampleTypeSerializer(types, many=True).data)

    def post(self, request):
        db = request.hospital_db
        s = SampleTypeSerializer(data=request.data)
        if not s.is_valid():
            return error("Validation error.", errors=s.errors)
        data = dict(s.validated_data)
        value = "".join(ch for ch in data["label"].lower().replace(" ", "_") if ch.isalnum() or ch == "_")[:20]
        if not value or OptionList.objects.using(db).filter(list_type=OptionList.LIST_SAMPLE_TYPE, value=value).exists():
            return error("A sample type with that name already exists.", errors={"name": "Already there."})
        obj = OptionList.objects.using(db).create(list_type=OptionList.LIST_SAMPLE_TYPE, value=value, is_system=False, **data)
        return created(data=SampleTypeSerializer(obj).data, message="Sample type added.")


class SampleTypeDetailView(APIView):
    """PATCH /api/v1/lab/sample-types/<id>/ — rename or switch off a sample type (the usual ones cannot be switched off)."""
    permission_classes = [_LabOrAdmin]

    def patch(self, request, pk):
        db = request.hospital_db
        obj = OptionList.objects.using(db).filter(pk=pk, list_type=OptionList.LIST_SAMPLE_TYPE).first()
        if obj is None:
            return not_found("Sample type not found.")
        if obj.is_system and request.data.get("is_active") is False:
            return error("This is one of the usual sample types: it cannot be switched off.")
        s = SampleTypeSerializer(obj, data=request.data, partial=True)
        if not s.is_valid():
            return error("Validation error.", errors=s.errors)
        for attr, val in s.validated_data.items():
            setattr(obj, attr, val)
        obj.save(using=db)
        return success(data=SampleTypeSerializer(obj).data, message="Sample type updated.")


class LabRequestListCreateView(APIView):
    """GET /api/v1/lab/requests/ — filter by encounter_id, appointment_id, patient_id, status, payment (paid|pending). POST — a doctor orders tests for a consultation:
    {encounter_id, tests: [test ids], urgency?, clinical_notes?}. The tests go on the visit's bill."""

    def get_permissions(self):
        return [IsAuthenticated(), IsDoctor()] if self.request.method == "POST" else [IsAuthenticated(), IsHospitalStaff()]

    def get(self, request):
        db = request.hospital_db
        qs = LabRequest.objects.using(db).select_related("test", "test__service", "patient", "invoice", "requested_by").order_by("-ordered_at")
        for param, field in (("encounter_id", "encounter_id"), ("appointment_id", "appointment_id"), ("patient_id", "patient_id"), ("status", "status")):
            if value := request.query_params.get(param):
                qs = qs.filter(**{field: value})
        payment = request.query_params.get("payment")
        if payment == "paid":
            qs = qs.filter(invoice__status="paid")
        elif payment == "pending":
            qs = qs.exclude(invoice__status="paid")
        page_items, meta = paginate_queryset(request, qs)
        patients = [r.patient for r in page_items]
        for p in patients[:1]:
            p.get_patient_details(batch=patients)
        return success(data={"results": LabRequestSerializer(page_items, many=True).data, "pagination": meta})

    def post(self, request):
        """A doctor orders tests in a consultation. Putting a test on the visit's bill is what makes the request for the lab (see apps/lab/orders.py), so this adds the
        tests to the bill and then marks the requests it made with the doctor's urgency and notes."""
        from apps.opd.models import OPDEncounter
        db = request.hospital_db
        encounter_id = request.data.get("encounter_id")
        if not encounter_id:
            return error("encounter_id is required.", errors={"encounter_id": "Required."})
        enc = OPDEncounter.objects.using(db).select_related("appointment__patient", "appointment__branch_department__branch").filter(pk=encounter_id).first()
        if enc is None:
            return not_found("Encounter not found.")
        test_ids = request.data.get("tests") or ([request.data.get("test_id")] if request.data.get("test_id") else [])
        if not test_ids:
            return error("At least one test is required.", errors={"tests": "Required."})
        try:
            wanted = {int(t) for t in test_ids}
        except (TypeError, ValueError):
            return error("Check the tests.", errors={"tests": "Not test ids."})
        tests = list(LabTest.objects.using(db).select_related("service").filter(pk__in=wanted, is_active=True, service__is_active=True))
        if len(tests) != len(wanted):
            return error("One of the tests is not available. Please refresh the list and try again.")
        urgency = request.data.get("urgency") if request.data.get("urgency") in ("routine", "urgent") else "routine"

        try:
            with transaction.atomic(using=db):
                before = set(LabRequest.objects.using(db).filter(appointment_id=enc.appointment_id).values_list("pk", flat=True))
                add_visit_charges(enc.appointment, db, [{"service": t.service_id, "quantity": 1} for t in tests], request.user.pk, request.user.pk)
                made = LabRequest.objects.using(db).filter(appointment_id=enc.appointment_id).exclude(pk__in=before)
                made.update(urgency=urgency, clinical_notes=request.data.get("clinical_notes", ""), requested_by_id=request.user.pk, encounter=enc)
                rows = list(LabRequest.objects.using(db).select_related("test", "test__service", "patient", "invoice").filter(pk__in=[r.pk for r in made]))
        except BillingError as exc:
            return error(str(exc))
        if len(rows) != len(tests):
            return error("The tests could not be put on the bill. Please try again.")
        return created(data=LabRequestSerializer(rows, many=True).data, message=f"{len(rows)} test(s) ordered and added to the bill.")


class LabRequestLookupView(APIView):
    """GET /api/v1/lab/requests/lookup/?request_number=LR-000123"""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request):
        number = (request.query_params.get("request_number") or "").strip()
        if not number:
            return error("request_number is required.")
        req = LabRequest.objects.using(request.hospital_db).select_related("test", "test__service", "patient", "invoice").filter(request_number__iexact=number).first()
        if req is None:
            return not_found("No lab request found for that number.")
        return success(data=LabRequestSerializer(req).data)


class LabRequestStatusView(APIView):
    """PATCH /api/v1/lab/requests/<id>/status/ {status} — the lab technician moves a sample through ordered, collected, processing (or cancels it).
    A request becomes completed when its report is delivered."""
    permission_classes = [IsAuthenticated, IsLabTech]

    def patch(self, request, pk):
        db = request.hospital_db
        req = LabRequest.objects.using(db).select_related("test", "test__service", "patient", "invoice").filter(pk=pk).first()
        if req is None:
            return not_found("Lab request not found.")
        new = request.data.get("status")
        if new not in (LabRequest.STATUS_ORDERED, LabRequest.STATUS_COLLECTED, LabRequest.STATUS_PROCESSING, LabRequest.STATUS_CANCELLED):
            return error("Choose ordered, collected, processing or cancelled. A request is completed by delivering its report.", errors={"status": "Invalid choice."})
        if req.status == LabRequest.STATUS_COMPLETED:
            return error("This request is already completed.")
        req.status = new
        fields = ["status"]
        if new == LabRequest.STATUS_COLLECTED and not req.collected_at:
            req.collected_at = timezone.now()
            fields.append("collected_at")
        req.save(using=db, update_fields=fields)
        return success(data=LabRequestSerializer(req).data, message="Status updated.")


class LabReportUploadView(APIView):
    """POST /api/v1/lab/requests/<id>/report/ {result_summary?, file_data?, items?, deliver?} — save a report, or deliver it to the patient.
    Allowed only once the bill the test is on has been paid at the front desk."""
    permission_classes = [IsAuthenticated, IsLabTech]

    def post(self, request, pk):
        db = request.hospital_db
        req = LabRequest.objects.using(db).select_related("test", "patient", "invoice").filter(pk=pk).first()
        if req is None:
            return not_found("Lab request not found.")
        if req.status == LabRequest.STATUS_CANCELLED:
            return error("This request was cancelled.")
        if not req.is_cleared:
            return error("The bill for this test has not been paid yet. Ask the patient to pay at the front desk, then attach the report.",
                         errors={"payment": "Pending."}, status=409)

        report = LabReport.objects.using(db).filter(request=req).first()
        if report is None:
            number = NextNumber.next(req.branch_id, "lab_report", db)[0]
            report = LabReport(request=req, patient=req.patient, report_number=number)
        report.result_summary = request.data.get("result_summary", report.result_summary)

        if file_data := request.data.get("file_data"):
            try:
                mime = validate_data_uri(file_data)
            except FileValidationError as exc:
                return error(str(exc), errors={"file_data": str(exc)})
            from apps.hospital_setup.models import hospital_folder
            details = req.patient.get_patient_details()
            identity = blob_storage.identity_slug(name=details.get("full_name", ""), identifier=req.patient.awpid)
            old = report.file_url
            try:
                report.file_url = blob_storage.upload_data_uri(file_data, prefix=f"lab-reports/{hospital_folder(db)}", mime_type=mime, category="lab-report", identity=identity)
            except blob_storage.StorageError as exc:
                return error(str(exc), errors={"file_data": str(exc)})
            if old:
                blob_storage.delete(old)
            report.mime_type = mime
            report.file_name = blob_storage.display_file_name("lab-report", mime, detail=req.test.name, name=details.get("full_name", ""), identifier=req.patient.awpid)
        report.performed_by_id = request.user.pk

        deliver = bool(request.data.get("deliver"))
        if deliver:
            if not report.file_url:
                return error("Attach a report file before delivering: a summary alone cannot be shared with the patient.", errors={"file_data": "Required to deliver."})
            report.status = LabReport.STATUS_DELIVERED
            report.delivered_at = timezone.now()
        report.save(using=db)

        items = request.data.get("items") or []
        if items:
            LabReportItem.objects.using(db).filter(report=report).delete()
            for it in items:
                LabReportItem.objects.using(db).create(
                    report=report, parameter_name=str(it.get("parameter_name", ""))[:100], result_value=str(it.get("result_value", ""))[:100], unit=str(it.get("unit", ""))[:30],
                    reference_range=str(it.get("reference_range", ""))[:100], is_abnormal=bool(it.get("is_abnormal")))

        if deliver:
            req.status = LabRequest.STATUS_COMPLETED
            req.save(using=db, update_fields=["status"])
            try:
                from apps.lab.archive import publish_report
                # the file just uploaded is already in hand: no need to download it from storage again
                raw = base64.b64decode(file_data.split(",", 1)[1]) if file_data and "," in file_data else None
                publish_report(report, db, request.hospital_id, file_bytes=raw)
            except Exception:
                logger.exception("lab: could not publish report %s to the patient", report.pk)
        return created(data=LabReportSerializer(report).data, message="Report delivered." if deliver else "Report saved as a draft.")
