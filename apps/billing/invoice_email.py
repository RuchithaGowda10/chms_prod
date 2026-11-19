"""apps/billing/invoice_email.py — emailing an invoice's PDF to the patient, through the hospital's own mailbox.
Same shape as apps.opd.archive.email_visit_documents_to_patient: nothing here is ever an error, a missing
mailbox/email/PDF just means nothing is sent."""

import logging

logger = logging.getLogger(__name__)


def maybe_email_invoice(invoice, db, hospital_id, key, *, requested=False):
    """Email this invoice's PDF (already generated and kept at `key` by InvoicePDFView.build_and_keep) to the
    patient's registered email, if the hospital's invoice_email_mode allows it. `requested` is front desk's own
    explicit ask (the on-demand checkbox) — automatic mode ignores it and always sends; off mode never sends."""
    from apps.hospital_setup.models import HospitalEmailSettings

    settings_row = HospitalEmailSettings.objects.using(db).filter(pk=1).first()
    mode = settings_row.invoice_email_mode if settings_row else HospitalEmailSettings.INVOICE_EMAIL_OFF
    if mode == HospitalEmailSettings.INVOICE_EMAIL_OFF:
        return
    if mode == HospitalEmailSettings.INVOICE_EMAIL_ON_DEMAND and not requested:
        return
    if not key:
        return

    from apps.hospital_patients.models import HospitalPatient
    from apps.patients.models import Patient

    hospital_patient = HospitalPatient.objects.using(db).filter(pk=invoice.patient_id).first()
    if hospital_patient is None or not getattr(hospital_patient, "awpid", ""):
        return
    patient = Patient.objects.using("default").filter(awpid=hospital_patient.awpid).first()
    if patient is None or not patient.email:
        return

    from apps.hospital_setup.email_services import get_hospital_mail_connection

    connection = get_hospital_mail_connection(db)
    if connection is None:
        return

    from core import storage as blob_storage

    try:
        pdf_bytes = blob_storage.get_bytes(key)
    except Exception:
        logger.exception("invoice %s: could not read the stored PDF to email it", invoice.pk)
        return

    from django.utils.html import escape
    from apps.hospital_master.models import Hospital
    from core.messaging import send_email_with_attachments

    hospital = Hospital.objects.using("default").filter(pk=hospital_id).first()
    hospital_name = hospital.name if hospital else "your hospital"
    from_email = (f"{settings_row.from_name} <{settings_row.smtp_username}>"
                  if settings_row.from_name else settings_row.smtp_username)

    subject = f"Your invoice {invoice.invoice_number} from {hospital_name}"
    body = (
        f"Dear {patient.full_name},\n\n"
        f"Please find attached your invoice {invoice.invoice_number} from {hospital_name}.\n\n"
        f"If you have any questions about this bill, please contact {hospital_name} directly.\n\n"
        f"Warm regards,\n{hospital_name}"
    )
    # Sent alongside the plain-text body (never HTML-only), so a client that can't render HTML still shows
    # something readable. Patient/hospital/invoice names are user-entered data, so they're escaped before going into markup.
    safe_name, safe_hospital, safe_number = escape(patient.full_name), escape(hospital_name), escape(invoice.invoice_number)
    html_body = (
        f'<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto">'
        f'<div style="background:#e1f5ee;padding:20px;text-align:center">'
        f'<p style="margin:0;font-size:20px;font-weight:bold;color:#085041">{safe_hospital}</p>'
        f'</div>'
        f'<div style="padding:20px;color:#1a1a1a;font-size:14px;line-height:1.7">'
        f'<p style="margin:0 0 14px">Dear {safe_name},</p>'
        f'<p style="margin:0 0 14px">Please find attached your invoice <strong>{safe_number}</strong> from '
        f'<strong>{safe_hospital}</strong>.</p>'
        f'<p style="margin:0 0 20px">If you have any questions about this bill, please contact '
        f'{safe_hospital} directly.</p>'
        f'<p style="margin:0">Warm regards,<br><strong>{safe_hospital}</strong></p>'
        f'</div>'
        f'</div>'
    )
    send_email_with_attachments(
        patient.email, subject, body, [(f"{invoice.invoice_number}.pdf", pdf_bytes, "application/pdf")],
        connection=connection, from_email=from_email, html_body=html_body)
