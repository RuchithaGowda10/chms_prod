"""apps/opd/archive.py"""

import logging

logger = logging.getLogger(__name__)


def upload_hospital_copy(pdf_bytes, db, patient, folder, category):
    """The PDF in the hospital's own folder: hospital/<db>/patients/<uhid>/<folder>/. Returns its key."""
    from apps.hospital_setup.models import hospital_folder
    from core import storage as blob_storage

    return blob_storage.upload_bytes(pdf_bytes, prefix=f"{hospital_folder(db)}/patients/{patient.uhid}/{folder}", mime_type="application/pdf", category=category)


def upload_both(pdf_bytes, db, patient, folder, category):
    """A hospital document is kept twice: in the hospital's own folder first, then in the patient's. Returns (hospital key, patient key)."""
    from core import storage as blob_storage

    hospital_key = upload_hospital_copy(pdf_bytes, db, patient, folder, category)
    patient_key = blob_storage.upload_bytes(pdf_bytes, prefix=f"patients/{patient.awpid}/{folder}", mime_type="application/pdf", category=category)
    return hospital_key, patient_key


def store_issued_pdf(pdf_bytes, db, patient, hospital_id, *, folder, category, doc_type, event_type, event_at, source_type, source_id, name,
                     document_date=None, read_facts=True):
    """Any PDF a hospital issues for a patient: saved in the hospital's folder and in the patient's, a hospital_document row for the first and a
    medical_documents row for the second, each pointing at its own copy and the patient's row naming the hospital's. Returns (hospital row, shared row)."""
    from apps.documents.lib_documents import create_issued_document
    from apps.hospital_patients.hospital_log import add_document, event_for

    hospital_key, patient_key = upload_both(pdf_bytes, db, patient, folder, category)
    shared = create_issued_document(
        awpid=patient.awpid, file_path=patient_key, name=name, doc_type=doc_type, source_hospital_id=hospital_id, source_type=source_type,
        source_id=source_id, document_date=document_date, read_facts=read_facts)
    row = add_document(db, event_for(db, patient.pk, event_type, event_at), hospital_key)
    _link(db, row, shared)
    return row, shared


def _ensure_hospital_copy(db, patient, event_type, at, shared, folder, category):
    """A document made before the hospital kept its own copy: copy the patient's file into the hospital's folder and log it."""
    from apps.hospital_patients.hospital_log import event_for
    from apps.hospital_patients.models import HospitalDocument
    from apps.hospital_setup.models import hospital_folder
    from core import storage as blob_storage

    event = event_for(db, patient.pk, event_type, at)
    row = HospitalDocument.objects.using(db).filter(event=event).first()
    if row is not None and row.file.name.startswith(f"{hospital_folder(db)}/"):
        _link(db, row, shared)
        return
    raw = blob_storage.get_bytes(shared.file_name.name)
    hospital_key = upload_hospital_copy(raw, db, patient, folder, category)
    _log_document(db, patient.pk, event_type, at, shared, hospital_key)


def store_prescription_document(rx, db, hospital_id):
    from apps.opd.models import OPDEncounter, PrescriptionItem
    from apps.opd.pdf import generate_prescription_pdf
    from apps.hospital_master.models import Hospital
    from apps.documents.models import MedicalDocument
    from apps.documents.lib_documents import create_issued_document

    items = list(PrescriptionItem.objects.using(db).filter(prescription=rx))
    if not items:
        return None

    enc = (OPDEncounter.objects.using(db).select_related("appointment__patient", "appointment__doctor", "appointment__branch_department__branch")
           .filter(pk=rx.encounter_id).first())
    appt = enc.appointment if enc else None
    patient = appt.patient if appt else None
    if not patient or not getattr(patient, "awpid", ""):
        return None

    branch = appt.branch_department.branch if appt else None
    hospital = Hospital.objects.using("default").filter(pk=hospital_id).first()
    hospital_name = hospital.name if hospital else "Hospital"

    doctor_name = appt.doctor.get_full_name()

    visit_date = appt.scheduled_date if appt else (rx.created_at.date() if rx.created_at else None)
    source = {"source_type": MedicalDocument.Source.ENCOUNTER, "source_id": str(rx.encounter_id)}

    existing = MedicalDocument.objects.using("default").filter(**source).first()
    if existing is not None:
        _ensure_hospital_copy(db, patient, "prescription", rx.created_at, existing, "prescriptions", "prescription")
        return existing

    pdf_bytes = generate_prescription_pdf(
        prescription=rx, items=items, doctor_name=doctor_name, patient=patient,
        branch=branch, hospital_name=hospital_name, visit_date=visit_date, db=db,
        doctor_reg_no=(appt.doctor.registration_no if appt else ""),
    )
    title = f"Prescription {rx.rx_number or str(rx.pk)[:8]}" + (f" — {visit_date}" if visit_date else "")
    hospital_key, file_path = upload_both(pdf_bytes, db, patient, "prescriptions", "prescription")
    doc = create_issued_document(
        awpid=patient.awpid, file_path=file_path, name=f"{title}.pdf", doc_type="prescription",
        source_hospital_id=hospital_id, **source, public_document_id=rx.rx_number or "",
        document_date=visit_date,
    )
    _log_document(db, patient.pk, "prescription", rx.created_at, doc, hospital_key)
    return doc


