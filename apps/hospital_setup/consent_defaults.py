"""apps/hospital_setup/consent_defaults.py — the consent form every hospital starts with, and what a hospital may change in it.

A hospital's form is stored as one JSON object (ConsentForm.config):

    title                 the heading of the form
    notice                the notice read before the questions, in plain paragraphs separated by a blank line
    rights                how to withdraw consent and use the other rights, and who to complain to
    grievance             {name, email, phone} of the person who answers complaints
    age_of_majority       a patient younger than this needs a parent or guardian to answer for them
    channels              which ways of taking consent the hospital allows: phone (the patient's own phone), tablet (a tablet at the desk),
                          assisted (front desk staff enter the answers while the patient confirms by a code)
    signature_required    the tablet way needs a drawn signature
    require_before_continue   front desk cannot go on from registration until consent is recorded
    session_minutes       how long a consent link stays open
    labels                every fixed phrase patients see: headings, buttons, field names, tags, the printed rows, the confirmation sentences
                          and the SMS text (see LABELS below)
    questions             a list of:
        code      a short name, unique in the form (letters, digits and _)
        text      what the patient agrees to, in the first person ("I agree that...")
        data      the personal data this covers, itemised
        purpose   what the data is used for
        service   the service or use this makes possible
        ground    "consent" (the patient says yes or no) or "legitimate_use" (shown for information, nothing to answer)
        required  consent without which the hospital cannot give the service; only a "consent" question can be required
        enabled   a switched-off question is not shown

The wording below is a starting point written to match what the Digital Personal Data Protection Act, 2023 and its Rules, 2025 ask of a notice
(the data, the purpose, what the service is, how to withdraw and complain). It is not legal advice: each hospital must have its own wording checked."""
import copy

GROUNDS = ("consent", "legitimate_use")
CHANNELS = ("phone", "tablet", "assisted")

# Every phrase on the form that is not a question: key -> (what it is, default wording, longest allowed). A hospital admin may change all of them. Some
# contain placeholders in curly brackets that are filled in when the form is used: {mobile} the masked mobile a code went to, {staff} the staff
# member's name, {hospital_name}, {link}.
LABELS = {
    # headings
    "notice_heading":            ("Heading above the notice", "Notice", 60),
    "answers_heading":           ("Heading above the questions", "Your answers", 60),
    "rights_heading":            ("Heading above the rights text", "Your rights", 60),
    "guardian_heading":          ("Heading of the parent or guardian section", "Parent or guardian", 60),
    "confirm_code_heading":      ("Heading of the confirmation step (one-time code)", "Confirm with a code", 60),
    "confirm_signature_heading": ("Heading of the confirmation step (signature)", "Sign to confirm", 60),
    # what each question shows
    "data_label":                ("Label for the data a question covers", "Data", 40),
    "purpose_label":             ("Label for a question's purpose", "Purpose", 40),
    "service_label":             ("Label for what a question makes possible", "What it makes possible", 60),
    "grievance_label":           ("Label before the grievance officer's details", "Grievance officer", 60),
    # answers and tags
    "yes":                       ("The Yes button", "Yes", 20),
    "no":                        ("The No button", "No", 20),
    "info_answer":               ("What the printed form shows for an information-only item", "For information", 40),
    "tag_required":              ("Tag on a question that is needed to give care", "Needed to give you care", 60),
    "tag_optional":              ("Tag on an optional question", "Optional", 40),
    "tag_info":                  ("Tag on an information-only item (printed form)", "Shown for information: no answer is needed", 100),
    "info_hint":                 ("Line under an information-only item on the patient's page", "Shown for your information. There is nothing to answer.", 160),
    # the parent or guardian
    "guardian_name_label":       ("Label of the guardian's name box", "Your full name", 60),
    "guardian_relation_label":   ("Label of the guardian's relation box", "Your relation to the patient", 60),
    # the printed copy's header rows
    "patient_label":             ("Printed form: label of the patient row", "Patient", 40),
    "dob_label":                 ("Printed form: label of the date of birth row", "Date of birth", 40),
    "answered_by_label":         ("Printed form: label of the row naming the guardian", "Answered by", 40),
    "date_label":                ("Printed form: label of the date row", "Date and time", 40),
    # buttons
    "send_code_button":          ("Button that sends the one-time code", "Send me a code", 60),
    "submit_button":             ("Button that submits the answers", "Submit my answers", 60),
    # messages
    "done_title":                ("Title shown after the answers are saved", "Thank you", 80),
    "done_text":                 ("Text shown after the answers are saved", "Your consent has been recorded and a copy is kept in your record. You can close this page now.", 300),
    "confirm_phone":             ("Printed sentence: confirmed with a code. Use {mobile}", "Confirmed with a one-time code sent to {mobile}.", 300),
    "confirm_tablet":            ("Printed sentence: confirmed by signature on the tablet", "Confirmed by the signature below, drawn on a tablet at the front desk.", 300),
    "confirm_assisted":          ("Printed sentence: answers entered by staff. Use {staff} and {mobile}",
                                  "The answers were entered by front desk staff ({staff}) as the patient gave them, and confirmed with a one-time code sent to {mobile}.", 400),
    "sms_link":                  ("Text message that carries the link. Use {hospital_name} and {link}", "{hospital_name}: please read and answer your consent form here: {link}", 300),
}


