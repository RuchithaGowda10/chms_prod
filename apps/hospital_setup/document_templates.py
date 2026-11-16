"""apps/hospital_setup/document_templates.py — the documents a hospital issues are printed from HTML templates (see core/pdf_render.py).

Each document type has a built-in default template (default_templates/<type>.html), the list of variables a template may use, and a sample set of data for
previews. A hospital can upload its own template for a type (the DocumentTemplate table); that one is used while it is switched on."""
import logging
from pathlib import Path

from core.pdf_render import TemplateProblem, render_pdf

logger = logging.getLogger(__name__)

DEFAULTS_DIR = Path(__file__).resolve().parent / "default_templates"

_HOSPITAL = [
    ("hospital_name", "The hospital's name"),
    ("branch_address", "The branch address on one line (empty if none)"),
    ("branch_phone", "The branch phone (empty if none)"),
]
_PATIENT = [
    ("patient.name", "Patient's full name"),
    ("patient.uhid", "The hospital's patient number"),
    ("patient.gender", "Male, Female or Other (empty if unknown)"),
]

DOCUMENT_TYPES = {
    "prescription": {
        "label": "Prescription",
        "help": "The signed prescription given to the patient.",
        "variables": _HOSPITAL + [
            ("rx_number", "Prescription number"), ("date", "Visit date, e.g. 12 Nov 2026"), ("status", "Prescription status"),
            ("qr_image", "QR code image to save the prescription in My Reports (use as <img src>; empty if none)"),
        ] + _PATIENT + [
            ("patient.date_of_birth", "Date of birth (empty if unknown)"), ("doctor_name", "Prescribing doctor, without Dr."),
            ("items", "List of medicines: each has drug_name, dosage, frequency, route, days, instructions"), ("notes", "Prescription notes"),
        ],
        "sample": {
            "hospital_name": "Sample Hospital", "branch_address": "12 MG Road, Bengaluru, Karnataka, 560001", "branch_phone": "080 1234 5678",
            "rx_number": "RX-000123", "date": "12 Nov 2026", "status": "Active", "qr_image": "",
            "patient": {"name": "Aarav Sharma", "uhid": "UHID-000045", "gender": "Male", "date_of_birth": "04 Mar 2021"}, "doctor_name": "Meera Nair",
            "items": [
                {"drug_name": "Paracetamol 250 mg", "dosage": "5 ml", "frequency": "Twice daily", "route": "Oral", "days": 3, "instructions": "After food"},
                {"drug_name": "Amoxicillin syrup", "dosage": "5 ml", "frequency": "3x daily", "route": "Oral", "days": 5, "instructions": ""},
            ],
            "notes": "Plenty of fluids. Review after 5 days.",
        },
    },
    "consultation_note": {
        "label": "Consultation note",
        "help": "The typed summary of a consultation: complaint, diagnoses, medicines and advice.",
        "variables": _HOSPITAL + [("date", "Visit date"), ("status", "Consultation status")] + _PATIENT + [
            ("patient.date_of_birth", "Date of birth (empty if unknown)"), ("doctor_name", "Consulting doctor, without Dr."),
            ("chief_complaint", "Chief complaint"), ("diagnoses", "List of diagnoses: each has code, description, is_primary"),
            ("rx_items", "List of medicines: each has drug_name and details (dose, frequency, route, days on one line)"),
            ("advice", "Advice to the patient"), ("follow_up_days", "Follow-up in this many days (empty if none)"),
        ],
        "sample": {
            "hospital_name": "Sample Hospital", "branch_address": "12 MG Road, Bengaluru, Karnataka, 560001", "branch_phone": "080 1234 5678",
            "date": "12 Nov 2026", "status": "Signed", "patient": {"name": "Aarav Sharma", "uhid": "UHID-000045", "gender": "Male", "date_of_birth": "04 Mar 2021"},
            "doctor_name": "Meera Nair", "chief_complaint": "Fever and cough for two days.",
            "diagnoses": [{"code": "J06.9", "description": "Acute upper respiratory infection", "is_primary": True}],
            "rx_items": [{"drug_name": "Paracetamol 250 mg", "details": "5 ml · Twice daily · Oral · × 3d"}],
            "advice": "Plenty of fluids and rest.", "follow_up_days": 5,
        },
    },
    "invoice": {
        "label": "Invoice",
        "help": "The bill printed for a patient, with its lines and payments.",
        "variables": _HOSPITAL + [
            ("invoice_number", "Invoice number"), ("date", "Invoice date"), ("status", "Invoice status"),
            ("qr_image", "QR receipt image (use as <img src>; empty if none)"),
        ] + _PATIENT + [
            ("patient.mobile", "Patient's mobile (empty if unknown)"),
            ("items", "List of lines: each has description, quantity, unit_price, tax_rate, total (money already formatted)"),
            ("subtotal", "Subtotal, formatted"), ("tax", "Tax amount, formatted (empty if none)"), ("discount", "Discount, formatted (empty if none)"),
            ("total", "Total, formatted"), ("paid", "Amount paid, formatted"), ("balance", "Balance due, formatted"),
            ("payments", "List of payments: each has when, amount, mode, reference"),
        ],
        "sample": {
            "hospital_name": "Sample Hospital", "branch_address": "12 MG Road, Bengaluru, Karnataka, 560001", "branch_phone": "080 1234 5678",
            "invoice_number": "INV-000045", "date": "12 Nov 2026", "status": "Partially Paid", "qr_image": "",
            "patient": {"name": "Aarav Sharma", "uhid": "UHID-000045", "gender": "Male", "mobile": "9876543210"},
            "items": [
                {"description": "General Consultation", "quantity": 1, "unit_price": "Rs. 500.00", "tax_rate": "0", "total": "Rs. 500.00"},
                {"description": "Complete Blood Count", "quantity": 1, "unit_price": "Rs. 350.00", "tax_rate": "5", "total": "Rs. 350.00"},
            ],
            "subtotal": "Rs. 850.00", "tax": "Rs. 17.50", "discount": "", "total": "Rs. 867.50", "paid": "Rs. 500.00", "balance": "Rs. 367.50",
            "payments": [{"when": "12 Nov 2026, 11:15 AM", "amount": "Rs. 500.00", "mode": "UPI", "reference": "UPI12345"}],
        },
    },
    "handwritten_pages": {
        "label": "Handwritten pages",
        "help": "The pages a doctor writes on the consult pad, stitched into one PDF.",
        "variables": [("title", "The document title with the hospital's name"), ("pages", "List of page images (use each as <img src>)")],
        "sample": {"title": "Handwritten Prescription — 12 Nov 2026  ·  Sample Hospital", "pages": []},
    },
}


