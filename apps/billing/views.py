import csv
import io
import logging
import threading

from django.conf import settings
from decimal import Decimal, InvalidOperation
from datetime import date, timedelta

from rest_framework.views import APIView
from rest_framework.permissions import IsAuthenticated
from django.utils import timezone
from django.db import transaction
from django.db.models import Sum
from django.utils.dateparse import parse_datetime

from core.api.response import success, created, error, not_found
from core.api.permissions import IsHospitalStaff, IsHospitalAdmin
from core.api.pagination import paginate_list, paginate_queryset
from apps.hospital_setup.models import NextNumber
from apps.billing.serializers import (
    InvoiceSerializer,
    InvoiceItemSerializer,
    PaymentSerializer,
    BillingServiceSerializer,
    ServiceCategorySerializer,
    PaymentModeOptionSerializer,
)
from core.api.dropdown_views import DropdownListCreateView, DropdownDetailView
from apps.billing.services import (BillingError, add_line, add_payment, cancel_invoice, lines_of, money, payments_of,
                                   recompute_invoice_totals, registration_fee_charged, registration_fee_service, sell_package_if_any, new_line)
from apps.billing.models import ServiceCategory, BillingService, Invoice, InvoiceItem, Payment
from apps.billing.invoice_email import maybe_email_invoice
from apps.hospital_setup.models import OptionList


def _single_registration_fee(db, data, svc_pk=None):
    """Only one service is the registration fee: making this one it frees the previous one. An inactive service cannot be it."""
    if data.get("is_active") is False:
        data["is_registration_fee"] = False
    if data.get("is_registration_fee"):
        others = BillingService.objects.using(db).filter(is_registration_fee=True)
        BillingService.objects.using(db).filter(pk__in=[o.pk for o in others if o.pk != svc_pk]).update(is_registration_fee=False)


def _service_clash(db, data, exclude_pk=None):
    """An error message when another service already has this name or code, else None."""
    others = BillingService.objects.using(db).exclude(pk=exclude_pk) if exclude_pk else BillingService.objects.using(db)
    if data.get("name") and others.filter(name=data["name"]).exists():
        return {"name": ["A service with this name already exists."]}
    if data.get("code") and others.filter(code=data["code"]).exists():
        return {"code": ["A service with this code already exists."]}
    return None


logger = logging.getLogger(__name__)


def _params(request):
    """The hospital's billing settings (default tax)."""
    from apps.hospital_master.models import Hospital
    from apps.hospital_master.services import parameters_of

    return parameters_of(Hospital.objects.using("default").get(pk=request.hospital_id))


class BillingServiceListView(APIView):
    """GET  /api/v1/billing/services/  — list the active price catalog (any staff)"""
    def get_permissions(self):
        if self.request.method == "GET":
            return [IsAuthenticated(), IsHospitalStaff()]
        return [IsAuthenticated(), IsHospitalAdmin()]

    def get(self, request):
        services = BillingService.objects.using(request.hospital_db).filter(is_active=True).select_related("category")
        return success(data=BillingServiceSerializer(services, many=True).data)

    def post(self, request):
        s = BillingServiceSerializer(data=request.data, db=request.hospital_db)
        if not s.is_valid():
            return error("Validation error.", errors=s.errors)
        if clash := _service_clash(request.hospital_db, s.validated_data):
            return error("Validation error.", errors=clash)
        with transaction.atomic(using=request.hospital_db):
            _single_registration_fee(request.hospital_db, s.validated_data)
            svc = BillingService(**s.validated_data)
            svc.save(using=request.hospital_db)
        return created(data=BillingServiceSerializer(svc).data, message="Service added.")


