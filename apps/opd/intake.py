"""apps/opd/intake.py — what is known of how a patient came in, kept in JSON on the visit (Appointment.intake) and on the stay (Admission.details).

Both columns take only the keys below, each checked here: the database does not check JSON, so nothing else may write these columns. A section
sent replaces that section; a section sent as null or {} removes it; sections not sent are kept."""
from datetime import date, datetime, timedelta

from django.utils import timezone


class IntakeError(ValueError):
    """A value the user sent that cannot be kept; the message says what to fix."""


TRIAGE = {"R": "Red: immediate", "A": "Amber: urgent", "G": "Green: can wait"}
ARRIVAL_MODES = {"walk_in": "Walked in", "ambulance": "Ambulance", "police": "Brought by police", "referred": "Referred"}
REFERRAL_SOURCES = {"self": "Self", "doctor": "A doctor", "hospital": "Another hospital", "other": "Other"}
CARE_LEVELS = {"WD": "Ward", "HD": "High dependency", "IC": "ICU", "NI": "Neonatal ICU"}
ISOLATION = {"airborne": "Airborne", "droplet": "Droplet", "contact": "Contact", "protective": "Protective (reverse)"}
CONSENT_KINDS = {"GN": "Admission and treatment", "PR": "Procedure", "AN": "Anaesthesia", "BL": "Blood transfusion", "HR": "High-risk",
                 "EX": "Emergency exception", "RF": "Refused", "WD": "Withdrawn"}


def _text(value, field, limit=255, required=False):
    text = " ".join(str(value or "").split())[:limit]
    if required and not text:
        raise IntakeError(f"Give the {field}.")
    return text


def _phone(value, field):
    digits = "".join(ch for ch in str(value or "") if ch.isdigit())
    if digits and len(digits) != 10:
        raise IntakeError(f"Enter a 10-digit {field}, or leave it empty.")
    return digits


def _choice(value, choices, field):
    value = str(value or "").strip()
    if value and value not in choices:
        raise IntakeError(f"Choose the {field} from the list.")
    return value


def _date(value, field, *, past=False, future=False):
    if value in (None, ""):
        return None
    try:
        day = value if isinstance(value, date) else date.fromisoformat(str(value)[:10])
    except ValueError:
        raise IntakeError(f"Give the {field} as a date.")
    today = timezone.localdate()
    if past and day > today:
        raise IntakeError(f"The {field} cannot be in the future.")
    if future and day < today:
        raise IntakeError(f"The {field} cannot be in the past.")
    return day.isoformat()


def _when(value, field):
    if value in (None, ""):
        return None
    try:
        moment = value if isinstance(value, datetime) else datetime.fromisoformat(str(value))
    except ValueError:
        raise IntakeError(f"Give the {field} as a date and time.")
    if timezone.is_naive(moment):
        moment = timezone.make_aware(moment)
    if moment > timezone.now() + timedelta(minutes=5):
        raise IntakeError(f"The {field} cannot be in the future.")
    return moment.isoformat()


def _count(value, field, top=20):
    if value in (None, ""):
        return None
    try:
        n = int(value)
    except (TypeError, ValueError):
        raise IntakeError(f"Give the {field} as a whole number.")
    if not 0 <= n <= top:
        raise IntakeError(f"Give the {field} as a whole number from 0 to {top}.")
    return n


def _section(value, field):
    if value is None:
        return None
    if not isinstance(value, dict):
        raise IntakeError(f"Send the {field} as a set of fields.")
    return value


def _drop_empty(d):
    return {k: v for k, v in d.items() if v not in (None, "", [], {}, False)}


# ── sections shared by visits and stays ─────────────────────────────────────────

def clean_arrival(v):
    v = _section(v, "arrival")
    if not v:
        return {}
    return _drop_empty({"mode": _choice(v.get("mode"), ARRIVAL_MODES, "way the patient arrived"),
                        "brought_by_name": _text(v.get("brought_by_name"), "name", 100), "brought_by_phone": _phone(v.get("brought_by_phone"), "phone number"),
                        "brought_by_relation": _text(v.get("brought_by_relation"), "relation", 30)})


