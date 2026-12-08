"""apps/hospital_setup/consent_services.py — everything about consent that the desk, the patient's phone and the admin screen share.

A hospital has one consent form at a time (ConsentForm, versioned). A patient answers it once at registration; the answered form is a ConsentRecord
with a signed PDF in the bucket. There are three ways to answer, chosen by the hospital:

    phone     front desk shows a QR code (or sends a link); the patient opens it on their own phone and confirms with a one-time code
    tablet    the same page on a tablet at the desk; the patient confirms by drawing their signature
    assisted  front desk staff enter the answers the patient gives aloud; the patient confirms with a one-time code

The link is a signed token (no table): it names the hospital, the patient and a one-time id, and it stops working after the hospital's set number of
minutes. The one-time id is stored on the record, so a link makes one record at most."""
import logging
import re
import secrets
from datetime import timedelta

from django.conf import settings
from django.core import signing
from django.core.files.base import ContentFile
from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.hospital_setup.consent_defaults import APP_SYNC, CHANNELS, FIXED_CODES, GROUNDS, LABELS, ConsentProblem, default_config, fixed_questions, with_defaults
from apps.hospital_setup.models import Branch, ConsentForm, ConsentRecord

logger = logging.getLogger(__name__)

_SALT = "consent-session"
_CODE_RE = re.compile(r"^[a-z0-9_]{2,40}$")
_MAX_QUESTIONS = 14          # the hospital's own questions, after the fixed ones
_MAX_SIGNATURE_CHARS = 400_000          # a finger-drawn signature as a PNG is far smaller than this
_CHANNEL_LABEL = {"phone": "the patient's own phone", "tablet": "a tablet at the front desk", "assisted": "front desk staff"}


# ── the form ────────────────────────────────────────────────────────────────────────────────────
def _text(value, label, problems, *, maximum, required=True):
    value = value.strip() if isinstance(value, str) else ""
    if required and not value:
        problems.append(f"{label} cannot be empty.")
    elif len(value) > maximum:
        problems.append(f"{label} is too long (at most {maximum} characters).")
    return value


def clean_config(raw):
    """The form as the hospital sent it, checked and tidied. Raises ConsentProblem listing everything that must be fixed.

    What the law asks of a notice is not optional here: every question must say the data it covers, its purpose and what it makes possible, and the
    form must say how to withdraw and whom to complain to."""
    problems = []
    if not isinstance(raw, dict):
        raise ConsentProblem("Send the form as an object.")
    base = default_config()
    out = {
        "title": _text(raw.get("title"), "The title", problems, maximum=150),
        "notice": _text(raw.get("notice"), "The notice", problems, maximum=4000),
        "rights": _text(raw.get("rights"), "The rights text (how to withdraw and complain)", problems, maximum=4000),
    }
    grievance = raw.get("grievance") if isinstance(raw.get("grievance"), dict) else {}
    out["grievance"] = {key: _text(grievance.get(key), f"The grievance officer's {key}", problems, maximum=150, required=False) for key in ("name", "email", "phone")}
    if not (out["grievance"]["email"] or out["grievance"]["phone"]):
        problems.append("Give a grievance officer's email or phone, so patients know whom to complain to.")

    raw_labels = raw.get("labels") if isinstance(raw.get("labels"), dict) else {}
    out["labels"] = {}
    for key, (what, default, maximum) in LABELS.items():
        out["labels"][key] = _text(raw_labels.get(key, default), f"The wording for '{what}'", problems, maximum=maximum)

    try:
        age = int(raw.get("age_of_majority", base["age_of_majority"]))
    except (TypeError, ValueError):
        age = 0
    if not 1 <= age <= 25:
        problems.append("The age of majority must be a number from 1 to 25.")
    out["age_of_majority"] = age
    try:
        minutes = int(raw.get("session_minutes", base["session_minutes"]))
    except (TypeError, ValueError):
        minutes = 0
    if not 5 <= minutes <= 60:
        problems.append("A consent link must stay open for 5 to 60 minutes.")
    out["session_minutes"] = minutes

    channels = raw.get("channels") if isinstance(raw.get("channels"), dict) else {}
    out["channels"] = {name: bool(channels.get(name)) for name in CHANNELS}
    if not any(out["channels"].values()):
        problems.append("Allow at least one way of taking consent.")
    out["signature_required"] = bool(raw.get("signature_required"))
    out["require_before_continue"] = bool(raw.get("require_before_continue"))

    # The fixed questions are the platform's: whatever the screen sent for them is ignored and they are put back as they are. Only the hospital's own are read.
    questions, seen = [], set(FIXED_CODES)
    sent = raw.get("questions") if isinstance(raw.get("questions"), list) else []
    own = [q for q in sent if not (isinstance(q, dict) and q.get("locked") is True and q.get("code") in FIXED_CODES)]
    if len(own) > _MAX_QUESTIONS:
        problems.append(f"A form can have at most {_MAX_QUESTIONS} questions of your own.")
    for number, q in enumerate(own[:_MAX_QUESTIONS], start=len(FIXED_CODES) + 1):
        q = q if isinstance(q, dict) else {}
        label = f"Question {number}"
        code = (q.get("code") or "").strip().lower() if isinstance(q.get("code"), str) else ""
        if not _CODE_RE.match(code):
            problems.append(f"{label}: the short name must be 2 to 40 letters, digits or _.")
        elif code in seen:
            problems.append(f"{label}: the short name '{code}' is already used" + (" by a fixed question." if code in FIXED_CODES else " twice."))
        seen.add(code)
        ground = q.get("ground") if q.get("ground") in GROUNDS else "consent"
        item = {
            "code": code, "ground": ground,
            "text": _text(q.get("text"), f"{label}: the question", problems, maximum=500),
            "data": _text(q.get("data"), f"{label}: the personal data it covers", problems, maximum=600),
            "purpose": _text(q.get("purpose"), f"{label}: its purpose", problems, maximum=600),
            "service": _text(q.get("service"), f"{label}: what it makes possible", problems, maximum=600),
            "enabled": bool(q.get("enabled", True)),
            "required": bool(q.get("required")),
            "locked": False,
        }
        if item["required"] and ground != "consent":
            problems.append(f"{label}: a question that is only shown for information cannot be required.")
        questions.append(item)
    out["questions"] = fixed_questions() + questions
    if problems:
        raise ConsentProblem(problems)
    return out