class BillingServiceUploadView(APIView):
    """POST /api/v1/billing/services/upload/ — add or update the price list in one go.

    Send a CSV file (field "file") with the columns code, name, category, unit_price, tax_rate, is_active,
    or JSON {"services": [...]} with the same keys. A row whose code already exists updates that service. Nothing is saved if any row is wrong."""
    permission_classes = [IsAuthenticated, IsHospitalAdmin]

    @staticmethod
    def _rows(request):
        upload = request.FILES.get("file")
        if upload is None:
            return request.data.get("services") or []
        text = upload.read().decode("utf-8-sig")
        return [{k.strip(): (v or "").strip() for k, v in row.items() if k} for row in csv.DictReader(io.StringIO(text))]

    def post(self, request):
        rows = self._rows(request)
        if not rows:
            return error("No price-list rows were sent.")
        db = request.hospital_db
        problems, parsed = {}, []
        for number, row in enumerate(rows, start=1):
            row = {k: v for k, v in row.items() if v != ""}
            if "is_active" in row:
                row["is_active"] = str(row["is_active"]).lower() in ("true", "1", "yes", "y")
            known = BillingService.objects.using(db).filter(code=row["code"]).first() if row.get("code") else None
            s = BillingServiceSerializer(known, data=row, partial=known is not None, db=db)
            if not s.is_valid():
                problems[number] = s.errors
            elif not s.validated_data.get("code"):
                problems[number] = {"code": ["Every row needs a code."]}
            elif clash := _service_clash(db, s.validated_data, known.pk if known else None):
                problems[number] = clash
            else:
                parsed.append(s.validated_data)
        if len({p["code"] for p in parsed}) != len(parsed):
            problems["file"] = {"code": ["A code appears more than once."]}
        names = [p["name"] for p in parsed if p.get("name")]
        if len(set(names)) != len(names):
            problems["file"] = {"name": ["A name appears more than once."]}
        if problems:
            return error("The price list was not saved.", errors=problems)
        added = updated = 0
        with transaction.atomic(using=db):
            for data in parsed:
                _, was_added = BillingService.objects.using(db).update_or_create(code=data["code"], defaults=data)
                added, updated = added + was_added, updated + (not was_added)
        return success(data={"added": added, "updated": updated}, message="Price list saved.")


class BillingServiceDetailView(APIView):
    """PATCH  /api/v1/billing/services/{id}/ — edit name/price/tax/category"""
    permission_classes = [IsAuthenticated, IsHospitalAdmin]

    def _get(self, request, pk):
        try:
            return BillingService.objects.using(request.hospital_db).get(pk=pk)
        except BillingService.DoesNotExist:
            return None

    def patch(self, request, pk):
        svc = self._get(request, pk)
        if not svc:
            return not_found("Service not found.")
        s = BillingServiceSerializer(svc, data=request.data, partial=True, db=request.hospital_db)
        if not s.is_valid():
            return error("Validation error.", errors=s.errors)
        if clash := _service_clash(request.hospital_db, s.validated_data, svc.pk):
            return error("Validation error.", errors=clash)
        with transaction.atomic(using=request.hospital_db):
            _single_registration_fee(request.hospital_db, s.validated_data, svc.pk)
            for attr, val in s.validated_data.items():
                setattr(svc, attr, val)
            svc.save(using=request.hospital_db)
        return success(data=BillingServiceSerializer(svc).data, message="Service updated.")

    def delete(self, request, pk):
        svc = self._get(request, pk)
        if not svc:
            return not_found("Service not found.")
        svc.is_active = False
        svc.is_registration_fee = False
        svc.save(using=request.hospital_db, update_fields=["is_active", "is_registration_fee"])
        return success(message="Service deactivated.")


class ServiceCategoryListCreateView(DropdownListCreateView):
    """GET/POST /api/v1/billing/service-categories/"""
    model = ServiceCategory
    serializer_class = ServiceCategorySerializer
    identity_field = "name"
    model_field = "name"


class ServiceCategoryDetailView(DropdownDetailView):
    """PATCH/DELETE /api/v1/billing/service-categories/{id}/"""
    model = ServiceCategory
    serializer_class = ServiceCategorySerializer
    identity_field = "name"
    model_field = "name"


class PaymentModeListCreateView(DropdownListCreateView):
    """GET/POST /api/v1/billing/payment-modes/"""
    model = OptionList
    list_type = OptionList.LIST_PAYMENT_MODE
    serializer_class = PaymentModeOptionSerializer
    identity_field = "name"
    model_field = "label"


class PaymentModeDetailView(DropdownDetailView):
    """PATCH/DELETE /api/v1/billing/payment-modes/{id}/"""
    model = OptionList
    list_type = OptionList.LIST_PAYMENT_MODE
    serializer_class = PaymentModeOptionSerializer
    identity_field = "name"
    model_field = "label"
    # A hospital can genuinely not want to offer e.g. "Credit" or "Online" -
    system_can_deactivate = True


