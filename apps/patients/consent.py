"""apps/patients/consent.py — what a patient agrees to in the patient app (DPDP), and what the app is allowed to do because of it.

There are two kinds of item.
  * the privacy notice: required. A patient created on or after CONSENT_REQUIRED_FROM cannot use the app until they have agreed to it.
  * optional uses (emergency QR, automatic reading of reports, reminders): the patient answers yes or no to each on the same form.
Every item has a `version`: the version at which its wording last changed. A patient is asked again only for items whose version is newer than
the one they signed, so changing one paragraph does not make everyone sign everything again.

THE WORDING BELOW IS A DRAFT FOR COUNSEL. Change the text, then raise that item's `version`, and the patients who signed the old wording are asked
about that item at their next login.
"""
from datetime import date

from django.conf import settings

from apps.patients.models import Patient, PatientConsent

NOTICE = "privacy_notice"

# The outside services that handle patient data for us (data processors, DPDP Act section 11(1)(b)). Edit this list when a service is added or changed.
PROCESSORS = [
    {"name": "Amazon Web Services (Mumbai region)", "for": "Stores the documents you upload and the signed copies in your reports."},
    {"name": "Email delivery service", "for": "Sends one-time codes, invoices and messages to your email."},
    {"name": "SMS delivery service", "for": "Sends one-time codes and messages to your mobile, when SMS is switched on."},
]