def active_form(db):
    """The hospital's current consent form. A hospital that has never opened the settings gets the default form, saved as its version 1."""
    form = ConsentForm.objects.using(db).order_by("-version").first()
    if form is None:
        form = ConsentForm(version=1, config=default_config())
        try:
            with transaction.atomic(using=db):
                form.save(using=db)
        except IntegrityError:           # another request made version 1 at the same moment
            form = ConsentForm.objects.using(db).order_by("-version").first()
    form.config = with_defaults(form.config)      # in memory only: a form saved before a setting existed still has a value for it
    return form


def save_form(db, raw, user=None):
    """Keep the hospital's edited form as a new version (nothing changes when it is the same as the current one). Returns the form in force."""
    config = clean_config(raw)
    current = active_form(db)
    if current.config == config:
        return current
    for _ in range(3):
        try:
            with transaction.atomic(using=db):
                return ConsentForm.objects.using(db).create(version=current.version + 1, config=config, created_by_id=getattr(user, "pk", None))
        except IntegrityError:
            current = active_form(db)
    raise ConsentProblem("The form was changed by someone else at the same time. Please reload and save again.")


def versions(db):
    return [{"version": f.version, "created_at": f.created_at} for f in ConsentForm.objects.using(db).order_by("-version")[:20]]


def shown_questions(config):
    return [q for q in config["questions"] if q["enabled"]]


def public_form(config, hospital_name):
    """The form as a patient sees it: wording filled in, switched-off questions left out."""
    return {
        "title": config["title"], "notice_paragraphs": _paragraphs(config["notice"], hospital_name), "rights_paragraphs": _paragraphs(config["rights"], hospital_name),
        "grievance": config["grievance"], "age_of_majority": config["age_of_majority"], "labels": config["labels"],
        "questions": [{**{k: q[k] for k in ("code", "text", "data", "purpose", "service", "ground", "required")}, "locked": bool(q.get("locked"))} for q in shown_questions(config)],
    }


def _paragraphs(text, hospital_name):
    text = (text or "").replace("{hospital_name}", hospital_name or "The hospital")
    return [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]


def fill(text, **values):
    """The wording with its {placeholders} replaced; a placeholder the wording does not use is ignored and an unknown {word} is left as it is."""
    for key, value in values.items():
        text = text.replace("{" + key + "}", str(value))
    return text


