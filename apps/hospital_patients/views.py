"""apps/hospital_patients/views.py"""

from django.utils import timezone
import logging
import re

from rest_framework.views import APIView
from rest_framework.permissions import IsAuthenticated

from core.api.response import success, created, error, not_found
from core.api.idempotency import OnceOnly
from core.api.pagination import paginate_queryset
from core import storage as blob_storage

logger = logging.getLogger(__name__)
from core.api.permissions import IsHospitalStaff, IsDoctorOrNurse, IsFrontDesk

from apps.hospital_patients.serializers import (
    PatientRegisterSerializer,
    PatientDetailSerializer,
    PatientEditSerializer,
    PatientSearchSerializer,
)
from apps.hospital_patients.services import PatientService
from apps.hospital_patients.models import HospitalPatient


class PatientRegisterView(OnceOnly, APIView):
    """POST /api/v1/patients/register/"""
    permission_classes = [IsAuthenticated, IsFrontDesk | IsHospitalStaff]

    def post(self, request):
        serializer = PatientRegisterSerializer(data=request.data)
        if not serializer.is_valid():
            return error(message="Validation error.", errors=serializer.errors)
        try:
            patient = PatientService.register(
                data=serializer.validated_data,
                hospital_id=request.hospital_id,
                db_name=request.hospital_db,
                request=request,
            )
        except ValueError as exc:
            return error(message=str(exc))
        except Exception as exc:
            logger.exception("Patient registration failed: %s", exc)
            return error(
                message=f"Registration failed: {exc}",
                status=500,
            )

        from apps.hospital_setup.compliance_services import log_action
        log_action(request, request.hospital_db, action="patient.register",
                    resource_type="Patient", resource_id=patient.pk, patient_id=patient)

        return created(
            data=PatientDetailSerializer(patient).data,
            message="Patient registered successfully.",
        )


class PatientLookupView(APIView):
    """GET /api/v1/patients/lookup/?mobile= — the person with this mobile; or ?full_name=&date_of_birth=&gender= — {matches: [...]}, this
    hospital's patients who may be the same person (PatientService.possible_matches)."""
    permission_classes = [IsAuthenticated, IsFrontDesk | IsHospitalStaff]

    def get(self, request):
        if "full_name" in request.query_params:
            from apps.hospital_patients.services import _search_date
            dob = (request.query_params.get("date_of_birth") or "").strip()
            born = _search_date(dob) if dob else None
            matches = PatientService.possible_matches(request.query_params.get("full_name"), born, request.query_params.get("gender") or "",
                                                      request.hospital_db)
            return success(data={"matches": matches})
        mobile = (request.query_params.get("mobile") or "").strip()
        if len(mobile) < 6:
            return success(data={"exists_in_network": False, "already_registered_here": False})
        result = PatientService.lookup_by_mobile(mobile_raw=mobile, db_name=request.hospital_db)
        return success(data=result)


class PatientAttachNetworkView(APIView):
    """Attach a searched Atomwalk identity to this hospital for a visit."""
    permission_classes = [IsAuthenticated, IsFrontDesk | IsHospitalStaff]

    def post(self, request):
        mobile = (request.data.get("mobile") or "").strip()
        branch_id = request.data.get("branch_id") or getattr(request.user, "branch_id", None)
        if not mobile or not branch_id:
            return error("mobile and an active branch are required.")
        try:
            patient = PatientService.attach_network_patient(mobile, int(branch_id), request.hospital_db)
        except ValueError as exc:
            return error(str(exc))
        return success(data=PatientDetailSerializer(patient).data, message="Atomwalk patient ready for booking.")