DEFAULT_CONFIG = {
    "title": "Consent for the use of your personal data",
    "notice": (
        "{hospital_name} (\"the hospital\") collects and uses your personal data to give you medical care. This page tells you what we use, why we use it, "
        "and what you can do about it, before we ask for your agreement.\n\n"
        "You decide each question below on its own. You can say no to any question marked optional, and we will still treat you.\n\n"
        "Some records, such as your medical record and your bills, must be kept for the period the law requires. That does not change if you withdraw "
        "a consent later."
    ),
    "rights": (
        "You can withdraw any consent at any time, as easily as you gave it: tell the front desk, or use the Atomwalk patient app. Care you have "
        "already received is not affected. When you withdraw, we stop using your data for that purpose, except where the law requires us to keep it.\n\n"
        "You can also ask to see the personal data we hold about you, ask us to correct or erase it, and name someone to act for you if you cannot. "
        "To do any of this, or to make a complaint, contact the grievance officer named below. If your complaint is not answered, you can complain to the "
        "Data Protection Board of India."
    ),
    "grievance": {"name": "", "email": "", "phone": ""},
    "labels": {key: default for key, (_what, default, _max) in LABELS.items()},
    "age_of_majority": 18,
    "channels": {"phone": True, "tablet": True, "assisted": False},
    "signature_required": True,
    "require_before_continue": True,
    "session_minutes": 15,
    "questions": [
        {
            "code": "care_records", "enabled": True, "required": True, "ground": "consent",
            "text": "I agree that the hospital may keep my personal details and my visit records to give me treatment and care.",
            "data": "Name, date of birth, gender, contact details and address; health conditions, vital signs, diagnoses, prescriptions, test results and bills.",
            "purpose": "To treat me, to keep my medical record and to bill for my care.",
            "service": "Registration, appointments, consultations, prescriptions, reports and billing at this hospital.",
        },
        {
            "code": "reminders", "enabled": True, "required": False, "ground": "consent",
            "text": "I agree to receive reminders about my appointments and follow-up visits by SMS, WhatsApp or email.",
            "data": "My name, mobile number, email address, and the date, time and doctor of my appointment or follow-up.",
            "purpose": "To remind me of visits so that I do not miss them.",
            "service": "Appointment and follow-up reminders.",
        },
        {
            "code": "network_link", "enabled": True, "required": False, "ground": "consent",
            "text": "I agree that my records may be linked to my Atomwalk health ID, so that other hospitals I choose to visit can see them with my approval.",
            "data": "My Atomwalk health ID, name, date of birth, and the visit records and reports I allow to be shared.",
            "purpose": "To keep my health history together across the hospitals I visit.",
            "service": "Seeing my records in the Atomwalk patient app and sharing them with a doctor of my choice.",
        },
        {
            "code": "report_reading", "enabled": True, "required": False, "ground": "consent",
            "text": "I agree that reports I upload to my record may be read by software (AI) to find the type of report, its date and its values.",
            "data": "The reports and prescriptions I upload, and the text, dates and values read from them.",
            "purpose": "To file my reports correctly and to build my health timeline.",
            "service": "Automatic filing of my uploaded reports and the health timeline.",
        },
        {
            "code": "consultation_recording", "enabled": False, "required": False, "ground": "consent",
            "text": "I agree that my consultation with the doctor may be recorded as audio, to be turned into written notes for my record.",
            "data": "The audio of my consultation and the notes made from it.",
            "purpose": "To help the doctor write my consultation notes.",
            "service": "Written consultation notes made from speech.",
        },
        {
            "code": "medical_emergency", "enabled": True, "required": False, "ground": "legitimate_use",
            "text": "In a medical emergency, the hospital may use my personal data to give me urgent treatment, even if I cannot answer.",
            "data": "My name, age, known conditions, allergies, medicines and emergency contacts.",
            "purpose": "To save my life or protect my health when I cannot consent.",
            "service": "Emergency treatment.",
        },
    ],
}