class InvoiceListCreateView(APIView):
    """GET  /api/v1/billing/invoices/  — list invoices (optionally filter by"""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request):
        qs = Invoice.objects.using(request.hospital_db).select_related("patient").prefetch_related("i_items").order_by("-created_at")
        if pid := request.query_params.get("patient_id"):
            qs = qs.filter(patient_id=pid)
        if status_filter := request.query_params.get("status"):
            qs = qs.filter(status=status_filter)
        if appointment_id := request.query_params.get("appointment_id"):
            qs = qs.filter(appointment_id=appointment_id)
        page_items, meta = paginate_queryset(request, qs)
        patients = [i.patient for i in page_items]
        for p in patients[:1]:
            p.get_patient_details(batch=patients)             # the whole page at once
        return success(data={
            "results": InvoiceSerializer(page_items, many=True).data,
            "pagination": meta,
        })

    def post(self, request):
        with transaction.atomic(using=request.hospital_db):
            return self._create(request)

    def _create(self, request):
        db = request.hospital_db
        branch_id = request.data.get("branch")

        # A bill is made for a visit, and only for a visit: the patient, the doctor, the department and the branch all come from it. A corrected bill
        # (one that replaces a cancelled bill) stays on the visit the cancelled bill was for.
        appointment_id = request.data.get("appointment_id")
        old = None
        if request.data.get("replaces"):
            old = Invoice.objects.using(db).filter(pk=request.data["replaces"], status=Invoice.STATUS_CANCELLED).first()
            if old is None:
                return error("The bill to replace must be a cancelled bill.", errors={"replaces": "Not a cancelled bill."})
            appointment_id = appointment_id or old.appointment_id
        if not appointment_id:
            return error("A bill can only be made for a visit. Create the visit first, then bill it.", errors={"appointment_id": "A bill needs a visit."})

        from apps.opd.models import Appointment
        try:
            appt = Appointment.objects.using(db).select_related("branch_department").get(pk=appointment_id)
        except (Appointment.DoesNotExist, ValueError, TypeError):
            return error("Visit not found.", errors={"appointment_id": "Not a visit."})
        patient_pk = appt.patient_id
        branch_id = branch_id or appt.branch_department.branch_id
        existing = Invoice.objects.using(db).filter(appointment=appt).exclude(status=Invoice.STATUS_CANCELLED).first()
        if existing is not None:
            return error(f"This visit already has a bill ({existing.invoice_number}). Open that bill to add anything to it, or cancel it first to make a new one.", errors={"appointment_id": "Already billed."})
        if old is not None and old.patient_id != patient_pk:
            return error("The bill to replace must be a cancelled bill of this patient.", errors={"replaces": "Not a cancelled bill of this patient."})

        from apps.hospital_patients.models import HospitalPatient
        try:
            patient_known = HospitalPatient.objects.using(db).filter(pk=patient_pk).exists()
        except (TypeError, ValueError):
            return error("patient must be a patient id.", errors={"patient": "Not a number."})
        if not patient_known:
            return not_found("Patient not found.")

        # The registration fee goes on a patient's bills once. The patient row is locked so two desks billing at the same moment cannot both add it.
        fee = registration_fee_service(db)
        wanted = [i for i in (request.data.get("items") or []) if fee and str(i.get("service") or "") == str(fee.pk)]
        if wanted:
            HospitalPatient.objects.using(db).select_for_update().filter(pk=patient_pk).first()
            if len(wanted) > 1 or registration_fee_charged(patient_pk, db, fee):
                return error("This patient has already been charged the registration fee.", errors={"items": "Registration fee already charged."})

        inv_number, _ = NextNumber.next(branch_id, "invoice", db)
        inv = Invoice.objects.using(db).create(
            patient_id=patient_pk,
            appointment_id=appointment_id,
            replaces=old,
            branch_id=branch_id,
            invoice_number=inv_number,
            notes=request.data.get("notes", ""),
            created_by_id=request.user.pk,
        )

        # Optional lines in the same call — [{description, unit_price, quantity, service}]
        if request.data.get("items"):
            for item in request.data["items"]:
                service = BillingService.objects.using(db).filter(pk=item["service"]).first() if item.get("service") else None
                add_line(inv, db, item, service)
            inv.refresh_from_db(using=db)

        return created(data=InvoiceSerializer(inv).data)