class PatientSearchView(APIView):
    """GET /api/v1/patients/search/?q=&branch_id="""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request):
        query     = request.query_params.get("q", "").strip()
        branch_id = request.query_params.get("branch_id")
        if query and len(query) < 2:
            return error(message="Search query must be at least 2 characters.")
        qs = PatientService.search(
            query=query,
            branch_id=int(branch_id) if branch_id else None,
            db_name=request.hospital_db,
        )

        # Two callers share this endpoint:
        if "page" in request.query_params:
            page_items, meta = paginate_queryset(request, qs)
            for p in page_items[:1]:
                p.get_patient_details(batch=page_items)
            return success(data={
                "results": PatientSearchSerializer(page_items, many=True).data,
                "pagination": meta,
                "is_browse": not query,
            })

        total_matches = qs.count()
        limit = 50
        # Name order: the names are in the shared record, so the matches (the most recent 500 at most) are sorted here
        found = list(qs[:500])
        for p in found[:1]:
            p.get_patient_details(batch=found)
        found.sort(key=lambda p: (p.get_patient_details()["full_name"] or "").lower())

        # If nothing matched locally and the query looks like a mobile
        network_match = None
        digits = "".join(ch for ch in query if ch.isdigit())
        looks_like_mobile = re.fullmatch(r"[+\d\s-]+", query) is not None      # an AWPID or a name with digits is not a number
        if total_matches == 0 and len(digits) >= 6 and looks_like_mobile:
            try:
                result = PatientService.lookup_by_mobile(mobile_raw=query, db_name=request.hospital_db)
            except ValueError:                                                   # digits that are not a valid mobile number
                result = {}
            if result.get("exists_in_network") and not result.get("already_registered_here"):
                network_match = {
                    "full_name": result.get("full_name"),
                    "date_of_birth": result.get("date_of_birth"),
                    "gender": result.get("gender"),
                }

        return success(data={
            "results": PatientSearchSerializer(found[:limit], many=True).data,
            "total_matches": total_matches,
            "truncated": total_matches > limit,
            "is_browse": not query,
            "network_match": network_match,
        })


class PatientFamilyTreeView(APIView):
    """GET /api/v1/patients/family-tree/?awpid="""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request):
        awpid = (request.query_params.get("awpid") or "").strip()
        if not awpid:
            return error(message="awpid is required.")
        result = PatientService.get_family_tree(awpid=awpid, db_name=request.hospital_db)
        return success(data=result)


