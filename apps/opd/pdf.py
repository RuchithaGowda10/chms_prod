"""apps/opd/pdf.py — the prescription, consultation note and handwritten-pages PDFs: the data below is filled into the hospital's template for the document
(or the built-in default) and printed."""
from apps.hospital_setup.document_templates import hospital_block, patient_block, render_document
from core.pdf_render import qr_data_uri

FREQ_LABEL = {
    "od": "Once daily", "bd": "Twice daily", "td": "3x daily", "qid": "4x daily",
    "sos": "As needed", "stat": "Immediately", "nocte": "At night", "mane": "Morning",
}
ROUTE_LABEL = {
    "oral": "Oral", "iv": "IV", "im": "IM", "sc": "Subcutaneous",
    "topical": "Topical", "inhaled": "Inhaled", "rectal": "Rectal", "sublingual": "Sublingual",
}


def _title(value):
    return (value or "").replace("_", " ").title()


def _date(value):
    return value.strftime("%d %b %Y") if value else "—"


def generate_prescription_pdf(prescription, items, doctor_name, patient, branch, hospital_name, visit_date=None, db=None, doctor_reg_no=""):
    """prescription: opd.Prescription instance; `db` is the hospital's database alias, where its own prescription template is looked up."""
    qr = ""
    try:    # "scan to save in My Reports"
        awpid = getattr(patient, "awpid", "") if patient else ""
        if prescription.rx_number and awpid:
            from core.utils import issue_qr_url
            qr = qr_data_uri(issue_qr_url(doc_type="prescription", public_document_id=prescription.rx_number, awpid=awpid))
    except Exception:
        qr = ""
    context = {
        **hospital_block(hospital_name, branch),
        "rx_number": prescription.rx_number or str(prescription.pk)[:8], "date": _date(visit_date or prescription.created_at), "status": _title(prescription.status),
        "qr_image": qr, "patient": patient_block(patient), "doctor_name": doctor_name or "", "doctor_reg_no": doctor_reg_no or "",
        "items": [{"drug_name": i.drug_name, "dosage": i.dosage, "frequency": FREQ_LABEL.get(i.frequency, i.frequency),
                   "route": ROUTE_LABEL.get(i.route, i.route), "days": i.duration_days or "", "instructions": i.instructions or ""} for i in items],
        "notes": getattr(prescription, "notes", "") or "",
    }
    return render_document(db, "prescription", context)


def generate_encounter_summary_pdf(encounter, appointment, diagnoses, rx_items, doctor_name, patient, branch, hospital_name, db=None, doctor_reg_no=""):
    """The consultation note of a visit; `db` is the hospital's database alias, where its own template is looked up."""
    context = {
        **hospital_block(hospital_name, branch),
        "date": _date(appointment.scheduled_date if appointment else None), "status": encounter.get_status_display(),
        "patient": patient_block(patient), "doctor_name": doctor_name or "", "doctor_reg_no": doctor_reg_no or "",
        "chief_complaint": getattr(appointment, "chief_complaint", "") if appointment else "",
        "diagnoses": [{"code": d.get("code", "—"), "description": d.get("description", ""), "is_primary": bool(d.get("is_primary"))} for d in diagnoses or []],
        "rx_items": [{"drug_name": i.drug_name or "—", "details": " · ".join(b for b in [
            i.dosage, FREQ_LABEL.get(i.frequency, i.frequency), ROUTE_LABEL.get(i.route, i.route), f"× {i.duration_days}d" if i.duration_days else None] if b)}
            for i in rx_items or []],
        "advice": encounter.advice_to_patient or "", "follow_up_days": encounter.follow_up_in_days or "",
    }
    return render_document(db, "consultation_note", context)


def images_to_pdf(page_data_uris, *, header=None, db=None):
    """One PDF page per "data:image/...;base64,..." string (the pages of the consult pad), from the hospital's handwritten-pages template. None when there
    is no usable page."""
    pages = [u for u in page_data_uris or [] if isinstance(u, str) and u.startswith("data:image/") and "," in u]
    if not pages:
        return None
    return render_document(db, "handwritten_pages", {"title": header or "Handwritten pages", "pages": pages})