class InvoiceDetailView(APIView):
    """GET   /api/v1/billing/invoices/{id}/ — invoice with items + payments"""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def _get(self, request, pk):
        try:
            return Invoice.objects.using(request.hospital_db).get(pk=pk)
        except Invoice.DoesNotExist:
            return None

    def get(self, request, pk):
        inv = self._get(request, pk)
        if not inv:
            return not_found("Invoice not found.")
        return success(data=InvoiceSerializer(inv).data)

    def patch(self, request, pk):
        inv = self._get(request, pk)
        if not inv:
            return not_found("Invoice not found.")
        db = request.hospital_db

        if "notes" in request.data:
            inv.notes = request.data["notes"]
            inv.save(using=db, update_fields=["notes"])

        if "payer_amount" in request.data or "payer_name" in request.data:
            payer_amount = money(request.data.get("payer_amount", inv.payer_amount))
            if payer_amount < 0 or payer_amount > inv.total_amount:
                return error("The payer's share cannot be more than the bill.", errors={"payer_amount": "Between 0 and the bill total."})
            inv.payer_amount = payer_amount
            inv.payer_name = (request.data.get("payer_name", inv.payer_name) or "")[:100] if payer_amount > 0 else ""
            inv.save(using=db, update_fields=["payer_amount", "payer_name"])

        status_val = request.data.get("status")
        if status_val:
            if status_val not in ("issued", "cancelled"):
                return error("A bill's status follows its payments. You can only generate the invoice (issued) or cancel it.", errors={"status": "Invalid choice."})
            if status_val == "issued" and inv.status != Invoice.STATUS_DRAFT:
                return error("This bill is already an invoice.", errors={"status": "Already generated."})
            if status_val == "issued" and inv.total_amount <= 0:
                return error("Add at least one charge before generating the invoice.", errors={"status": "Nothing to bill."})
            if status_val == "cancelled":
                try:
                    cancel_invoice(inv, db, request.data.get("cancel_reason"))
                except BillingError as exc:
                    return error(str(exc), errors={"cancel_reason": str(exc)})
                from apps.hospital_setup.compliance_services import log_action
                log_action(request, db, action="invoice.cancel", resource_type="Invoice", resource_id=inv.pk, patient_id=inv.patient_id,
                           metadata={"invoice": inv.invoice_number, "reason": inv.cancel_reason})
                keep_patient_copy(db, request.hospital_id, inv)
                return success(data=InvoiceSerializer(inv).data, message="Invoice cancelled.")
            inv.status = status_val
            if status_val == "issued" and not inv.issued_at:
                inv.issued_at = timezone.now()
                inv.save(using=db, update_fields=["status", "issued_at"])
                keep_patient_copy(db, request.hospital_id, inv)
                _queue_invoice_email(db, request.hospital_id, inv)        # automatic mode acts on this; off/on_demand don't
            else:
                inv.save(using=db, update_fields=["status"])

        keep_patient_copy(db, request.hospital_id, inv)
        return success(data=InvoiceSerializer(inv).data, message="Invoice updated.")


_copy_locks = {}
_copy_locks_guard = threading.Lock()


def _make_patient_copy(db, hospital_id, invoice_id):
    """Runs on its own thread: makes the invoice's PDF and files it with the patient's bills. One run at a time per invoice, and each run reads the invoice afresh,
    so quick changes in a row always end with a copy of the latest. Purely local work (DB + file storage, no external network call), so a plain thread is fine
    here — emailing the invoice is a separate concern, queued on Celery; see apps.billing.tasks.email_invoice_task."""
    from core.db_router import set_hospital_db
    from django.db import connections

    with _copy_locks_guard:
        lock = _copy_locks.setdefault((db, invoice_id), threading.Lock())
    try:
        with lock:
            set_hospital_db(db)
            inv = Invoice.objects.using(db).filter(pk=invoice_id).first()
            if inv is not None and inv.status != Invoice.STATUS_DRAFT:
                InvoicePDFView.build_and_keep(db, hospital_id, inv)
    except Exception:
        logger.exception("invoice %s: the patient's copy was not made", invoice_id)
    finally:
        connections.close_all()


def keep_patient_copy(db, hospital_id, inv):
    """Once an invoice is final (generated, or money taken on it), put its PDF among the patient's medical bills, so nobody has to print it first. The PDF is made
    and uploaded in the background so the desk is not kept waiting; a failure never undoes the bill, and the next change or print makes the copy again."""
    if inv.status == Invoice.STATUS_DRAFT:
        return
    threading.Thread(target=_make_patient_copy, args=(db, hospital_id, inv.pk), daemon=True, name=f"invoice-copy-{inv.pk}").start()


def _queue_invoice_email(db, hospital_id, inv, *, requested=False):
    """Queues apps.billing.tasks.email_invoice_task — never raises, same defensive wrapping as
    apps.opd.views._email_visit_documents. `requested` is the front desk's own on-demand ask; automatic mode
    sends regardless of it, off mode never does (see apps.billing.invoice_email.maybe_email_invoice)."""
    try:
        from apps.billing.tasks import email_invoice_task
        email_invoice_task.delay(invoice_id=inv.pk, db=db, hospital_id=hospital_id, requested=requested)
    except Exception:
        logger.exception("could not queue invoice email for invoice=%s", inv.pk)