def _link(db, row, shared):
    """Tell the patient's record which hospital row is the same document."""
    from apps.documents.models import MedicalDocument

    MedicalDocument.objects.using("default").filter(pk=shared.pk).update(hospital_document_id=row.pk)


def _log_document(db, patient_id, event_type, at, shared, hospital_key):
    """The hospital's own record of a document it issued: a document of the event written at `at`, pointing at the hospital's own copy (the patient's
    record points back to it)."""
    from apps.hospital_patients.hospital_log import event_for, record_document
    from apps.hospital_patients.models import HospitalDocument

    event = event_for(db, patient_id, event_type, at)
    record_document(db, event, hospital_key)
    _link(db, HospitalDocument.objects.using(db).filter(event=event).order_by("-pk").first(), shared)


def build_consultation_summary(enc, db, hospital_id):
    """The typed consultation note of a visit as a PDF: (bytes, patient, visit_date)."""
    from apps.opd.models import Appointment, Prescription
    from apps.opd.pdf import generate_encounter_summary_pdf
    from apps.hospital_master.models import Hospital

    appointment = (Appointment.objects.using(db).select_related("patient", "doctor", "branch_department__branch").filter(pk=enc.appointment_id).first())
    patient = appointment.patient
    doctor_name = appointment.doctor.get_full_name()
    rx = Prescription.objects.using(db).filter(encounter_id=enc.pk).first()
    rx_items = list(rx.rx_items.using(db).all()) if rx else []
    branch = appointment.branch_department.branch if appointment else None
    hospital = Hospital.objects.using("default").filter(pk=hospital_id).first()
    pdf = generate_encounter_summary_pdf(
        encounter=enc, appointment=appointment, diagnoses=enc.diagnoses or [], rx_items=rx_items, doctor_name=doctor_name,
        patient=patient, branch=branch, hospital_name=hospital.name if hospital else "Hospital", db=db,
        doctor_reg_no=appointment.doctor.registration_no if appointment else "")
    return pdf, patient, (appointment.scheduled_date if appointment else None)


def store_consultation_note_document(enc, db, hospital_id):
    """After sign: keep the typed note (history, examination, assessment, plan) with the patient's documents, like the prescription."""
    from apps.documents.models import MedicalDocument
    from apps.documents.lib_documents import create_issued_document, source_uuid

    if not any((getattr(enc, f) or "").strip() for f in ("subjective", "objective", "assessment", "plan")) and not enc.diagnoses:
        return None
    ref = {"source_type": MedicalDocument.Source.ENCOUNTER, "source_id": source_uuid(f"{enc.pk}:consultation-note")}
    existing = MedicalDocument.objects.using("default").filter(**ref).first()
    if existing is not None:
        _ensure_hospital_copy(db, enc.appointment.patient, "consultation", enc.signed_at, existing, "consult-notes", "consult-note")
        return existing
    pdf_bytes, patient, visit_date = build_consultation_summary(enc, db, hospital_id)
    if not patient or not getattr(patient, "awpid", ""):
        return None
    title = "Consultation Note" + (f" — {visit_date}" if visit_date else "")
    hospital_key, file_path = upload_both(pdf_bytes, db, patient, "consult-notes", "consult-note")
    doc = create_issued_document(
        awpid=patient.awpid, file_path=file_path, name=f"{title}.pdf", doc_type="consultation_note", source_hospital_id=hospital_id,
        source_type=ref["source_type"], source_id=ref["source_id"], document_date=visit_date, read_facts=False)
    _log_document(db, patient.pk, "consultation", enc.signed_at, doc, hospital_key)
    return doc