class PatientActivityStatusView(APIView):
    """PATCH /api/v1/patients/<id>/activity-status/   {"activity_status": "A" | "NA"}
    Front desk brings back a patient the hospital had marked inactive (or marks one inactive). Reactivating counts as activity today, so the patient stays
    active for a full new period."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def patch(self, request, pk):
        status = request.data.get("activity_status")
        if status not in (HospitalPatient.ACTIVITY_ACTIVE, HospitalPatient.ACTIVITY_INACTIVE):
            return error("activity_status must be A (active) or NA (inactive).", errors={"activity_status": "Invalid."})
        patient = HospitalPatient.objects.using(request.hospital_db).filter(pk=pk).first()
        if patient is None:
            return not_found("Patient not found.")
        patient.activity_status = status
        fields = ["activity_status", "updated_at"]
        if status == HospitalPatient.ACTIVITY_ACTIVE:
            patient.last_activity_on = timezone.localdate()
            fields.append("last_activity_on")
        patient.save(using=request.hospital_db, update_fields=fields)
        from apps.hospital_setup.compliance_services import log_action
        log_action(request, request.hospital_db, action="patient.activity_status", resource_type="Patient", resource_id=patient.pk, patient_id=patient)
        return success(data={"patient_id": patient.pk, "activity_status": patient.activity_status, "last_activity_on": patient.last_activity_on},
                       message="Patient is active again." if status == HospitalPatient.ACTIVITY_ACTIVE else "Patient marked inactive.")


class PatientDetailView(APIView):
    """GET /api/v1/patients/<id>/   PATCH /api/v1/patients/<id>/ (front desk and hospital admin: contact details, or identity with a reason)"""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request, pk):
        try:
            patient = HospitalPatient.objects.using(request.hospital_db).get(pk=pk)
        except HospitalPatient.DoesNotExist:
            return not_found("Patient not found.")

        from apps.hospital_setup.compliance_services import log_action
        log_action(request, request.hospital_db, action="patient.view",
                    resource_type="Patient", resource_id=patient.pk, patient_id=patient)

        return success(data=PatientDetailSerializer(patient).data)

    def patch(self, request, pk):
        from core.api.permissions import _acts_as, ROLE_FRONT_DESK, ROLE_HOSPITAL_ADMIN
        from django.db import transaction
        from apps.hospital_patients.services import _normalize_gender
        from apps.patients.models import Patient

        if not _acts_as(request.user, ROLE_FRONT_DESK, ROLE_HOSPITAL_ADMIN):
            return error(message="Only front desk or the hospital admin can edit a patient's details.", status=403)
        db = request.hospital_db
        try:
            hp = HospitalPatient.objects.using(db).get(pk=pk)
        except HospitalPatient.DoesNotExist:
            return not_found("Patient not found.")
        person = Patient.objects.using("default").filter(awpid=hp.awpid).first()
        if person is None:
            return not_found("This patient has no shared record.")

        data = request.data.dict() if hasattr(request.data, "dict") else dict(request.data)
        if "gender" in data:
            data["gender"] = _normalize_gender(str(data["gender"]))
        ser = PatientEditSerializer(data=data)
        if not ser.is_valid():
            return error(message="Validation error.", errors=ser.errors)
        new = ser.validated_data
        reason = (new.pop("reason", "") or "").strip()
        if "mobile" in new:
            # the main mobile is the patient's sign-in, changed from their own app: the desk only adds one for a patient who has none yet
            # (registered in an emergency). For anyone else it is ignored, as before.
            mobile = new.pop("mobile")
            if not person.mobile and not person.is_dependent:
                from core.validation import stored_mobile
                try:
                    mobile = stored_mobile(mobile)
                except ValueError:
                    return error(message="Enter a valid 10-digit mobile number.", errors={"mobile": ["Enter a valid 10-digit mobile number."]})
                if Patient.objects.using("default").filter(mobile=mobile, is_dependent=False).exclude(pk=person.pk).exists():
                    return error(message="Another patient is already registered with this mobile number.", errors={"mobile": ["Already in use."]})
                new["mobile"] = mobile

        changes = {}
        for field, value in new.items():
            old = getattr(person, field)
            if (old or "") != (value or ""):
                changes[field] = (old, value)
        if not changes:
            return success(data=PatientDetailSerializer(hp).data, message="Nothing was changed.")

        identity_changed = [f for f in PatientEditSerializer.IDENTITY_FIELDS if f in changes]
        if identity_changed and len(reason) < 3:
            return error(message="Say why the name, date of birth or gender is being changed.", errors={"reason": ["A reason is required to change the patient's name, date of birth or gender."]})

        with transaction.atomic(using="default"):
            for field, (_, value) in changes.items():
                setattr(person, field, value)
            person.save(using="default", update_fields=list(changes))
        # a patient whose app account is closed keeps the copy their hospital holds; keep that copy in step
        snap = hp.patient_identity_snapshot
        if snap and any(f in changes for f in PatientEditSerializer.IDENTITY_FIELDS):
            for f in PatientEditSerializer.IDENTITY_FIELDS:
                if f in changes:
                    v = changes[f][1]
                    snap[f] = v.isoformat() if hasattr(v, "isoformat") else v
            hp.patient_identity_snapshot = snap
        hp.updated_by_id = getattr(request.user, "id", None)
        hp.save(using=db, update_fields=["patient_identity_snapshot", "updated_by", "updated_at"] if snap else ["updated_by", "updated_at"])

        from apps.hospital_setup.compliance_services import log_action
        shown = lambda v: v.isoformat() if hasattr(v, "isoformat") else v
        log_action(request, db, action="patient.update", resource_type="Patient", resource_id=hp.pk, patient_id=hp,
                   metadata={"changed": {f: [shown(o), shown(n)] for f, (o, n) in changes.items()}, "reason": reason})
        hp.__dict__.pop("_patient_details", None)
        return success(data=PatientDetailSerializer(hp).data, message="Patient details updated.")


class PatientHistoryView(APIView):
    """GET /api/v1/patients/<id>/history/"""
    permission_classes = [IsAuthenticated, IsDoctorOrNurse]

    def get(self, request, pk):
        try:
            patient = HospitalPatient.objects.using(request.hospital_db).get(pk=pk)
        except HospitalPatient.DoesNotExist:
            return not_found("Patient not found.")

        history = PatientService.get_shared_history(awpid=patient.awpid)

        from apps.hospital_setup.compliance_services import log_action
        log_action(request, request.hospital_db, action="patient.history.view",
                    resource_type="Patient", resource_id=patient.pk, patient_id=patient)

        return success(data=history)


class PatientDocumentDetailView(APIView):
    """GET /api/v1/patients/documents/<doc_id>/"""
    permission_classes = [IsAuthenticated, IsDoctorOrNurse]

    def get(self, request, doc_id):
        from apps.documents.models import MedicalDocument
        try:
            doc = MedicalDocument.objects.using("default").get(pk=doc_id)
        except MedicalDocument.DoesNotExist:
            return not_found("Document not found.")

        from apps.hospital_setup.compliance_services import log_action
        log_action(request, request.hospital_db, action="patient.document.view",
                    resource_type="SharedDocument", resource_id=doc.pk)

        # Rows written before object storage (and the consult-pad's no-S3
        want_download = (request.query_params.get("download") or "").lower() in ("1", "true", "yes")
        from apps.documents.lib_documents import display_name, download_name, mime_of
        dl_name = download_name(doc)
        file_data = blob_storage.signed_url(doc.file_name.name, download_name=dl_name if want_download else None)

        return success(data={
            "medical_document_id": doc.pk, "title": display_name(doc), "doc_type": doc.doc_classification,
            "file_name": display_name(doc), "mime_type": mime_of(doc),
            "file_data": file_data, "created_at": doc.created_at,
            "download": want_download,
        })


class PatientLabResultDetailView(APIView):
    """GET /api/v1/patients/lab-results/<result_id>/"""
    permission_classes = [IsAuthenticated, IsDoctorOrNurse]

    def get(self, request, result_id):
        from apps.documents.models import LabResult
        try:
            r = LabResult.objects.using("default").select_related("document").get(pk=result_id)
        except LabResult.DoesNotExist:
            return not_found("Lab result not found.")

        from apps.hospital_setup.compliance_services import log_action
        log_action(request, request.hospital_db, action="patient.lab_result.view",
                    resource_type="LabResult", resource_id=r.pk)

        from apps.documents.lib_documents import mime_of
        return success(data={
            "id": r.pk, "test_name": r.test_name, "result_summary": r.result_summary,
            "mime_type": mime_of(r.document) if r.document_id else "",
            "file_data": blob_storage.signed_url(r.document.file_name.name) if r.document_id else "", "delivered_at": r.delivered_at,
        })



class GuardianCodeView(APIView):
    """POST /api/v1/patients/guardian-code/ — {guardian_awpid}: email a one-time code to the guardian so the front desk can confirm they are the one linking a child
    to their account (DPDP Act section 9(1)). The desk enters the code when registering the child."""
    permission_classes = [IsAuthenticated, IsFrontDesk | IsHospitalStaff]

    def post(self, request):
        from apps.patients.models import Patient
        from core.auth import otp
        from core.messaging import send_otp_email

        awpid = str(request.data.get("guardian_awpid", "")).strip()
        guardian = Patient.objects.using("default").filter(awpid=awpid).first() if awpid else None
        if guardian is None:
            return error("Find the guardian first.")
        email = (guardian.email or "").strip().lower()
        if not email:
            return error("The guardian has no email on file, so a code cannot be sent. If the guardian is here with you, confirm that instead.")
        try:
            code, _channel = otp.create_otp(otp.Purpose.GUARDIAN_LINK, f"guardian-link:{guardian.awpid}")
        except otp.OTPError as exc:
            return error(exc.message)
        except Exception:
            return error("The code service is not running, so a code cannot be sent right now.")
        if not send_otp_email(email, code, "linking a family member to your Atomwalk account"):
            return error("The code could not be emailed just now. Please try again in a minute.")
        return success(data={"sent_to": otp.mask_identifier(email)}, message="Code sent to the guardian.")