class InvoicePDFView(APIView):
    """GET /api/v1/billing/invoices/{id}/pdf/ — the PDF is also kept as the hospital's document for the invoice (the latest print replaces the last)."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    @staticmethod
    def _keep(db, hospital_id, inv, patient, pdf_bytes):
        """Keep the printed invoice as a document: in the hospital's folder and, once it is issued (a draft is not shown to the patient), in the patient's
        too. The latest print replaces the last in both places."""
        from core import storage as blob_storage
        from apps.documents.lib_documents import create_issued_document, source_uuid
        from apps.documents.models import MedicalDocument
        from apps.hospital_patients.hospital_log import event_for, record_document
        from apps.hospital_patients.models import HospitalDocument
        from apps.opd.archive import _link, upload_both, upload_hospital_copy

        if patient is None:
            return ""
        hospital_key = ""
        try:
            source = {"source_type": MedicalDocument.Source.INVOICE, "source_id": f"{db}:invoice:{inv.pk}"}
            existing = MedicalDocument.objects.using("default").filter(source_type=source["source_type"], source_id=source_uuid(source["source_id"])).first()
            shared = None
            if getattr(patient, "awpid", "") and (inv.status != Invoice.STATUS_DRAFT or existing is not None):
                hospital_key, patient_key = upload_both(pdf_bytes, db, patient, "invoices", "invoice")
                if existing is None:
                    shared = create_issued_document(
                        awpid=patient.awpid, file_path=patient_key, name=f"{inv.invoice_number}.pdf", doc_type="medical_bill", source_hospital_id=hospital_id,
                        document_date=inv.created_at.date(), read_facts=False, **source)
                else:
                    old_patient_key = existing.file_name.name
                    existing.file_name = patient_key
                    existing.save(using="default", update_fields=["file_name", "updated_at"])
                    shared = existing
                    if old_patient_key and old_patient_key != patient_key:
                        blob_storage.delete(old_patient_key)
            else:
                hospital_key = upload_hospital_copy(pdf_bytes, db, patient, "invoices", "invoice")
            event = event_for(db, patient.pk, "billing", inv.created_at)
            old = record_document(db, event, hospital_key)
            if old:
                blob_storage.delete(old)
            if shared is not None:
                _link(db, HospitalDocument.objects.using(db).filter(event=event).order_by("-pk").first(), shared)
        except Exception:
            logger.exception("invoice %s: the PDF was not kept as a document", inv.pk)
        return hospital_key

    @classmethod
    def build_and_keep(cls, db, hospital_id, inv):
        """Make the invoice's PDF and keep it as the hospital's document and, once the invoice is final, the patient's (their medical bills). Returns the storage key."""
        from apps.hospital_patients.models import HospitalPatient
        from apps.hospital_setup.models import Branch
        from apps.hospital_master.models import Hospital
        from apps.billing.pdf import generate_invoice_pdf

        patient = HospitalPatient.objects.using(db).filter(pk=inv.patient_id).first()
        branch = Branch.objects.using(db).filter(pk=inv.branch_id).first()
        hospital = Hospital.objects.using("default").filter(pk=hospital_id).first()
        pdf_bytes = generate_invoice_pdf(invoice=inv, items=lines_of(inv), payments=payments_of(inv), patient=patient, branch=branch,
                                         hospital_name=hospital.name if hospital else "Hospital", db=db)
        return cls._keep(db, hospital_id, inv, patient, pdf_bytes)

    def get(self, request, pk):
        from core import storage as blob_storage

        db = request.hospital_db
        try:
            inv = Invoice.objects.using(db).get(pk=pk)
        except Invoice.DoesNotExist:
            return not_found("Invoice not found.")

        key = self.build_and_keep(db, request.hospital_id, inv)
        url = blob_storage.signed_url(key)
        if not url:
            return error("The invoice could not be saved as a document. Please try again.")
        return success(data={
            "file_data": url,
            "download_url": blob_storage.signed_url(key, download_name=f"{inv.invoice_number}.pdf"),
            "file_name": f"{inv.invoice_number}.pdf",
            "mime_type": "application/pdf",
        })


