"""apps/ipd/details.py — what else is known of a stay, kept in Admission.details (JSON), checked here.

Sections staff edit: planned_date, care_level, isolation, maternity, mlc, custody, attendants, consent_exception, guardian_missing, triage, arrival,
death. Sections the system keeps (never sent by a screen): ask (who asked a doctor, AQ), bed_held_until (a reserved bed), births (newborns of a mother's
stay), triaged_at/by. A section sent replaces it; null or {} removes it; sections not sent are kept."""
from django.utils import timezone

from apps.opd.intake import (CARE_LEVELS, ISOLATION, IntakeError, _choice, _count, _date, _drop_empty, _phone, _section, _text, _user_name,
                             clean_arrival, clean_death, clean_mlc, triage_level)

EDITABLE = ("planned_date", "care_level", "isolation", "maternity", "mlc", "custody", "attendants", "consent_exception", "guardian_missing",
            "triage", "arrival", "death")
SYSTEM = ("ask", "bed_held_until", "births", "triaged_at", "triaged_by")


def clean_maternity(v):
    v = _section(v, "maternity details")
    if not v:
        return {}
    return _drop_empty({"lmp": _date(v.get("lmp"), "last menstrual period", past=True), "edd": _date(v.get("edd"), "expected delivery date"),
                        "gravida": _count(v.get("gravida"), "gravida"), "para": _count(v.get("para"), "para"), "living": _count(v.get("living"), "living children"),
                        "abortions": _count(v.get("abortions"), "abortions"), "blood_group": _text(v.get("blood_group"), "blood group", 3),
                        "high_risk": bool(v.get("high_risk")), "notes": _text(v.get("notes"), "notes", 500)})


def clean_custody(v):
    v = _section(v, "custody details")
    if not v or not v.get("in_custody"):
        return {}
    return _drop_empty({"in_custody": True, "police_station": _text(v.get("police_station"), "police station", 150, required=True),
                        "officer_name": _text(v.get("officer_name"), "escorting officer", 100), "officer_phone": _phone(v.get("officer_phone"), "officer's phone"),
                        "case_number": _text(v.get("case_number"), "case number", 50), "notes": _text(v.get("notes"), "notes", 500)})


def clean_attendants(v):
    if v in (None, ""):
        return []
    if not isinstance(v, list) or len(v) > 10:
        raise IntakeError("Send up to 10 attendants.")
    out = []
    for a in v:
        if not isinstance(a, dict):
            raise IntakeError("Send each attendant as a set of fields.")
        row = _drop_empty({"name": _text(a.get("name"), "attendant's name", 100, required=True), "phone": _phone(a.get("phone"), "attendant's phone"),
                           "relation": _text(a.get("relation"), "relation", 30), "pass_number": _text(a.get("pass_number"), "pass number", 30)})
        out.append(row)
    return out


def clean_consent_exception(v, user=None):
    v = _section(v, "emergency consent exception")
    if not v:
        return {}
    return {"reason": _text(v.get("reason"), "reason consent could not be taken", 500, required=True),
            "decided_by": _text(v.get("decided_by"), "doctor who decided", 100) or _user_name(user), "at": timezone.now().isoformat()}


def clean_details(new, old=None, *, user=None):
    """The stay's details after this change (only the sections staff edit)."""
    if new in (None, ""):
        return dict(old or {})
    if not isinstance(new, dict):
        raise IntakeError("Send the stay details as a set of fields.")
    unknown = set(new) - set(EDITABLE)
    if unknown:
        raise IntakeError(f"These cannot be changed here: {', '.join(sorted(unknown))}.")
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
        if key == "consent_exception" and out.get("consent_exception") and value:
            continue                                     # a recorded exception is a record: it is not rewritten
        cleaned = {
            "planned_date": lambda x: _date(x, "planned admission date", future=not (old or {}).get("planned_date")),
            "care_level": lambda x: _choice(x, CARE_LEVELS, "care level"),
            "isolation": lambda x: _choice(x, ISOLATION, "isolation"),
            "maternity": clean_maternity, "mlc": lambda x: clean_mlc(x, out.get("mlc")), "custody": clean_custody, "attendants": clean_attendants,
            "consent_exception": lambda x: clean_consent_exception(x, user), "guardian_missing": bool, "arrival": clean_arrival, "death": clean_death,
        }[key](value)
        if cleaned:
            out[key] = cleaned
        else:
            out.pop(key, None)
    return out