ITEMS = [
    {
        "code": NOTICE, "version": 3, "required": True,
        "title": "Privacy notice",
        "summary": "How Atomwalk collects and uses your personal and health information.",
        "sections": [
            {"heading": "The law that protects you", "blocks": [
                {"type": "p", "text": "Atomwalk and the hospitals you visit collect and use your information under the Digital Personal Data Protection Act, 2023 (the DPDP Act). "
                                      "Section 5 requires us to give you this notice before we ask for your consent. Section 6 gives you the right to say yes or no to each optional use "
                                      "below, and to withdraw your consent at any time as easily as you gave it."},
                {"type": "p", "text": "Each hospital is responsible for its own record of you. Atomwalk runs this app and your shared Atomwalk health ID, which links your records across the "
                                      "hospitals you choose to visit."},
            ]},
            {"heading": "What we collect", "blocks": [
                {"type": "table", "columns": ["What", "Examples", "Why we need it"], "rows": [
                    ["Your details", "Name, date of birth, gender, mobile number, email, address, photo", "To run your account and to be sure it is you"],
                    ["People you add", "Name, date of birth and relationship of a child or family member", "To book visits and keep records for them"],
                    ["Bookings", "Hospital, doctor, date, time and the reason for the visit", "To book your visits and remind you"],
                    ["Health records", "Reports, prescriptions and bills you or a hospital add; vitals, diagnoses and notes made at a visit", "To keep your health history in one place"],
                    ["Security records", "When you sign in, your IP address, and who opened your records", "To keep your account safe, and so you can see who looked"],
                ]},
            ]},
            {"heading": "Why we use it", "blocks": [
                {"type": "list", "items": [
                    "To run your account and book your appointments.",
                    "To keep your health records in one place, so a hospital you choose can see what it needs to treat you.",
                    "To keep the service secure and to answer your questions and complaints.",
                ]},
                {"type": "p", "text": "We do not sell your information and we do not use it for advertising."},
            ]},
            {"heading": "Who can see it", "blocks": [
                {"type": "table", "columns": ["Who", "What they can see", "When"], "rows": [
                    ["You", "Everything in your account", "Always"],
                    ["A hospital that has treated you", "Its own record of you", "For your treatment there"],
                    ["A doctor you approve", "Only the records you choose to share", "Only while you allow it; you can end it at any time"],
                    ["Someone with your emergency QR code", "A short summary: name, age, blood group, allergies, long-term conditions, current medicines and your emergency contact", "Only if you keep the emergency QR on. A code works for 20 minutes and every scan is recorded"],
                    ["Services that run the app for us", "Only what they need to do that job", "Only to run the service for us"],
                ]},
            ]},
            {"heading": "Services that handle your information for us", "blocks": [
                {"type": "list", "items": ["%s: %s" % (x["name"], x["for"]) for x in PROCESSORS]},
            ]},
            {"heading": "How long we keep it", "blocks": [
                {"type": "table", "columns": ["What", "How long"], "rows": [
                    ["Your account information", "While your account is open. When you ask us to close it, we erase what we are not required to keep"],
                    ["Medical records made by a hospital", "The hospital keeps them for the period the law requires"],
                    ["Records of who opened your file", "For security, for a period the platform sets"],
                    ["This consent record", "While your account is open and for the period the law requires, so that your consent can be shown if it is questioned"],
                ]},
            ]},
            {"heading": "Your rights", "blocks": [
                {"type": "table", "columns": ["Your right", "Where in the Act", "Where to do it"], "rows": [
                    ["Get a summary of your information, see who it was shared with and who has opened it", "Section 11", "Privacy & Consent, Your rights"],
                    ["Change or withdraw any choice, at any time", "Section 6(4)", "Privacy & Consent, Your choices"],
                    ["Correct, complete or update your information", "Section 12", "Privacy & Consent, Your rights"],
                    ["Ask for your information to be erased", "Section 12", "My Profile, Password & Account"],
                    ["Make a complaint or ask a question", "Section 13", "Privacy & Consent, Your rights"],
                    ["Name someone to act for you if you die or cannot act for yourself", "Section 14", "Privacy & Consent, Your rights"],
                ]},
                {"type": "p", "text": "Once you have used our complaints route and are not satisfied, you can complain to the Data Protection Board of India."},
            ]},
            {"heading": "If something goes wrong", "blocks": [
                {"type": "p", "text": "If your information is lost, or opened by someone who should not have it, we will tell the Data Protection Board of India and the people affected (section 8(6))."},
            ]},
            {"heading": "If you are signing for someone else", "blocks": [
                {"type": "p", "text": "A parent or lawful guardian signs for a child or a person who has a guardian, and confirms that they are allowed to (section 9(1)). "
                                      "The signed copy goes into that person's reports."},
            ]},
        ],
    },
    {
        "code": "emergency_qr", "version": 2, "required": False, "default": True,
        "title": "Emergency QR code",
        "summary": "Lets a person scanning your QR code in an emergency see a short medical summary.",
        "data": "Your name, age, blood group, allergies, long-term conditions, current medicines and your emergency contact.",
        "purpose": "So that a person helping you in an emergency can see what they need to know.",
        "makes_possible": "An emergency QR code you can show on your phone or print.",
        "who_sees": "Anyone who scans the code, for 20 minutes after it is made. Each scan is recorded and shown to you under Who has opened my records.",
        "basis": ["6(1)", "6(4)", "7(f)"],
        "if_off": "Your QR code stops working. Anyone who scans it is told it is switched off. In an emergency, a person who cannot speak for themselves cannot have this summary seen.",
    },
    {
        "code": "ai_reading", "version": 2, "required": False, "default": True,
        "title": "Automatic reading of uploaded reports",
        "summary": "Reads the reports and prescriptions you upload to work out their type and pick out dates, values and medicines for your health timeline.",
        "data": "The reports and prescriptions you upload, and the text, dates, values and medicines read from them.",
        "purpose": "To file your reports correctly and to build your health timeline.",
        "makes_possible": "Automatic filing of your reports by type, and the health timeline.",
        "who_sees": "The results are shown to you and to any doctor you share your records with.",
        "basis": ["6(1)", "6(4)"],
        "if_off": "New uploads are stored but not read by the automated step. They stay in your reports and you can still set their type yourself. They do not appear in your timeline.",
    },
    {
        "code": "reminders", "version": 2, "required": False, "default": True,
        "title": "Appointment and follow-up reminders",
        "summary": "Sends reminders from hospitals about appointments and follow-up visits.",
        "data": "Your name, and the date, time and doctor of your appointment or follow-up.",
        "purpose": "To remind you of visits so that you do not miss them.",
        "makes_possible": "Reminders on your Notifications page. Text and email reminders will follow this choice too.",
        "who_sees": "You, and the hospital that made the booking.",
        "basis": ["6(1)", "7(a)"],
        "if_off": "Hospitals stop creating new reminders for you. You still see your appointments in the app.",
    },
]
ITEM = {i["code"]: i for i in ITEMS}
PURPOSES = [i for i in ITEMS if not i["required"]]          # the optional uses: what the screens and the checks in the rest of the code work with
BY_CODE = {p["code"]: p for p in PURPOSES}
NOTICE_VERSION = max(i["version"] for i in ITEMS)