class InvoiceEmailView(APIView):
    """POST /api/v1/billing/invoices/{id}/email/ — queue emailing this invoice to the patient right now, through
    the hospital's own mailbox. This is what the on-demand checkbox on Generate Invoice / Record Payment actually
    calls (as a follow-up request, not a flag on those actions), and it's also the only way to (re)send an
    invoice's email later, outside the moment it was generated or paid. Works for on_demand mode (what it's for)
    and automatic mode (redundant — it already gets emailed on its own — but harmless); off mode refuses outright,
    since off means never, including on an explicit ask."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def post(self, request, pk):
        db = request.hospital_db
        try:
            inv = Invoice.objects.using(db).get(pk=pk)
        except Invoice.DoesNotExist:
            return not_found("Invoice not found.")
        if inv.status == Invoice.STATUS_DRAFT:
            return error("Generate the invoice first — a draft bill isn't shown to the patient.")

        from apps.hospital_setup.models import HospitalEmailSettings
        settings_row = HospitalEmailSettings.objects.using(db).filter(pk=1).first()
        mode = settings_row.invoice_email_mode if settings_row else HospitalEmailSettings.INVOICE_EMAIL_OFF
        if mode == HospitalEmailSettings.INVOICE_EMAIL_OFF:
            return error("Invoice emailing is turned off for this hospital. A hospital admin can turn it on in Email Setup.")

        _queue_invoice_email(db, request.hospital_id, inv, requested=True)
        return success(message="Queued — the invoice will be emailed to the patient shortly.")


class InvoiceItemCreateView(APIView):
    """POST /api/v1/billing/invoices/{id}/items/ — add a line item, recompute totals."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def post(self, request, pk):
        db = request.hospital_db
        try:
            inv = Invoice.objects.using(db).get(pk=pk)
        except Invoice.DoesNotExist:
            return not_found("Invoice not found.")
        if inv.status not in ("draft", "issued"):
            return error(f"Cannot add items to a {inv.status} invoice.")

        s = InvoiceItemSerializer(data=request.data, db=db)
        if not s.is_valid():
            return error("Validation error.", errors=s.errors)
        d = s.validated_data
        if d.get("service") and d["service"].is_registration_fee:
            from apps.hospital_patients.models import HospitalPatient
            with transaction.atomic(using=db):
                HospitalPatient.objects.using(db).select_for_update().filter(pk=inv.patient_id).first()
                if registration_fee_charged(inv.patient_id, db, d["service"]):
                    return error("This patient has already been charged the registration fee.")
                add_line(inv, db, d, d.get("service"))
        else:
            add_line(inv, db, d, d.get("service"))
        keep_patient_copy(db, request.hospital_id, inv)
        return created(data=InvoiceSerializer(inv).data, message="Item added.")


class InvoiceItemDetailView(APIView):
    """PATCH/DELETE /api/v1/billing/invoices/{id}/items/{item_id}/ — change or remove one line of a bill that has no payment on it yet.
    A reason is required and the change is logged. A bill with a payment on it cannot be changed."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def _load(self, request, pk, item_id):
        db = request.hospital_db
        inv = Invoice.objects.using(db).select_for_update().filter(pk=pk).first()
        if inv is None:
            return None, None, not_found("Invoice not found.")
        if inv.status not in (Invoice.STATUS_DRAFT, Invoice.STATUS_ISSUED):
            return None, None, error(f"A {inv.status.replace('_', ' ')} invoice cannot be changed.")
        if inv.paid_amount > 0 or Payment.objects.using(db).filter(invoice=inv).exists():
            return None, None, error("This bill has a payment on it, so its lines cannot be changed.")
        line = InvoiceItem.objects.using(db).filter(pk=item_id, invoice=inv).first()
        if line is None:
            return None, None, not_found("Line not found.")
        return inv, line, None

    def _reason(self, request):
        reason = (request.data.get("reason") or "").strip()[:200]
        return reason or None

    def patch(self, request, pk, item_id):
        db = request.hospital_db
        reason = self._reason(request)
        if reason is None:
            return error("Give a reason for the change.", errors={"reason": "Required."})
        with transaction.atomic(using=db):
            inv, line, problem = self._load(request, pk, item_id)
            if problem is not None:
                return problem
            before = {"description": line.description, "quantity": line.quantity, "unit_price": str(line.unit_price), "tax_rate": str(line.tax_rate)}
            s = InvoiceItemSerializer(data={**{k: v for k, v in before.items()}, **{k: request.data[k] for k in ("description", "quantity", "unit_price", "tax_rate") if k in request.data}}, db=db)
            if not s.is_valid():
                return error("Validation error.", errors=s.errors)
            d = s.validated_data
            line.description = (d.get("description") or line.description)[:200]
            line.quantity = d["quantity"]
            line.unit_price = d.get("unit_price", line.unit_price)
            line.tax_rate = d.get("tax_rate", line.tax_rate)
            line.total = line.unit_price * line.quantity
            line.save(using=db)
            recompute_invoice_totals(inv, db)
            from apps.hospital_setup.compliance_services import log_action
            log_action(request, db, action="invoice.line_edit", resource_type="Invoice", resource_id=inv.pk, patient_id=inv.patient_id,
                       metadata={"invoice": inv.invoice_number, "before": before, "after": {"description": line.description, "quantity": line.quantity, "unit_price": str(line.unit_price),
                                                                                          "tax_rate": str(line.tax_rate)}, "reason": reason})
        keep_patient_copy(db, request.hospital_id, inv)
        return success(data=InvoiceSerializer(inv).data, message="Line updated.")

    def delete(self, request, pk, item_id):
        db = request.hospital_db
        reason = self._reason(request)
        if reason is None:
            return error("Give a reason for removing the line.", errors={"reason": "Required."})
        with transaction.atomic(using=db):
            inv, line, problem = self._load(request, pk, item_id)
            if problem is not None:
                return problem
            removed = {"description": line.description, "quantity": line.quantity, "unit_price": str(line.unit_price), "tax_rate": str(line.tax_rate)}
            from apps.lab.orders import on_line_removed
            on_line_removed(line, db)
            line.delete(using=db)
            recompute_invoice_totals(inv, db)
            from apps.hospital_setup.compliance_services import log_action
            log_action(request, db, action="invoice.line_remove", resource_type="Invoice", resource_id=inv.pk, patient_id=inv.patient_id,
                       metadata={"invoice": inv.invoice_number, "removed": removed, "reason": reason})
        keep_patient_copy(db, request.hospital_id, inv)
        return success(data=InvoiceSerializer(inv).data, message="Line removed.")


class RegistrationFeeView(APIView):
    """GET /api/v1/billing/registration-fee/?patient_id= — whether this patient still has to be charged the registration fee, and the line to add. The fee is the price-list
    service marked as the registration fee; it is billed with the patient's first bill, not on a bill of its own, and counts as charged once it is on a bill that was not cancelled."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request):
        db = request.hospital_db
        patient_id = request.query_params.get("patient_id")
        if not patient_id:
            return error("patient_id is required.")
        fee = registration_fee_service(db)
        if fee is None:
            return success(data={"pending": False})
        return success(data={"pending": not registration_fee_charged(patient_id, db, fee), "service": fee.pk, "description": fee.name,
                             "unit_price": str(fee.unit_price), "tax_rate": str(fee.tax_rate)})