def confirmation_text(config, channel, *, mobile="", staff=""):
    """The sentence printed on the signed form that says how the answers were confirmed."""
    key = {"phone": "confirm_phone", "tablet": "confirm_tablet", "assisted": "confirm_assisted"}[channel]
    return fill(config["labels"][key], mobile=mobile, staff=staff or "staff")


# ── the patient ─────────────────────────────────────────────────────────────────────────────────
def _age(dob):
    if not hasattr(dob, "year"):
        return None
    today = timezone.localdate()
    return today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))


def person_of(patient):
    """What consent needs to know about the patient: name, age, whether a guardian must answer, and the mobile a code goes to."""
    d = patient.get_patient_details()
    age = _age(d.get("date_of_birth"))
    return {"name": d.get("full_name") or "", "age": age, "mobile": d.get("mobile") or "", "guardian_mobile": d.get("guardian_mobile") or "",
            "email": d.get("email") or "", "guardian_email": d.get("guardian_email") or "",
            "guardian_name": d.get("guardian_name") or "", "guardian_relation": d.get("guardian_relation") or "", "is_dependent": bool(d.get("is_dependent"))}


def needs_guardian(person, config):
    if person["age"] is None:
        return person["is_dependent"]           # no birth date: a registered dependent still needs their guardian
    return person["age"] < config["age_of_majority"]


def mobile_target(person, config):
    """The mobile number a message goes to: the guardian's for a child, else the patient's own. "" when there is none."""
    if needs_guardian(person, config):
        return person["guardian_mobile"] or person["mobile"]
    return person["mobile"]


def email_target(person, config):
    """The email address a message goes to: the guardian's for a child, else the patient's own. "" when there is none."""
    if needs_guardian(person, config):
        return person.get("guardian_email") or person.get("email") or ""
    return person.get("email") or ""


def code_target(person, config):
    """Where a one-time code and the link go: the email address first (text messages are not switched on yet), else the mobile number. "" when there is neither."""
    return email_target(person, config) or mobile_target(person, config)


# ── the link ────────────────────────────────────────────────────────────────────────────────────
def create_session(db, hospital_id, patient, channel, user=None):
    """A consent link for this patient. Returns {token, url, session, expires_at, channel}."""
    config = active_form(db).config
    if channel not in CHANNELS or channel == "assisted" or not config["channels"].get(channel):
        raise ConsentProblem("That way of taking consent is not switched on for this hospital.")
    nonce = secrets.token_hex(10)
    token = signing.dumps({"h": hospital_id, "p": patient.pk, "n": nonce, "c": channel}, salt=_SALT, compress=True)
    minutes = config["session_minutes"]
    return {
        "token": token, "session": nonce, "channel": channel, "minutes": minutes,
        "url": f"{settings.FRONTEND_URL.rstrip('/')}/consent/{token}",
        "expires_at": timezone.now() + timedelta(minutes=minutes),
    }


def open_session(token):
    """(hospital, db, patient, nonce, channel) for a link, or ConsentProblem saying why it cannot be used."""
    from apps.hospital_master.models import Hospital
    from apps.hospital_master.services import ensure_hospital_db
    from apps.hospital_patients.models import HospitalPatient

    try:
        raw = signing.loads(token, salt=_SALT)        # the expiry is checked below, against the hospital's own setting
        hospital = Hospital.objects.using("default").get(pk=raw["h"], is_active=True)
    except (signing.BadSignature, KeyError, Hospital.DoesNotExist):
        raise ConsentProblem("This link is not valid. Please ask the front desk for a new one.", code="invalid")
    db = hospital.db_name
    ensure_hospital_db(db)
    try:
        signing.loads(token, salt=_SALT, max_age=active_form(db).config["session_minutes"] * 60)
    except signing.SignatureExpired:
        raise ConsentProblem("This link has expired. Please ask the front desk for a new one.", code="expired")
    patient = HospitalPatient.objects.using(db).filter(pk=raw["p"]).first()
    if patient is None:
        raise ConsentProblem("This link is not valid. Please ask the front desk for a new one.", code="invalid")
    if ConsentRecord.objects.using(db).filter(session=raw["n"]).exists():
        raise ConsentProblem("This form has already been completed.", code="done")
    return hospital, db, patient, raw["n"], raw["c"]


