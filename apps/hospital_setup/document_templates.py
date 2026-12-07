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
    ("patient.email", "Patient's email address (empty if none)"),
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
            ("doctor_reg_no", "The doctor's medical council registration number (empty if not recorded)"),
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
            ("doctor_reg_no", "The doctor's medical council registration number (empty if not recorded)"),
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
    "discharge_summary": {
        "label": "Discharge summary",
        "help": "The summary of an inpatient stay the doctor signs at discharge; it is also published to the patient's record.",
        "variables": _HOSPITAL + _PATIENT + [
            ("patient.date_of_birth", "Date of birth (empty if unknown)"), ("admission_number", "The stay's IP number"), ("department", "Department"),
            ("admitted_at", "When admitted, e.g. 10 Nov 2026, 09:30 AM"), ("discharged_at", "When discharged"), ("discharge_type", "Normal, Death, ..."),
            ("doctor_name", "Attending doctor, without Dr."), ("doctor_reg_no", "The doctor's registration number (empty if not recorded)"),
            ("reason", "Reason for admission"), ("diagnoses", "List of diagnoses: each has code, description, is_primary"),
            ("procedures", "List of procedures: each has name, date, details"), ("investigations", "List of tests ordered: each has name and date"),
            ("medications", "Medicines on discharge: each has drug_name and details"), ("course_in_hospital", "Course in hospital"),
            ("condition_at_discharge", "Condition at discharge"), ("advice", "Advice"), ("follow_up_days", "Follow-up in this many days (empty if none)"),
            ("signed_by", "The doctor who signed"), ("signed_at", "When it was signed"),
        ],
        "sample": {
            "hospital_name": "Sample Hospital", "branch_address": "12 MG Road, Bengaluru, Karnataka, 560001", "branch_phone": "080 1234 5678",
            "patient": {"name": "Ravi Kumar", "uhid": "UHID-000052", "gender": "Male", "date_of_birth": "14 Jun 1968"},
            "admission_number": "IP-000014", "department": "General Medicine", "admitted_at": "10 Nov 2026, 09:30 AM", "discharged_at": "14 Nov 2026, 10:15 AM",
            "discharge_type": "Normal", "doctor_name": "Meera Nair", "doctor_reg_no": "KMC 45321", "reason": "Fever with breathlessness for three days.",
            "diagnoses": [{"code": "J18.9", "description": "Community acquired pneumonia", "is_primary": True},
                          {"code": "E11.9", "description": "Type 2 diabetes mellitus", "is_primary": False}],
            "procedures": [], "investigations": [{"name": "Complete Blood Count", "date": "2026-11-10"}, {"name": "Chest X-ray", "date": "2026-11-10"}],
            "medications": [{"drug_name": "Amoxicillin-clavulanate 625 mg", "details": "1 tab · Three times daily · oral · × 5d"}],
            "course_in_hospital": "Treated with IV antibiotics and oxygen; fever settled on day 2 and oxygen was stopped on day 3.",
            "condition_at_discharge": "Stable, afebrile, walking without help.", "advice": "Complete the antibiotics. Check sugars twice daily.",
            "follow_up_days": 7, "signed_by": "Meera Nair", "signed_at": "14 Nov 2026, 09:50 AM",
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
            ("subtotal", "Subtotal, formatted"), ("tax", "Tax amount, formatted (empty if none)"),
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
            "subtotal": "Rs. 850.00", "tax": "Rs. 17.50", "total": "Rs. 867.50", "paid": "Rs. 500.00", "balance": "Rs. 367.50",
            "payments": [{"when": "12 Nov 2026, 11:15 AM", "amount": "Rs. 500.00", "mode": "UPI", "reference": "UPI12345"}],
        },
    },
    "consent_form": {
        "label": "Consent form",
        "help": "The signed copy of the consent form a patient answered, kept in their record.",
        "variables": _HOSPITAL + _PATIENT + [
            ("patient.date_of_birth", "Date of birth (empty if unknown)"), ("form_title", "The heading of the consent form"), ("labels", "The hospital's wording for the headings and labels: use as labels.notice_heading, labels.answers_heading, labels.rights_heading, labels.data_label, labels.purpose_label, labels.service_label, labels.grievance_label, labels.patient_label, labels.dob_label, labels.answered_by_label, labels.date_label"),
            ("form_version", "The version number of the form that was answered"), ("date", "When it was answered, e.g. 12 Nov 2026, 11:15 AM"),
            ("notice_paragraphs", "The notice, as a list of paragraphs"), ("rights_paragraphs", "The rights text, as a list of paragraphs"),
            ("items", "The questions: each has text, data, purpose, service, answer_label (Yes, No or For information), answer_class (yes, no or info) and kind_label"),
            ("given_by_name", "The guardian who answered for a child (empty otherwise)"), ("given_by_relation", "The guardian's relationship to the patient"),
            ("grievance_name", "The grievance officer's name"), ("grievance_email", "The grievance officer's email"), ("grievance_phone", "The grievance officer's phone"),
            ("confirmation", "How the answers were confirmed (a one-time code, a signature, or staff entry)"),
            ("signature_image", "The drawn signature (use as <img src>; empty if none)"),
        ],
        "sample": {
            "hospital_name": "Sample Hospital", "branch_address": "12 MG Road, Bengaluru, Karnataka, 560001", "branch_phone": "080 1234 5678",
            "patient": {"name": "Aarav Sharma", "uhid": "UHID-000045", "gender": "Male", "date_of_birth": "04 Mar 2021"},
            "labels": {"notice_heading": "Notice", "answers_heading": "Your answers", "rights_heading": "Your rights", "data_label": "Data", "purpose_label": "Purpose", "service_label": "What it makes possible", "grievance_label": "Grievance officer", "patient_label": "Patient", "dob_label": "Date of birth", "answered_by_label": "Answered by", "date_label": "Date and time"},
            "form_title": "Consent for the use of your personal data", "form_version": 1, "date": "12 Nov 2026, 11:15 AM",
            "notice_paragraphs": ["Sample Hospital collects and uses your personal data to give you medical care.", "You decide each question on its own."],
            "rights_paragraphs": ["You can withdraw any consent at any time, as easily as you gave it."],
            "items": [
                {"text": "I agree that the hospital may keep my personal details and my visit records to give me treatment and care.",
                 "data": "Name, date of birth, contact details, health records and bills.", "purpose": "To treat me and keep my medical record.",
                 "service": "Registration, consultation, prescriptions and billing.", "answer_label": "Yes", "answer_class": "yes", "kind_label": "Needed for your care"},
                {"text": "I agree to receive reminders about my appointments by SMS.", "data": "My name, mobile number and appointment details.",
                 "purpose": "To remind me of visits.", "service": "Appointment reminders.", "answer_label": "No", "answer_class": "no", "kind_label": "Optional"},
            ],
            "given_by_name": "Neha Sharma", "given_by_relation": "Mother",
            "grievance_name": "Grievance Officer", "grievance_email": "grievance@samplehospital.example", "grievance_phone": "080 1234 5679",
            "confirmation": "Confirmed with a one-time code sent to 98******10.", "signature_image": "",
        },
    },
    "report": {
        "label": "Payment ledger",
        "help": "The PDF of the payment ledger when an admin downloads it.",
        "variables": _HOSPITAL + [
            ("report_title", "The report's name"), ("filter_lines", "The filters in use, as a list of lines such as 'Doctor: Dr. Rao'"),
            ("generated_at", "When it was made"), ("generated_by", "Who made it"),
            ("cards", "The headline numbers: each has label, value and hint"),
            ("columns", "The column headings: each has label and align (left or right)"),
            ("rows", "The table rows: each is a list of cells, and each cell has text and align"),
            ("totals", "The bottom line of the table, as a list of cells (empty if none)"), ("notes", "Notes about how to read the numbers, as a list"),
        ],
        "sample": {
            "hospital_name": "Sample Hospital", "branch_address": "12 MG Road, Bengaluru, Karnataka, 560001", "branch_phone": "080 1234 5678",
            "report_title": "Payment ledger", "filter_lines": ["Period: 01 Nov 2026 to 30 Nov 2026", "Filters: None: everything in the period"],
            "generated_at": "30 Nov 2026, 06:15 PM", "generated_by": "Hospital Admin",
            "cards": [{"label": "Collected", "value": "1,385.00", "hint": "2 payments"}, {"label": "Cash", "value": "885.00", "hint": "1 payment"}],
            "columns": [{"label": "Date & Time", "align": "left"}, {"label": "Bill No.", "align": "left"}, {"label": "Patient", "align": "left"}, {"label": "Amount", "align": "right"}],
            "rows": [[{"text": "17 Nov 2026, 04:02 PM", "align": "left"}, {"text": "INV-000012", "align": "left"}, {"text": "Aarav Sharma (UHID-000045)", "align": "left"}, {"text": "885.00", "align": "right"}],
                     [{"text": "10 Nov 2026, 03:48 PM", "align": "left"}, {"text": "INV-000010", "align": "left"}, {"text": "Meera Rao (UHID-000046)", "align": "left"}, {"text": "500.00", "align": "right"}]],
            "totals": [{"text": "Total", "align": "left"}, {"text": "", "align": "left"}, {"text": "", "align": "left"}, {"text": "1,385.00", "align": "right"}],
            "notes": ["Payments are listed by the day they were taken."],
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
        return {"name": "-", "uhid": "", "gender": "", "date_of_birth": "", "mobile": "", "email": ""}
    details = patient.get_patient_details()
    dob = details.get("date_of_birth")
    return {"name": details.get("full_name") or "-", "uhid": patient.uhid, "gender": _GENDER.get(details.get("gender"), details.get("gender") or ""),
            "date_of_birth": dob.strftime("%d %b %Y") if hasattr(dob, "strftime") else (dob or ""), "mobile": details.get("mobile") or "",
            "email": details.get("email") or ""}