def default_html(document_type):
    return (DEFAULTS_DIR / f"{document_type}.html").read_text(encoding="utf-8")


def current_template(db, document_type):
    """(html, source) for the type: the hospital's own template while it is switched on, else the built-in default. source is "custom" or "default"."""
    from apps.hospital_setup.models import DocumentTemplate

    if db:
        row = DocumentTemplate.objects.using(db).filter(document_type=document_type, is_active=True).first()
        if row is not None and row.file:
            from core import storage as blob_storage
            try:
                return blob_storage.get_bytes(row.file.name).decode("utf-8-sig"), "custom"
            except Exception:
                logger.exception("the hospital's %s template file could not be read (%s): the default is used", document_type, db)
    return default_html(document_type), "default"


def render_document(db, document_type, context):
    """The PDF bytes of a document, from the hospital's template for its type. A hospital template that fails when printed never stops a document from being
    made: the built-in default is used instead and the problem is logged."""
    html, source = current_template(db, document_type)
    try:
        return render_pdf(html, context)
    except TemplateProblem:
        if source == "default":
            raise
        logger.exception("the hospital's %s template failed (%s): the default was used", document_type, db)
        return render_pdf(default_html(document_type), context)


def sample_context(document_type):
    """A filled-in sample for previews. The handwritten pages get a plain placeholder image."""
    sample = dict(DOCUMENT_TYPES[document_type]["sample"])
    if document_type == "handwritten_pages":
        from core.pdf_render import qr_data_uri
        sample["pages"] = [qr_data_uri("Sample page", box_size=14, border=2)]
    return sample


# -- the data every document carries, built the same way for each --

_GENDER = {"M": "Male", "F": "Female", "O": "Other"}


def hospital_block(hospital_name, branch):
    """hospital_name, branch_address and branch_phone for a template."""
    address = ", ".join(p for p in [getattr(branch, "address", ""), getattr(branch, "city", ""), getattr(branch, "state", ""), getattr(branch, "pincode", "")] if p) if branch else ""
    return {"hospital_name": hospital_name or "Hospital", "branch_address": address, "branch_phone": (getattr(branch, "phone", "") or "") if branch else ""}


def patient_block(patient):
    """The patient's name, UHID, gender, date of birth and mobile for a template."""
    if not patient:
        return {"name": "-", "uhid": "", "gender": "", "date_of_birth": "", "mobile": ""}
    details = patient.get_patient_details()
    dob = details.get("date_of_birth")
    return {"name": details.get("full_name") or "-", "uhid": patient.uhid, "gender": _GENDER.get(details.get("gender"), details.get("gender") or ""),
            "date_of_birth": dob.strftime("%d %b %Y") if hasattr(dob, "strftime") else (dob or ""), "mobile": details.get("mobile") or ""}