def send_link(person, config, url, hospital_name):
    """Send the link to the patient (or the guardian): by email when there is an address, else by text message. True when it was handed over."""
    from core.messaging import send_email, send_sms
    text = fill(config["labels"]["sms_link"], hospital_name=hospital_name, link=url)
    address = email_target(person, config)
    if address:
        return send_email(address, f"Your consent form at {hospital_name}", text)
    number = mobile_target(person, config)
    if not number:
        raise ConsentProblem("This patient has no email address or mobile number to send the link to.")
    return send_sms(number, text)


# ── the one-time code ───────────────────────────────────────────────────────────────────────────
def send_code(person, config, hospital_name):
    """Send a one-time code to the patient's (or guardian's) email, or to their mobile when there is no email. Returns where it went, with the middle hidden."""
    from core.auth import otp
    from core.messaging import send_otp_email, send_otp_sms
    target = code_target(person, config)
    if not target:
        raise ConsentProblem("There is no email address or mobile number to send a code to. Add one to the patient's details, or use a tablet.")
    try:
        code, _channel = otp.create_otp(otp.Purpose.CONSENT, target)
    except otp.OTPError as exc:
        raise ConsentProblem(exc.message, code="wait")
    except Exception:
        logger.exception("consent: the one-time code could not be stored")
        raise ConsentProblem("The code service is not running, so a code cannot be sent. Please tell your administrator (the Redis service needs to be started).")
    label = f"your consent form at {hospital_name}"
    if "@" in target:
        if not send_otp_email(target, code, label):
            raise ConsentProblem("The code could not be emailed just now. Please try again in a minute.")
    else:
        send_otp_sms(target, code, label)
    return otp.mask_identifier(target)


def check_code(person, config, code):
    from core.auth import otp
    target = code_target(person, config)
    try:
        otp.verify_otp(otp.Purpose.CONSENT, target, code)
    except otp.OTPError as exc:
        raise ConsentProblem(exc.message, code="bad_code")
    except Exception:
        logger.exception("consent: the one-time code could not be checked")
        raise ConsentProblem("The code service is not running, so the code cannot be checked. Please tell your administrator (the Redis service needs to be started).")
    return otp.mask_identifier(target)


# ── answering ───────────────────────────────────────────────────────────────────────────────────
def _snapshot(config, answers):
    """The questions with the wording the patient saw and their answer. Every question that asks for consent must be answered yes or no."""
    if not isinstance(answers, dict):
        raise ConsentProblem("Please answer the questions.")
    rows, missing = [], []
    for q in shown_questions(config):
        row = {k: q[k] for k in ("code", "ground", "required", "data", "purpose", "service")}
        row["question"] = q["text"]
        if q["ground"] == "consent":
            value = answers.get(q["code"])
            if not isinstance(value, bool):
                missing.append(q["text"])
                continue
            row["answer"] = value
        else:
            row["answer"] = None
        rows.append(row)
    if missing:
        raise ConsentProblem("Please answer every question (Yes or No).", code="unanswered")
    declined = [r["question"] for r in rows if r["required"] and r["answer"] is False]
    if declined:
        raise ConsentProblem("We cannot register you for treatment without your agreement to: " + " ".join(declined)
                             + " You can change your answer, or speak to the front desk.", code="required_declined")
    return rows


