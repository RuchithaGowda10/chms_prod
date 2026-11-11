"""python manage.py backfill_hospital_document_copies [--hospital cp_aayug_clinic] [--apply]

Brings documents made before the hospital kept its own copy in line with the rule that every hospital document is stored for the hospital and the
patient: typed and handwritten prescriptions and notes get their copy in the hospital's folder and the link between the two rows; handwritten consultation
notes (hospital-only until now) get a patient copy and a patient row; issued invoices get both copies (a draft stays hospital-only). Without --apply it only reports what it would do."""
import logging

from django.core.management.base import BaseCommand

from apps.documents.models import MedicalDocument
from apps.hospital_master.models import Hospital
from apps.hospital_master.services import ensure_hospital_db

logger = logging.getLogger(__name__)

FOLDERS = {"prescription": ("prescriptions", "prescription", "prescription"), "consultation_note": ("consult-notes", "consult-note", "consultation")}


class Command(BaseCommand):
    help = "Give the documents a hospital made before the two-copy rule their hospital copy, patient copy and link."

    def add_arguments(self, parser):
        parser.add_argument("--hospital", help="Only this hospital database.")
        parser.add_argument("--apply", action="store_true", help="Make the changes (the default is to report only).")

    def handle(self, *args, **options):
        hospitals = Hospital.objects.using("default").filter(is_active=True)
        if options.get("hospital"):
            hospitals = hospitals.filter(db_name=options["hospital"])
        for hospital in hospitals:
            ensure_hospital_db(hospital.db_name)
            counts = {"issued": 0, "notes": 0, "invoices": 0, "failed": 0}
            self._issued(hospital, options["apply"], counts)
            self._notes(hospital, options["apply"], counts)
            self._invoices(hospital, options["apply"], counts)
            verb = "done" if options["apply"] else "would do"
            self.stdout.write(f"{hospital.name} ({hospital.db_name}): {verb}: {counts['issued']} prescription/note copies, "
                              f"{counts['notes']} handwritten notes, {counts['invoices']} invoices; {counts['failed']} failed.")

    # prescriptions and notes already in the shared database: add the hospital copy and the link
    def _issued(self, hospital, apply, counts):
        from apps.hospital_patients.hospital_log import add_document, event_for
        from apps.hospital_patients.models import HospitalDocument, HospitalPatient
        from apps.opd.archive import _link, upload_hospital_copy
        from core import storage as blob_storage

        db = hospital.db_name
        source = MedicalDocument.Source
        docs = (MedicalDocument.objects.using("default").select_related("patient")
                .filter(created_by_type="H", source_hospital_id=hospital.pk, hospital_document_id__isnull=True,
                        source_type__in=(source.ENCOUNTER, source.ENCOUNTER_HANDWRITTEN_RX), doc_classification__in=list(FOLDERS)))
        for doc in docs:
            counts["issued"] += 1
            if not apply or not doc.file_name:
                continue
            try:
                patient = HospitalPatient.objects.using(db).get(awpid=doc.patient.awpid)
                folder, category, event_type = FOLDERS[doc.doc_classification]
                key = upload_hospital_copy(blob_storage.get_bytes(doc.file_name.name), db, patient, folder, category)
                row = HospitalDocument.objects.using(db).filter(file=doc.file_name.name).first()     # the older row that pointed at the patient's file
                if row is not None:
                    row.file = key
                    row.save(using=db, update_fields=["file"])
                else:
                    row = add_document(db, event_for(db, patient.pk, event_type, doc.created_at), key)
                _link(db, row, doc)
            except Exception:
                counts["failed"] += 1
                logger.exception("backfill: document %s", doc.pk)

    # handwritten consultation notes: kept on the consult session in the patient's folder; make the hospital and patient copies and the patient's row
    def _notes(self, hospital, apply, counts):
        from apps.opd.archive import store_issued_pdf
        from apps.opd.models import ConsultSession
        from core import storage as blob_storage
        from django.utils import timezone

        db = hospital.db_name
        for sess in ConsultSession.objects.using(db).select_related("encounter__appointment__patient").exclude(note_pdf="").filter(note_pdf__startswith="patients/"):
            counts["notes"] += 1
            if not apply:
                continue
            try:
                enc = sess.encounter
                patient = enc.appointment.patient
                visit_date = enc.appointment.scheduled_date
                row, _ = store_issued_pdf(
                    blob_storage.get_bytes(sess.note_pdf.name), db, patient, hospital.pk, folder="consult-notes", category="consult-note", doc_type="consultation_note",
                    event_type="consultation", event_at=enc.signed_at or timezone.now(), source_type=MedicalDocument.Source.ENCOUNTER_HANDWRITTEN_RX,
                    source_id=f"{enc.pk}:handwritten-note", name=f"Handwritten Consultation Note — {visit_date}.pdf", document_date=visit_date, read_facts=False)
                old = sess.note_pdf.name
                ConsultSession.objects.using(db).filter(pk=sess.pk).update(note_pdf=row.file.name)
                blob_storage.delete(old)
            except Exception:
                counts["failed"] += 1
                logger.exception("backfill: handwritten note of session %s", sess.pk)

    # issued invoices: print them again, which keeps both copies (a draft is not shown to the patient)
    def _invoices(self, hospital, apply, counts):
        from apps.billing.models import Invoice
        from apps.billing.pdf import generate_invoice_pdf
        from apps.billing.services import lines_of, payments_of
        from apps.billing.views import InvoicePDFView
        from apps.documents.lib_documents import source_uuid
        from apps.hospital_patients.models import HospitalPatient
        from apps.hospital_setup.models import Branch

        db = hospital.db_name
        for inv in Invoice.objects.using(db).exclude(status=Invoice.STATUS_DRAFT).order_by("pk"):
            if MedicalDocument.objects.using("default").filter(source_type=MedicalDocument.Source.INVOICE, source_id=source_uuid(f"{db}:invoice:{inv.pk}")).exists():
                continue
            counts["invoices"] += 1
            if not apply:
                continue
            try:
                patient = HospitalPatient.objects.using(db).get(pk=inv.patient_id)
                pdf = generate_invoice_pdf(invoice=inv, items=lines_of(inv), payments=payments_of(inv), patient=patient,
                                           branch=Branch.objects.using(db).filter(pk=inv.branch_id).first(), hospital_name=hospital.name, db=db)
                InvoicePDFView._keep(db, hospital.pk, inv, patient, pdf)
            except Exception:
                counts["failed"] += 1
                logger.exception("backfill: invoice %s", inv.pk)