def clean_referral(v):
    v = _section(v, "referral")
    if not v:
        return {}
    documents = v.get("documents") or []
    if not isinstance(documents, list) or not all(isinstance(d, int) for d in documents):
        raise IntakeError("Attach the referral documents from the patient's documents.")
    return _drop_empty({"source": _choice(v.get("source"), REFERRAL_SOURCES, "referral source"), "doctor": _text(v.get("doctor"), "referring doctor", 100),
                        "facility": _text(v.get("facility"), "referring hospital", 150), "phone": _phone(v.get("phone"), "phone number"),
                        "diagnosis": _text(v.get("diagnosis"), "referring diagnosis", 500), "note": _text(v.get("note"), "note", 500),
                        "documents": documents[:20], "documents_missing": bool(v.get("documents_missing")),
                        # kept from the stay's own referral details (IPD)
                        "ambulance": _text(v.get("ambulance"), "ambulance", 100), "accepted_by": _text(v.get("accepted_by"), "accepted by", 100),
                        "accepted_at": _text(v.get("accepted_at"), "accepted at", 40)})


def clean_mlc(v, old=None):
    v = _section(v, "MLC details")
    if not v:
        return {}
    return _drop_empty({"is_mlc": True, "number": (old or {}).get("number") or "",   # the number is given by the hospital's counter, never typed
                        "police_station": _text(v.get("police_station"), "police station", 150), "informed_at": _when(v.get("informed_at"), "time the police were told"),
                        "informed_by": _text(v.get("informed_by"), "who told the police", 100), "officer_name": _text(v.get("officer_name"), "officer's name", 100),
                        "officer_badge": _text(v.get("officer_badge"), "officer's number", 50), "injuries": _text(v.get("injuries"), "injuries", 1000),
                        "brought_by": _text(v.get("brought_by"), "who brought the patient", 150)})


def clean_death(v):
    v = _section(v, "death details")
    if not v:
        return {}
    return _drop_empty({"declared_at": _when(v.get("declared_at"), "time of death declared") or _text(None, "time of death", required=True),
                        "declared_by": _text(v.get("declared_by"), "doctor who declared it", 100, required=True),
                        "cause": _text(v.get("cause"), "cause", 500), "handed_to_name": _text(v.get("handed_to_name"), "name of who received the body", 100),
                        "handed_to_relation": _text(v.get("handed_to_relation"), "relation", 30), "handed_at": _when(v.get("handed_at"), "time handed over"),
                        "certificate_number": _text(v.get("certificate_number"), "certificate number", 50)})


def triage_level(value):
    return _choice(value, TRIAGE, "triage level")


# ── the visit ────────────────────────────────────────────────────────────────────

def clean_payer(v, payers=()):
    v = _section(v, "payer")
    if not v:
        return {}
    payer = str(v.get("payer") or "").strip()
    if payer and payers and payer not in payers:
        raise IntakeError("Choose the payer from the hospital's list.")
    return _drop_empty({"payer": payer, "member_id": _text(v.get("member_id"), "member ID", 50), "policy_number": _text(v.get("policy_number"), "policy number", 50),
                        "valid_till": _date(v.get("valid_till"), "valid till date")})


VISIT_SECTIONS = ("triage", "arrival", "referral", "follows_visit", "payer", "mlc", "death")


def clean_intake(new, old=None, *, user=None, payers=()):
    """The visit's intake after this change. `follows_visit` is checked by the caller (it must be the same patient's earlier visit)."""
    if new in (None, ""):
        return dict(old or {})
    if not isinstance(new, dict):
        raise IntakeError("Send the intake details as a set of fields.")
    unknown = set(new) - set(VISIT_SECTIONS)
    if unknown:
        raise IntakeError(f"Unknown intake details: {', '.join(sorted(unknown))}.")
    out = dict(old or {})
    for key, value in new.items():
        if key == "triage":
            level = triage_level(value)
            if level and level != out.get("triage"):
                out.update(triage=level, triaged_at=timezone.now().isoformat(), triaged_by=_user_name(user))
            elif not level:
                for k in ("triage", "triaged_at", "triaged_by"):
                    out.pop(k, None)
            continue
        cleaned = {"arrival": clean_arrival, "referral": clean_referral, "mlc": lambda v: clean_mlc(v, out.get("mlc")), "death": clean_death,
                   "payer": lambda v: clean_payer(v, payers), "follows_visit": lambda v: str(v or "")}[key](value)
        if cleaned:
            out[key] = cleaned
        else:
            out.pop(key, None)
    return out


def _user_name(user):
    if user is None:
        return ""
    name = getattr(user, "get_full_name", None)
    return (name() if callable(name) else "") or getattr(user, "email", "") or str(getattr(user, "pk", ""))