def record_answers(db, hospital, patient, nonce, channel, answers, *, signature="", given_by_name="", given_by_relation="", user=None, form_version=None,
                   confirm=None):
    """Check the answers and keep them: a ConsentRecord and its signed PDF. Returns the record.

    `confirm` is called once everything else has checked out and returns the sentence that says how the answers were confirmed (it is where the
    one-time code is used up, so a patient who left a question blank does not lose their code)."""
    form = active_form(db)
    if form_version is not None and int(form_version) != form.version:
        raise ConsentProblem("The form was updated while you were reading it. Please reload it and answer again.", code="form_changed")
    config = form.config
    person = person_of(patient)
    rows = _snapshot(config, answers)

    given_by_name, given_by_relation = (given_by_name or "").strip()[:100], (given_by_relation or "").strip()[:30]
    if needs_guardian(person, config) and not (given_by_name and given_by_relation):
        raise ConsentProblem("This patient is under %d, so a parent or guardian must give their name and say how they are related." % config["age_of_majority"], code="guardian")
    if not needs_guardian(person, config):
        given_by_name = given_by_relation = ""

    signature_uri = ""
    if channel == "tablet":
        if config["signature_required"]:
            signature_uri = _clean_signature(signature)
    elif signature:
        signature_uri = _clean_signature(signature)

    confirmation = confirm() if callable(confirm) else (confirm or "")
    record = ConsentRecord(patient=patient, form=form, answers=rows, given_by_name=given_by_name, given_by_relation=given_by_relation, channel=channel,
                           session=nonce, recorded_by_id=getattr(user, "pk", None))
    record._state.db = db
    pdf = render_form_pdf(db, hospital, patient, form, rows, record_context={
        "given_by_name": given_by_name, "given_by_relation": given_by_relation, "signature_image": signature_uri, "confirmation": confirmation or confirmation_text(config, channel), "when": timezone.localtime()})
    record.file.save(f"consent-v{form.version}-{timezone.localtime():%Y%m%d-%H%M%S}.pdf", ContentFile(pdf), save=False)
    try:
        record.save(using=db)
    except IntegrityError:
        raise ConsentProblem("This form has already been completed.", code="done")
    share_with_patient(db, hospital, patient, record, pdf)
    _sync_patient_app(patient, rows)
    return record


def _sync_patient_app(patient, rows):
    """The three choices the patient also has in the Atomwalk app (reminders, report reading, emergency QR) are set to what they just answered here, so the
    two never disagree. A patient with no app account has nothing to set. Never raises: the consent is already kept."""
    awpid = getattr(patient, "awpid", "")
    if not awpid:
        return
    try:
        from apps.patients import consent as app_consent
        from apps.patients.models import Patient
        registry = Patient.objects.using("default").filter(awpid=awpid).first()
        if registry is None:
            return
        for row in rows:
            purpose = APP_SYNC.get(row["code"])
            if purpose and isinstance(row.get("answer"), bool):
                app_consent.record_choice(registry, purpose, row["answer"], by_awpid="hospital-form")
    except Exception:
        logger.exception("consent: could not update the app's choices for %s", awpid)


def share_with_patient(db, hospital, patient, record, pdf=None):
    """Give the patient their own copy of a signed consent form: the PDF in their folder (patients/<awpid>/consents/) and a "Consent" document in
    their records, one per record, so a changed or withdrawn answer is a new dated document and the history stays whole. Safe to call again for the
    same record (returns the existing document). Never raises: the record is already kept, and a failure here is logged and can be repaired by
    `python manage.py backfill_consent_documents`. Returns the document, or None."""
    from apps.documents.lib_documents import create_issued_document, source_uuid
    from apps.documents.models import MedicalDocument
    from core import storage as blob_storage

    awpid = getattr(patient, "awpid", "")
    if not awpid:
        return None
    try:
        source_id = source_uuid(f"{db}:consent:{record.pk}")
        existing = MedicalDocument.objects.using("default").filter(source_type=MedicalDocument.Source.CONSENT, source_id=source_id).first()
        if existing is not None:
            return existing
        if pdf is None:
            pdf = blob_storage.get_bytes(record.file.name)
        key = blob_storage.upload_bytes(pdf, prefix=f"patients/{awpid}/consents", mime_type="application/pdf", category="consent")
        given = timezone.localtime(record.created_at)
        form_version = record.form.version if record.form_id else ""
        return create_issued_document(
            awpid=awpid, file_path=key, name=f"Consent v{form_version} — {hospital.name}.pdf", doc_type="consent", source_hospital_id=hospital.pk,
            source_type=MedicalDocument.Source.CONSENT, source_id=f"{db}:consent:{record.pk}", document_date=given.date(), read_facts=False)
    except Exception:
        logger.exception("consent %s: could not add the patient's copy", getattr(record, "pk", None))
        return None


def _clean_signature(signature):
    from core.validation import FileValidationError, validate_data_uri
    if not signature:
        raise ConsentProblem("Please sign in the box.", code="signature")
    if len(signature) > _MAX_SIGNATURE_CHARS:
        raise ConsentProblem("That signature is too large. Please sign again.", code="signature")
    try:
        validate_data_uri(signature, allowed_types=("image/png",))
    except FileValidationError:
        raise ConsentProblem("That signature could not be read. Please sign again.", code="signature")
    return signature