def required_from():
    """The day the app started asking: a patient created before it is not asked ("we start fresh"), and keeps the defaults until they choose."""
    raw = getattr(settings, "CONSENT_REQUIRED_FROM", "") or ""
    try:
        return date.fromisoformat(raw)
    except ValueError:
        return date.max                                             # a bad setting asks nobody rather than locking everybody out


def _latest(patient):
    """{code: newest PatientConsent row} for one patient."""
    out = {}
    for row in PatientConsent.objects.using("default").filter(patient=patient).order_by("id"):
        out[row.purpose] = row
    return out


def allows(awpid, purpose):
    """True when the patient with this AWPID allows this use. An unknown purpose is refused. A patient with no app account (a hospital-only
    patient has nobody to switch anything off) gets the purpose's default."""
    spec = BY_CODE.get(purpose)
    if spec is None:
        return False
    patient = Patient.objects.using("default").filter(awpid=awpid).only("id").first() if awpid else None
    if patient is None:
        return spec["default"]
    row = PatientConsent.objects.using("default").filter(patient=patient, purpose=purpose).order_by("-id").first()
    return spec["default"] if row is None else row.granted


def pending_items(patient):
    """The items this patient still has to answer: [] when they need not sign, or have signed everything at its current version.
    A patient created before the start day, who has never signed anything, is not asked."""
    rows = _latest(patient)
    if not rows and patient.created_at.date() < required_from():
        return []
    out = []
    for item in ITEMS:
        row = rows.get(item["code"])
        answered = row is not None and row.notice_version >= item["version"] and (row.granted or not item["required"])
        if not answered:
            out.append(item)
    return out


def choices_for(patient):
    """The optional uses with the patient's current answer, for the manage screen."""
    rows = _latest(patient)
    out = []
    for spec in PURPOSES:
        row = rows.get(spec["code"])
        out.append({**{k: spec[k] for k in ("code", "title", "summary", "if_off", "data", "purpose", "makes_possible", "who_sees", "basis")},
                    "granted": spec["default"] if row is None else row.granted,
                    "chosen": row is not None,                                   # False: still the default, never answered
                    "changed_at": row.created_at if row else None})
    return out


def record_choice(patient, purpose, granted, by_awpid="", ip=None, signed_name="", document_id=None):
    """Save one answer as a new row (repeating the current answer adds nothing). Returns the row, or None when nothing changed."""
    item = ITEM.get(purpose)
    if item is None:
        raise ValueError("Unknown purpose.")
    last = PatientConsent.objects.using("default").filter(patient=patient, purpose=purpose).order_by("-id").first()
    if last is not None and last.granted == bool(granted) and last.notice_version >= item["version"]:
        return None
    return PatientConsent.objects.using("default").create(
        patient=patient, purpose=purpose, granted=bool(granted), notice_version=item["version"], changed_by=by_awpid or patient.awpid, ip_address=ip,
        signed_name=signed_name, document_id=document_id)


def history_for(patient, limit=50):
    return [{"purpose": r.purpose, "title": ITEM.get(r.purpose, {}).get("title", r.purpose), "granted": r.granted, "at": r.created_at,
             "at_hospital": r.changed_by == "hospital-form", "by_guardian": bool(r.changed_by and r.changed_by != patient.awpid and r.changed_by != "hospital-form"),
             "notice_version": r.notice_version}
            for r in PatientConsent.objects.using("default").filter(patient=patient).exclude(purpose=NOTICE).order_by("-id")[:limit]]