class PaymentCreateView(APIView):
    """GET /api/v1/billing/payments/ — every payment, newest first; POST — record a payment against an invoice."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request):
        from apps.hospital_patients.models import HospitalPatient
        from apps.hospital_setup.models import StaffUser

        db = request.hospital_db
        payments = Payment.objects.using(db).select_related("patient", "invoice", "recorded_by").order_by("-paid_at", "-pk")
        if patient_id := request.query_params.get("patient_id"):
            payments = payments.filter(patient_id=patient_id)
        if date_from := request.query_params.get("date_from"):
            payments = payments.filter(paid_at__date__gte=date_from)
        if date_to := request.query_params.get("date_to"):
            payments = payments.filter(paid_at__date__lte=date_to)
        if mode := request.query_params.get("payment_mode"):
            payments = payments.filter(payment_mode=mode)

        total_amount = payments.aggregate(t=Sum("amount"))["t"] or Decimal("0")
        page_items, meta = paginate_queryset(request, payments)

        patients = [p.patient for p in page_items]
        for patient in patients[:1]:
            patient.get_patient_details(batch=patients)

        results = []
        for p in page_items:
            recorder, inv = p.recorded_by, p.invoice
            results.append({
                "payment_id": p.pk, "amount": p.amount, "payment_mode": p.payment_mode, "transaction_ref": p.transaction_ref,
                "paid_at": p.paid_at, "invoice_id": inv.pk, "invoice_number": inv.invoice_number, "invoice_status": inv.status,
                "patient_name": p.patient.get_patient_details()["full_name"], "patient_uhid": p.patient.uhid,
                "recorded_by_name": (f"{recorder.first_name} {recorder.last_name}".strip() or recorder.email) if recorder else "",
            })
        return success(data={"results": results, "pagination": meta, "total_amount": total_amount})

    def post(self, request):
        db = request.hospital_db
        s = PaymentSerializer(data=request.data, db=db)
        if not s.is_valid():
            return error("Validation error.", errors=s.errors)
        d = s.validated_data
        third_party = str(request.data.get("is_third_party", "")).lower() in ("1", "true", "yes")
        # The payment and the invoice's running total in one transaction, with the invoice row locked
        with transaction.atomic(using=db):
            inv = Invoice.objects.using(db).select_for_update().get(pk=d["invoice"].pk)
            if inv.status == "cancelled":
                return error("A cancelled invoice cannot take a payment.")
            outstanding = inv.total_amount - inv.paid_amount
            amount = d["amount"]
            if amount > outstanding:
                return error("That is more than the invoice still owes.", errors={"amount": f"At most {outstanding} is outstanding."})
            ref = d.get("transaction_ref") or ""
            if ref and Payment.objects.using(db).filter(invoice=inv, transaction_ref=ref).exists():
                return error("That payment reference is already recorded for this invoice.", errors={"transaction_ref": "Already used on this invoice."})
            first = add_payment(inv, db, amount, d["payment_mode"], ref, request.user.pk, is_third_party=third_party)
        keep_patient_copy(db, request.hospital_id, inv)
        _queue_invoice_email(db, request.hospital_id, inv)        # automatic mode acts on this; off/on_demand don't
        return created(data={"payment_id": first.pk, "amount": str(first.amount), "payment_mode": first.payment_mode,
                             "transaction_ref": first.transaction_ref, "recorded_by_id": first.recorded_by_id,
                             "paid_at": first.paid_at.isoformat(), "invoice": inv.pk})


class RevenueReportView(APIView):
    """GET /api/v1/billing/reports/revenue/?date_from=&date_to=  (HMS-09d-2)"""
    permission_classes = [IsAuthenticated, IsHospitalAdmin]

    def get(self, request):
        from django.db.models.functions import TruncDate

        db = request.hospital_db
        date_to = request.query_params.get("date_to") or timezone.localdate().isoformat()
        date_from = request.query_params.get("date_from") or (
            timezone.localdate() - timedelta(days=settings.BILLING_REPORT_DAYS - 1)
        ).isoformat()
        try:
            date.fromisoformat(date_to), date.fromisoformat(date_from)
        except ValueError:
            return error("Use the date format YYYY-MM-DD.", errors={"date": "Invalid date."})

        invoices = Invoice.objects.using(db).filter(
            created_at__date__gte=date_from, created_at__date__lte=date_to,
        ).exclude(status=Invoice.STATUS_CANCELLED)
        payments = [(p.paid_at.date(), p) for p in Payment.objects.using(db).filter(paid_at__date__gte=date_from, paid_at__date__lte=date_to)]

        total_billed = invoices.aggregate(t=Sum("total_amount"))["t"] or Decimal("0")
        total_collected = sum((p.amount for _, p in payments), Decimal("0"))
        # Outstanding is a point-in-time balance (not date-scoped) across every unpaid invoice
        open_invoices = Invoice.objects.using(db).exclude(status__in=[Invoice.STATUS_CANCELLED, Invoice.STATUS_PAID])
        total_outstanding = (open_invoices.aggregate(t=Sum("total_amount"))["t"] or Decimal("0")) - (open_invoices.aggregate(t=Sum("paid_amount"))["t"] or Decimal("0"))

        by_mode = {}
        for _, p in payments:
            by_mode[p.payment_mode] = by_mode.get(p.payment_mode, Decimal("0")) + p.amount
        daily_billed = {
            row["day"]: row["amount"] for row in
            invoices.annotate(day=TruncDate("created_at")).values("day").annotate(amount=Sum("total_amount")).order_by("day")
        }
        daily_collected = {}
        for day, p in payments:
            daily_collected[day] = daily_collected.get(day, Decimal("0")) + p.amount
        daily = [
            {"date": str(d), "billed": daily_billed.get(d, Decimal("0")), "collected": daily_collected.get(d, Decimal("0"))}
            for d in sorted(set(daily_billed) | set(daily_collected))
        ]

        return success(data={
            "date_from": date_from,
            "date_to": date_to,
            "total_billed": total_billed,
            "total_collected": total_collected,
            "total_outstanding": total_outstanding,
            "collection_rate": float(total_collected / total_billed) if total_billed else None,
            "invoice_count": invoices.count(),
            "payment_count": len(payments),
            "by_payment_mode": [{"payment_mode": m, "amount": a} for m, a in sorted(by_mode.items(), key=lambda kv: -kv[1])],
            "daily": daily,
        })


class BillingSummaryView(APIView):
    """GET /api/v1/billing/summary/?patient_id="""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request):
        db = request.hospital_db
        patient_id = request.query_params.get("patient_id")

        if not patient_id and request.query_params.get("appointment_id"):
            from apps.opd.models import Appointment
            try:
                patient_id = Appointment.objects.using(db).get(pk=request.query_params["appointment_id"]).patient_id
            except Appointment.DoesNotExist:
                return error("Appointment/patient not found.")

        if not patient_id:
            return error("patient_id or appointment_id is required.")

        invoices = Invoice.objects.using(db).filter(patient_id=patient_id)
        total = sum((i.total_amount for i in invoices), Decimal("0"))
        paid = sum((i.paid_amount for i in invoices), Decimal("0"))
        return success(data={
            "patient_id": patient_id,
            "billing": {"invoice_count": invoices.count(), "total": str(total), "paid": str(paid)},
            "grand_total": str(total),
            "grand_paid": str(paid),
            "grand_outstanding": str(total - paid),
        })