def email_visit_documents_to_patient(enc, db, hospital_id, prescription_doc, note_doc):
    """After sign: emails whatever was just generated (prescription and/or consultation note) to the patient's
    own registered email, through this hospital's own mailbox — if there's anything to send, an email on file,
    and a verified mailbox. Any one of those missing just means nothing happens; nothing here is an error.
    Unlike invoices, this is always on — there is no setting to turn it off or make it on-demand."""
    # enc.appointment.patient is a HospitalPatient — this hospital's own row, keyed by awpid. It carries no
    # email or name of its own: those live on the shared apps.patients.Patient in the atomwalk DB.
    hospital_patient = enc.appointment.patient
    from apps.patients.models import Patient

    patient = Patient.objects.using("default").filter(awpid=hospital_patient.awpid).first()
    if patient is None or not patient.email:
        return

    from apps.hospital_setup.email_services import get_hospital_mail_connection

    connection = get_hospital_mail_connection(db)
    if connection is None:
        return

    from core import storage as blob_storage

    attachments = []
    if prescription_doc is not None and prescription_doc.file_name:
        attachments.append((f"{prescription_doc.document_ref_name or 'Prescription'}.pdf",
                             blob_storage.get_bytes(prescription_doc.file_name.name), "application/pdf"))
    if note_doc is not None and note_doc.file_name:
        attachments.append((f"{note_doc.document_ref_name or 'Consultation Note'}.pdf",
                             blob_storage.get_bytes(note_doc.file_name.name), "application/pdf"))
    if not attachments:
        return

    from django.utils.html import escape
    from apps.hospital_master.models import Hospital
    from apps.hospital_setup.models import HospitalEmailSettings
    from core.messaging import send_email_with_attachments

    hospital = Hospital.objects.using("default").filter(pk=hospital_id).first()
    hospital_name = hospital.name if hospital else "your hospital"
    settings_row = HospitalEmailSettings.objects.using(db).filter(pk=1).first()
    from_email = (f"{settings_row.from_name} <{settings_row.smtp_username}>"
                  if settings_row and settings_row.from_name else (settings_row.smtp_username if settings_row else ""))

    subject = f"Your prescription and visit summary from {hospital_name}"
    body = (
        f"Dear {patient.full_name},\n\n"
        f"Thank you for visiting {hospital_name}. Please find attached your prescription and consultation "
        f"summary from your recent visit.\n\n"
        f"If you have any questions about your treatment, please contact {hospital_name} directly.\n\n"
        f"Warm regards,\n{hospital_name}"
    )
    # Sent alongside the plain-text body (never HTML-only), so a client that can't render HTML still shows
    # something readable. Patient/hospital names are user-entered data, so they're escaped before going into markup.
    safe_name, safe_hospital = escape(patient.full_name), escape(hospital_name)
    html_body = (
        f'<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto">'
        f'<div style="background:#e1f5ee;padding:20px;text-align:center">'
        f'<p style="margin:0;font-size:20px;font-weight:bold;color:#085041">{safe_hospital}</p>'
        f'</div>'
        f'<div style="padding:20px;color:#1a1a1a;font-size:14px;line-height:1.7">'
        f'<p style="margin:0 0 14px">Dear {safe_name},</p>'
        f'<p style="margin:0 0 14px">Thank you for visiting <strong>{safe_hospital}</strong>. Please find '
        f'attached your <strong>prescription</strong> and <strong>consultation summary</strong> from your '
        f'recent visit.</p>'
        f'<p style="margin:0 0 20px">If you have any questions about your treatment, please contact '
        f'{safe_hospital} directly.</p>'
        f'<p style="margin:0">Warm regards,<br><strong>{safe_hospital}</strong></p>'
        f'</div>'
        f'</div>'
    )
    send_email_with_attachments(patient.email, subject, body, attachments, connection=connection, from_email=from_email, html_body=html_body)
