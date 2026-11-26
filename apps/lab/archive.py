"""apps/lab/archive.py — a delivered lab report goes to the patient: into their My Reports and into the shared lab results, and the hospital keeps its own copy."""
import base64
import logging

logger = logging.getLogger(__name__)

_MIMES = ("application/pdf", "image/jpeg", "image/png")


def publish_report(report, db, hospital_id, file_bytes=None):
    """Make a delivered report the patient's: the PDF (the uploaded file as a PDF with a QR to save it, or one made from the results) is kept in the hospital's
    folder and the patient's, a "Lab report" appears in My Reports, and the shared lab result is written. Returns the My Reports document, or None."""
    from apps.documents.models import LabResult, MedicalDocument
    from apps.documents.lib_documents import source_uuid
    from apps.hospital_master.models import Hospital
    from apps.hospital_patients.models import HospitalEvent, HospitalPatient
    from apps.hospital_setup.models import Branch
    from apps.lab import normalise
    from apps.lab.models import LabReportItem, LabRequest
    from apps.lab.pdf import generate_lab_report_pdf
    from apps.lab.pdf_qr import stamp_qr
    from apps.opd.archive import store_issued_pdf
    from apps.patients.models import Patient
    from core import storage as blob_storage
    from core.utils import issue_qr_url

    patient = HospitalPatient.objects.using(db).filter(pk=report.patient_id).first()
    awpid = getattr(patient, "awpid", "") or ""
    if not awpid:
        return None
    source = {"source_type": MedicalDocument.Source.LAB_REPORT, "source_id": source_uuid(report.id)}
    existing = MedicalDocument.objects.using("default").filter(**source).first()
    if existing is not None:
        return existing

    req = LabRequest.objects.using(db).select_related("test").filter(pk=report.request_id).first()
    test_name = req.test.name if req else "Lab Report"
    branch = Branch.objects.using(db).filter(pk=req.branch_id).first() if req else None
    hospital = Hospital.objects.using("default").filter(pk=hospital_id).first()
    when = report.delivered_at.date() if report.delivered_at else None

    token = ""
    if report.report_number:
        try:
            token = issue_qr_url(doc_type="lab_report", public_document_id=report.report_number, awpid=awpid)
        except Exception:
            token = ""

    pdf_bytes = None
    if report.file_url:
        try:
            declared = (report.mime_type or "application/pdf").strip()
            pdf_bytes, _ = normalise.to_pdf(file_bytes if file_bytes is not None else blob_storage.get_bytes(report.file_url), declared if declared in _MIMES else "application/pdf")
        except Exception:
            logger.warning("lab archive: could not read the uploaded file for report %s", report.id, exc_info=True)
    if pdf_bytes is None:
        items = list(LabReportItem.objects.using(db).filter(report_id=report.id))
        pdf_bytes = generate_lab_report_pdf(report=report, items=items, patient=patient, branch=branch, hospital_name=hospital.name if hospital else "Hospital",
                                            test_name=test_name, qr_token=token)
    elif token:
        pdf_bytes = stamp_qr(pdf_bytes, token)

    title = f"{test_name}" + (f" — {when}" if when else "")
    _row, shared = store_issued_pdf(
        pdf_bytes, db, patient, hospital_id, folder="lab-reports", category="lab-report", doc_type="lab_report", event_type=HospitalEvent.TYPE_LAB,
        event_at=report.delivered_at, source_type=MedicalDocument.Source.LAB_REPORT, source_id=source["source_id"], name=f"{title}.pdf", document_date=when)

    try:
        registry = Patient.objects.using("default").filter(awpid=awpid).first()
        if registry is not None:
            LabResult.objects.using("default").update_or_create(
                patient=registry, source_hospital_id=hospital_id, delivered_at=report.delivered_at,
                defaults={"test_name": test_name, "result_summary": report.result_summary, "document": shared})
    except Exception:
        logger.exception("lab: the shared lab result could not be written for report %s", report.id)
    return shared