def render_form_pdf(db, hospital, patient, form, rows, record_context):
    """The signed consent form as PDF bytes, from the hospital's template for the "consent_form" document type."""
    from apps.hospital_setup.document_templates import hospital_block, patient_block, render_document
    config = form.config
    branch = Branch.objects.using(db).order_by("pk").first()
    labels = config["labels"]
    items = []
    for r in rows:
        info = r["ground"] == "legitimate_use"
        items.append({
            "text": r["question"], "data": r["data"], "purpose": r["purpose"], "service": r["service"],
            "answer_label": labels["info_answer"] if info else (labels["yes"] if r["answer"] else labels["no"]), "answer_class": "info" if info else ("yes" if r["answer"] else "no"),
            "kind_label": labels["tag_info"] if info else (labels["tag_required"] if r["required"] else labels["tag_optional"]),
        })
    g = config["grievance"]
    context = {
        **hospital_block(hospital.name, branch), "patient": patient_block(patient),
        "labels": labels, "form_title": config["title"], "form_version": form.version, "date": f"{record_context['when']:%d %b %Y, %I:%M %p}",
        "notice_paragraphs": _paragraphs(config["notice"], hospital.name), "rights_paragraphs": _paragraphs(config["rights"], hospital.name), "items": items,
        "given_by_name": record_context["given_by_name"], "given_by_relation": record_context["given_by_relation"],
        "grievance_name": g["name"], "grievance_email": g["email"], "grievance_phone": g["phone"],
        "confirmation": record_context["confirmation"], "signature_image": record_context["signature_image"],
    }
    return render_document(db, "consent_form", context)


def preview_pdf(db, hospital, config):
    """A sample of the form (every question answered Yes, the first optional one No) so an admin can see how it prints before saving."""
    from apps.hospital_setup.document_templates import sample_context, render_document
    cleaned = clean_config(config)
    sample = sample_context("consent_form")
    sample["form_title"], sample["hospital_name"] = cleaned["title"], hospital.name
    sample["notice_paragraphs"], sample["rights_paragraphs"] = _paragraphs(cleaned["notice"], hospital.name), _paragraphs(cleaned["rights"], hospital.name)
    g = cleaned["grievance"]
    sample["grievance_name"], sample["grievance_email"], sample["grievance_phone"] = g["name"], g["email"], g["phone"]
    labels = cleaned["labels"]
    sample["labels"] = labels
    sample["confirmation"] = confirmation_text(cleaned, "phone", mobile="98******10")
    sample["items"] = []
    flipped = False
    for q in shown_questions(cleaned):
        info = q["ground"] == "legitimate_use"
        no = not info and not q["required"] and not flipped
        flipped = flipped or no
        sample["items"].append({"text": q["text"], "data": q["data"], "purpose": q["purpose"], "service": q["service"],
                                "answer_label": labels["info_answer"] if info else (labels["no"] if no else labels["yes"]), "answer_class": "info" if info else ("no" if no else "yes"),
                                "kind_label": labels["tag_info"] if info else (labels["tag_required"] if q["required"] else labels["tag_optional"])})
    return render_document(db, "consent_form", sample)


# ── what is on file ─────────────────────────────────────────────────────────────────────────────
def status(db, patient):
    """Where this patient stands: the newest consent record, what they answered, and whether it needs doing again."""
    form = active_form(db)
    record = ConsentRecord.objects.using(db).filter(patient=patient).select_related("form").order_by("-id").first()
    required = [q["code"] for q in shown_questions(form.config) if q["required"]]
    out = {"on_file": record is not None, "form_version": form.version, "required": required, "record": None, "answers": {}, "outdated": False, "complete": False}
    if record is not None:
        answers = {r["code"]: r["answer"] for r in record.answers if r["answer"] is not None}
        out.update(
            record={"id": record.pk, "form_version": record.form.version, "channel": record.channel, "channel_label": record.get_channel_display(),
                    "given_by_name": record.given_by_name, "given_by_relation": record.given_by_relation, "created_at": record.created_at},
            answers=answers, outdated=record.form.version != form.version,
            complete=all(answers.get(code) is True for code in required))
    return out


def allowed(db, awpid, code):
    """True when the patient's newest consent record says yes to this question. False when there is no record or the answer is no."""
    record = ConsentRecord.objects.using(db).filter(patient__awpid=awpid).order_by("-id").first()
    if record is None:
        return False
    return any(r["code"] == code and r["answer"] is True for r in record.answers)