# ── the questions every hospital's form must carry ────────────────────────────────────────────────
# These are fixed by the platform: a hospital cannot edit, hide, reorder or remove them, because they are what the Digital Personal Data Protection Act, 2023
# asks a notice and consent request to cover (the data, the purpose, what it makes possible). A hospital adds its own questions after them.
# `reminders`, `report_reading` and `emergency_qr` are the same choices the patient has in the Atomwalk app: an answer given at the hospital sets the
# patient's switch in the app (see consent_services._sync_patient_app).
FIXED_CODES = ("care_records", "medical_emergency", "emergency_qr", "reminders", "report_reading", "network_link")
APP_SYNC = {"reminders": "reminders", "report_reading": "ai_reading", "emergency_qr": "emergency_qr"}     # form question -> the app's switch

_FIXED = {q["code"]: q for q in DEFAULT_CONFIG["questions"] if q["code"] in FIXED_CODES}
_FIXED["emergency_qr"] = {
    "code": "emergency_qr", "enabled": True, "required": False, "ground": "consent",
    "text": "I agree that a short summary of my health (blood group, allergies, current medicines and my emergency contact) may be shown to a person who scans my emergency QR code.",
    "data": "My name, age, blood group, allergies, long-term conditions, current medicines and emergency contact.",
    "purpose": "So that a person helping me in an emergency can see what they need to know.",
    "service": "The emergency QR code in the Atomwalk patient app.",
}


def fixed_questions():
    """Copies of the fixed questions, in order, marked locked."""
    return [{**copy.deepcopy(_FIXED[code]), "locked": True, "enabled": True} for code in FIXED_CODES]


def merge_fixed(questions):
    """The fixed questions followed by the hospital's own. A stored form that lacks a fixed question (made before it existed) gets it here."""
    own = [{**q, "locked": False} for q in (questions or []) if isinstance(q, dict) and q.get("code") not in FIXED_CODES]
    return fixed_questions() + own


DEFAULT_CONFIG["questions"] = merge_fixed(DEFAULT_CONFIG["questions"])


class ConsentProblem(ValueError):
    """The form (or an answer to it) cannot be accepted. `problems` lists what is wrong, in words for the person who must fix it."""
    def __init__(self, problems, code="invalid"):
        self.problems = [problems] if isinstance(problems, str) else list(problems)
        self.code = code
        super().__init__(" ".join(self.problems))


def default_config():
    return copy.deepcopy(DEFAULT_CONFIG)


def with_defaults(config):
    """A stored form with anything it lacks filled in from the defaults (a form saved before a setting existed has no value for it)."""
    config = dict(config)
    labels = {key: default for key, (_what, default, _max) in LABELS.items()}
    labels.update({k: v for k, v in (config.get("labels") or {}).items() if k in LABELS and isinstance(v, str) and v.strip()})
    config["labels"] = labels
    config["questions"] = merge_fixed(config.get("questions"))
    return config
