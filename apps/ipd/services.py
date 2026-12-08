"""apps/ipd/services.py — the rules of an inpatient stay. Views call these inside a transaction; each raises IPDError with a message for the person at the
screen when a rule is broken.

A stay goes RQ (the doctor asks) → AD (the front desk admits: number, bill, deposit) → AC (in a bed) → DI (discharge started, summary drafted) → DC
(discharged: bed released for cleaning, bill brought up to date, signed summary published to the patient's record). RQ or AD can be cancelled (CN).
A bed is free when it is active, available (not cleaning or blocked) and no open stay points at it."""
import logging
from datetime import date, datetime, timedelta

from django.db import transaction
from django.db.models import F, Value
from django.db.models.functions import Greatest
from django.utils import timezone

from apps.hospital_patients.hospital_log import record_event
from apps.hospital_patients.models import HospitalEvent, Vitals
from apps.hospital_setup.models import Bed, OptionList, StaffUser
from apps.ipd import charges
from apps.billing.models import BillingService
from apps.ipd.models import (Admission, AdmissionMovement, DischargeSummary, IPDNote, MedicationDose, MedicationOrder, MedicineIssue,
                             Procedure)

logger = logging.getLogger(__name__)

OPEN = (Admission.STATUS_ASKED, Admission.STATUS_REQUESTED, Admission.STATUS_ADMITTED, Admission.STATUS_DISCHARGING)
NOT_IN_YET = (Admission.STATUS_ASKED, Admission.STATUS_REQUESTED)
NEEDS_SIGNED_SUMMARY = (Admission.DISCHARGE_NORMAL, Admission.DISCHARGE_TRANSFER)
LATE_ENTRY_LIMIT = timedelta(hours=48)      # how far back a note or a set of readings may be dated
CLOCK_SLACK = timedelta(minutes=5)          # a device clock a little ahead of the server's


def _entry_time(admission, value, what):
    """When a note or a reading says it was made: now when not given; otherwise not in the future, not before the stay began, and at most
    LATE_ENTRY_LIMIT ago."""
    now = timezone.now()
    if not value:
        return now
    if isinstance(value, str):
        from django.utils.dateparse import parse_datetime
        value = parse_datetime(value)
        if value is None:
            raise IPDError(f"The {what} time is not a valid date and time.")
    if timezone.is_naive(value):
        value = timezone.make_aware(value)
    if value > now + CLOCK_SLACK:
        raise IPDError(f"The {what} time is in the future.")
    began = admission.admitted_at or admission.created_at
    if began and value < began:
        raise IPDError(f"The {what} time is before the patient was admitted.")
    if value < now - LATE_ENTRY_LIMIT:
        raise IPDError(f"The {what} time is more than {int(LATE_ENTRY_LIMIT.total_seconds() // 3600)} hours ago.")
    return value


def _stay_open(db, admission_id, what):
    """Ward work (charting a dose, giving an 'as needed' dose) only on a stay that is in: admitted or being discharged."""
    status = Admission.objects.using(db).filter(pk=admission_id).values_list("status", flat=True).first()
    if status not in (Admission.STATUS_ADMITTED, Admission.STATUS_DISCHARGING):
        raise IPDError(f"{what} only on a stay that is in.")


class IPDError(ValueError):
    """An IPD rule was broken; the message is for the person at the screen."""


# What a summary section may be written from (each template section lists some of these as its `sources`).
SUMMARY_SOURCES = [
    ("stay", "The stay (dates, department, reason)"), ("admission_note", "Admission note"), ("doctor_notes", "Doctor's notes"),
    ("nursing_notes", "Nursing notes and handovers"), ("procedures", "Procedures"), ("investigations", "Lab tests"), ("vitals", "Daily readings"),
    ("medications", "Medicines given"),
]

ALL_SOURCES = [k for k, _ in SUMMARY_SOURCES]


def _section(key, title, prompt, sources, required=False):
    return {"key": key, "title": title, "prompt": prompt, "sources": sources, "required": required}


# The templates every hospital starts with; the hospital admin edits them (ipd_settings discharge_templates) on the IPD setup page.
DEFAULT_DISCHARGE_TEMPLATES = [
    {"key": "general", "name": "General (medical)", "sections": [
        _section("presenting_complaints", "Presenting complaints", "The complaints the patient came with and their duration, in one or two lines.",
                 ["stay", "admission_note"], True),
        _section("history", "Relevant history", "Past illnesses, medicines taken before admission and allergies that matter for this stay.", ["admission_note"]),
        _section("examination", "Examination on admission", "The findings of the general and systemic examination on admission.", ["admission_note", "vitals"]),
        _section("course_in_hospital", "Course in hospital",
                 "How the stay went day by day in short: the treatment given, the response, any change of plan or complication.",
                 ["stay", "doctor_notes", "nursing_notes", "procedures", "investigations", "vitals", "medications"], True),
        _section("investigations", "Key investigations", "The tests done and any abnormal results that mattered.", ["investigations"]),
        _section("condition_at_discharge", "Condition at discharge", "The patient's condition and last readings at discharge, in one or two lines.",
                 ["vitals", "nursing_notes", "doctor_notes"], True),
        _section("advice", "Advice on discharge", "Diet, activity and care at home, written for the patient.", ["doctor_notes", "medications"], True),
        _section("warning_signs", "When to come back", "The signs that should bring the patient back to the hospital at once.", ["doctor_notes", "procedures"]),
    ]},
    {"key": "surgical", "name": "Surgical", "sections": [
        _section("presenting_complaints", "Presenting complaints", "The complaints the patient came with and their duration, in one or two lines.",
                 ["stay", "admission_note"], True),
        _section("examination", "Examination on admission", "The findings of the general and local examination on admission.", ["admission_note", "vitals"]),
        _section("operation", "Operation details", "Each operation: its name and date, the anaesthesia, the findings and any implant.", ["procedures"], True),
        _section("post_op_course", "Post-operative course", "How recovery went after surgery: pain, wound, drains, feeding, mobilisation, complications.",
                 ["doctor_notes", "nursing_notes", "vitals", "medications"], True),
        _section("investigations", "Key investigations", "The tests done and any abnormal results that mattered.", ["investigations"]),
        _section("condition_at_discharge", "Condition at discharge", "The patient's condition, the wound and last readings at discharge.",
                 ["vitals", "nursing_notes", "doctor_notes"], True),
        _section("wound_care", "Wound care and advice", "Dressing, suture or staple removal, bathing, activity and diet at home, written for the patient.",
                 ["procedures", "doctor_notes"], True),
        _section("warning_signs", "When to come back", "Fever, bleeding, wound discharge, pain or other signs that should bring the patient back at once.",
                 ["procedures", "doctor_notes"]),
    ]},
]


def ipd_settings(hospital_id):
    """The hospital's IPD rules: its own values over the defaults (and the default discharge templates until the hospital saves its own)."""
    from apps.hospital_master.models import HospitalParameters, default_ipd_settings

    merged = default_ipd_settings()
    merged["discharge_templates"] = [dict(t, sections=[dict(x) for x in t["sections"]]) for t in DEFAULT_DISCHARGE_TEMPLATES]
    params = HospitalParameters.objects.using("default").filter(hospital_id=hospital_id).first() if hospital_id else None
    merged.update((params.ipd_settings or {}) if params else {})
    return merged


def clean_templates(templates):
    """The discharge templates as the admin sent them, checked: each needs a name and at least one section with a title; keys are made from the
    titles when missing and kept unique."""
    import re

    if not isinstance(templates, list) or not templates:
        raise IPDError("Keep at least one discharge template.")
    out, keys = [], set()
    for t in templates:
        name = str((t or {}).get("name") or "").strip()[:80]
        if not name:
            raise IPDError("Every template needs a name.")
        key = re.sub(r"[^a-z0-9]+", "_", str(t.get("key") or name).lower()).strip("_")[:40] or "template"
        while key in keys:
            key += "_2"
        keys.add(key)
        sections, section_keys = [], set()
        for x in t.get("sections") or []:
            title = str((x or {}).get("title") or "").strip()[:80]
            if not title:
                continue
            skey = re.sub(r"[^a-z0-9]+", "_", str(x.get("key") or title).lower()).strip("_")[:40] or "section"
            while skey in section_keys:
                skey += "_2"
            section_keys.add(skey)
            sections.append({"key": skey, "title": title, "prompt": str(x.get("prompt") or "").strip()[:1000],
                             "sources": [src for src in (x.get("sources") or []) if src in ALL_SOURCES], "required": bool(x.get("required"))})
        if not sections:
            raise IPDError(f"The template {name} has no sections.")
        out.append({"key": key, "name": name, "sections": sections})
    return out


def ensure_lists(db):
    """The IPD dropdown lists, created with the usual choices the first time they are needed."""
    for list_type, rows in OptionList.IPD_DEFAULTS.items():
        if not OptionList.objects.using(db).filter(list_type=list_type).exists():
            for order, (value, label) in enumerate(rows):
                OptionList.objects.using(db).get_or_create(list_type=list_type, value=value,
                                                           defaults={"label": label, "is_system": True, "sort_order": order})


def _check_option(db, list_type, value, what):
    ensure_lists(db)
    if not value or not OptionList.objects.using(db).filter(list_type=list_type, value=value, is_active=True).exists():
        raise IPDError(f"Choose the {what} from the list.")


def bed_label(bed):
    return f"{bed.room.name} / Bed {bed.bed_number}" if bed else ""


def _lock(db, admission):
    return Admission.objects.using(db).select_for_update().get(pk=admission.pk)


# ── asking for, admitting and cancelling a stay ──

EMERGENCY = "emergency"
GENDERS = {"M", "F", "O"}


def clean_new_patient(data):
    """The patient of an emergency request who is not registered yet, as the doctor gave them: a name (or "Unknown male"), and the sex, age in
    years and mobile when known."""
    data = data if isinstance(data, dict) else {}
    out = {"full_name": (data.get("full_name") or "").strip()[:100]}
    if not out["full_name"]:
        raise IPDError("Give the patient's name, or a description such as \"Unknown male\".")
    gender = (data.get("gender") or "").strip().upper()[:1]
    if gender:
        if gender not in GENDERS:
            raise IPDError("Choose the patient's sex, or leave it empty.")
        out["gender"] = gender
    age = data.get("age_years")
    if age not in (None, ""):
        try:
            age = int(age)
        except (TypeError, ValueError):
            raise IPDError("Give the age in whole years, or leave it empty.")
        if not 0 <= age <= 120:
            raise IPDError("Give the age in whole years, or leave it empty.")
        out["age_years"] = age
    mobile = "".join(ch for ch in str(data.get("mobile") or "") if ch.isdigit())
    if mobile:
        if len(mobile) != 10:
            raise IPDError("Enter a 10-digit mobile number, or leave it empty.")
        out["mobile"] = mobile
    return out


def request_admission(db, hospital_id, *, patient, branch_department, requested_by_id, data):
    """The doctor asks for a stay (RQ). A patient has one open stay; a stay within the re-admission days of a discharge points at it.
    In an emergency the patient may not be registered yet: the request then carries what the doctor knows of them (new_patient), and the
    front desk registers them when it admits."""
    new_patient = {}
    if patient is None:
        if data.get("admission_type") != EMERGENCY:
            raise IPDError("Choose the patient. Only an emergency admission can be asked for someone not registered yet.")
        new_patient = clean_new_patient(data.get("new_patient"))
        if data.get("admission_source") == "opd":
            raise IPDError("A patient who is not registered has no OPD visit: choose where they came from.")
    elif Admission.objects.using(db).filter(patient=patient, status__in=OPEN).exists():
        raise IPDError("This patient already has an open stay.")
    _check_option(db, OptionList.LIST_ADMISSION_TYPE, data.get("admission_type"), "admission type")
    _check_option(db, OptionList.LIST_ADMISSION_SOURCE, data.get("admission_source"), "admission source")
    if not (data.get("reason") or "").strip():
        raise IPDError("Give the reason for the admission.")
    source_appointment = None
    if data.get("admission_source") == "opd":
        from apps.opd.models import Appointment
        visits = Appointment.objects.using(db).filter(patient=patient)
        source_appointment = (visits.filter(pk=data["source_appointment"]).first() if data.get("source_appointment")       # else the latest visit of the last week
                              else visits.filter(scheduled_date__gte=timezone.localdate() - timedelta(days=7)).order_by("-scheduled_date", "-created_at").first())
        if source_appointment is None:
            raise IPDError("An admission from OPD needs the patient's visit.")
    attending_id = data.get("attending_doctor") or requested_by_id
    from apps.hospital_setup.rbac import role_q
    if not StaffUser.objects.using(db).filter(role_q("doctor"), pk=attending_id, is_active=True).exists():
        raise IPDError("Choose the attending doctor.")
    days = int(ipd_settings(hospital_id).get("readmission_days") or 0)
    previous = None
    if days and patient is not None:
        previous = (Admission.objects.using(db).filter(patient=patient, status=Admission.STATUS_DISCHARGED,
                                                       discharged_at__gte=timezone.now() - timedelta(days=days)).order_by("-discharged_at").first())
    from django.db import IntegrityError
    try:
        with transaction.atomic(using=db):       # a savepoint: the database refuses a second open stay that slipped past the check above
            return _create_request(db, patient, branch_department, requested_by_id, attending_id, source_appointment, previous, data, new_patient)
    except IntegrityError:
        raise IPDError("This patient already has an open stay.")


def _create_request(db, patient, branch_department, requested_by_id, attending_id, source_appointment, previous, data, new_patient=None):
    return Admission.objects.using(db).create(
        patient=patient, new_patient=new_patient or {}, branch_department=branch_department, requested_by_id=requested_by_id, attending_doctor_id=attending_id,
        source_appointment=source_appointment, admission_type=data["admission_type"], admission_source=data["admission_source"],
        reason=data["reason"].strip(), referral=data.get("referral") or {}, is_mlc=bool(data.get("is_mlc")),
        attendant_name=(data.get("attendant_name") or "")[:100], attendant_phone=(data.get("attendant_phone") or "")[:20],
        expected_discharge_date=data.get("expected_discharge_date") or None, previous_admission=previous)


def admit(db, hospital_id, admission, user_id, *, bed=None, deposit=None, patient=None, register=None):
    """The front desk admits a requested stay: its IP number, its running bill, the deposit (when the hospital asks one for the bed's room type) and,
    when a bed is free now, the bed. An emergency request for someone not registered yet needs them first: a registered patient the desk found
    (`patient`), or the details to register them with (`register`: full_name, gender?, date_of_birth?, mobile?). An emergency stay never waits
    for its deposit: it can be taken later on the bill."""
    admission = _lock(db, admission)
    if admission.status == Admission.STATUS_ASKED:
        raise IPDError("The doctor has not asked for this admission yet.")
    if admission.status != Admission.STATUS_REQUESTED:
        raise IPDError("Only a requested stay can be admitted.")
    if admission.patient_id is None:
        admission.patient = _patient_for_request(db, hospital_id, admission, user_id, patient, register)
        if getattr(admission.patient, "_new_identity", False):
            # registered just now: if the admission does not go through, the hospital's side is rolled back, so remove the shared record too
            try:
                return _admit(db, hospital_id, admission, user_id, bed, deposit)
            except Exception:
                from apps.hospital_patients.services import PatientService
                PatientService.discard_new_identity(admission.patient.awpid, hospital_id)
                raise
    return _admit(db, hospital_id, admission, user_id, bed, deposit)


def _admit(db, hospital_id, admission, user_id, bed, deposit):
    from apps.billing.services import add_payment, money
    from apps.hospital_setup.models import NextNumber

    settings = ipd_settings(hospital_id)
    held = admission.bed if admission.bed_id else None           # a bed reserved for this stay: the patient goes into it unless another is chosen
    if held is not None:
        release_bed_hold(db, admission, "")
        bed = bed or held
    if bed is not None:
        check_bed_suits(settings, admission, bed)
    asked = charges.deposit_asked(settings, bed)
    paid_now = money((deposit or {}).get("amount"))
    if asked > 0 and paid_now < asked and admission.admission_type != EMERGENCY and not (settings.get("partial_deposit") and paid_now > 0):
        raise IPDError(f"A deposit of {asked} is asked for this kind of room." + (" Part of it can be taken now." if settings.get("partial_deposit") else ""))
    admission.admission_number, _ = NextNumber.next(admission.branch_department.branch_id, "admission", db)
    admission.status, admission.admitted_at, admission.registered_by_id = Admission.STATUS_ADMITTED, timezone.now(), user_id
    admission.save(using=db)
    invoice = charges.stay_invoice(db, admission, user_id)
    if paid_now > 0:
        if not (deposit or {}).get("payment_mode"):
            raise IPDError("Choose how the deposit was paid.")
        add_payment(invoice, db, paid_now, deposit["payment_mode"], deposit.get("transaction_ref") or "", user_id)
    record_event(db, admission.patient_id, HospitalEvent.TYPE_ADMISSION, branch_department_id=admission.branch_department_id, created_by_id=user_id)
    if bed is not None:
        assign_bed(db, admission, bed, user_id)
    return Admission.objects.using(db).get(pk=admission.pk)


def _patient_for_request(db, hospital_id, admission, user_id, patient, register):
    """Who an emergency request is for, settled by the front desk: a patient already registered here, or one registered now."""
    if patient is not None:
        if Admission.objects.using(db).filter(patient=patient, status__in=OPEN).exclude(pk=admission.pk).exists():
            raise IPDError("This patient already has an open stay.")
        return patient
    if not isinstance(register, dict) or not register:
        raise IPDError("Find the patient, or register them, before admitting.")
    from datetime import date
    from apps.hospital_patients.services import PatientService
    details = {**clean_new_patient(register), "date_of_birth": None}
    dob = str(register.get("date_of_birth") or "").strip()
    if dob:
        try:
            details["date_of_birth"] = date.fromisoformat(dob)
        except ValueError:
            raise IPDError("Give the date of birth as a date, or leave it empty.")
        if details["date_of_birth"] > timezone.localdate():
            raise IPDError("The date of birth cannot be in the future.")
    try:
        return PatientService.register_emergency(details, admission.branch_department.branch_id, hospital_id, db, user_id=user_id)
    except ValueError as exc:
        raise IPDError(str(exc))


# ── an emergency the front desk starts, the stay's other details, a bed held for a requested stay ──

def ask_doctor(db, hospital_id, *, patient, new_patient, branch_department, doctor_id, asked_by, data):
    """The front desk asks a doctor to admit an emergency arrival (AQ). The patient may be registered already (`patient`) or not yet
    (`new_patient`: what is known). The doctor completes it into a request (confirm_ask), or cancels it with a reason."""
    from apps.hospital_setup.rbac import role_q
    from .details import clean_details
    if patient is None:
        new_patient = clean_new_patient(new_patient)
    elif Admission.objects.using(db).filter(patient=patient, status__in=OPEN).exists():
        raise IPDError("This patient already has an open stay.")
    if not StaffUser.objects.using(db).filter(role_q("doctor"), pk=doctor_id, is_active=True).exists():
        raise IPDError("Choose the doctor to ask.")
    note = (data.get("note") or "").strip()                  # optional: the doctor gives the reason when confirming
    try:
        details = clean_details({k: data[k] for k in ("triage", "arrival", "guardian_missing", "mlc", "consent_exception") if k in data}, user=asked_by)
    except ValueError as exc:
        raise IPDError(str(exc))
    details["ask"] = {"asked_by_id": asked_by.pk, "asked_by": _staff_label(asked_by), "note": note[:1000], "at": timezone.now().isoformat()}
    if not note:                                              # the stay still needs a first reason: what the desk did give
        from apps.opd.intake import ARRIVAL_MODES, TRIAGE
        known = [TRIAGE.get(details.get("triage"), "").split(":")[0], ARRIVAL_MODES.get((details.get("arrival") or {}).get("mode"), "")]
        note = "Emergency attendance" + (": " + ", ".join(k for k in known if k) if any(known) else "")
    from django.db import IntegrityError
    try:
        with transaction.atomic(using=db):
            stay = Admission.objects.using(db).create(
                patient=patient, new_patient={} if patient is not None else new_patient, branch_department=branch_department,
                requested_by_id=doctor_id, attending_doctor_id=doctor_id, admission_type=EMERGENCY, admission_source=EMERGENCY,
                status=Admission.STATUS_ASKED, reason=note[:1000], is_mlc=bool(data.get("is_mlc") or details.get("mlc")), details=details,
                attendant_name=(data.get("attendant_name") or "")[:100], attendant_phone=(data.get("attendant_phone") or "")[:20])
    except IntegrityError:
        raise IPDError("This patient already has an open stay.")
    if stay.is_mlc:
        assign_mlc_number(db, stay)
    return stay


def confirm_ask(db, hospital_id, admission, doctor_id, data):
    """The doctor completes the front desk's ask into a request (RQ): their reason, the kind of admission and the attending doctor."""
    from apps.hospital_setup.rbac import role_q
    admission = _lock(db, admission)
    if admission.status != Admission.STATUS_ASKED:
        raise IPDError("This is not waiting for a doctor.")
    reason = (data.get("reason") or "").strip()
    if not reason:
        raise IPDError("Give the reason for the admission.")
    admission_type = data.get("admission_type") or EMERGENCY
    _check_option(db, OptionList.LIST_ADMISSION_TYPE, admission_type, "admission type")
    if admission.patient_id is None and admission_type != EMERGENCY:
        raise IPDError("Only an emergency admission can be asked for someone not registered yet.")
    attending = data.get("attending_doctor") or doctor_id
    if not StaffUser.objects.using(db).filter(role_q("doctor"), pk=attending, is_active=True).exists():
        raise IPDError("Choose the attending doctor.")
    admission.status, admission.reason, admission.admission_type = Admission.STATUS_REQUESTED, reason[:2000], admission_type
    admission.requested_by_id, admission.attending_doctor_id = doctor_id, attending
    if data.get("is_mlc") is not None:
        admission.is_mlc = bool(data.get("is_mlc"))
    admission.save(using=db)
    if admission.is_mlc:
        assign_mlc_number(db, admission)
    return admission


def update_details(db, admission, data, user):
    """Staff add what else is known of the stay (ipd.details). `is_mlc` turns the medico-legal flag on or off; an MLC gets its number."""
    from .details import clean_details
    admission = _lock(db, admission)
    if admission.status in (Admission.STATUS_DISCHARGED, Admission.STATUS_CANCELLED):
        raise IPDError("A closed stay cannot be changed.")
    sections = {k: v for k, v in data.items() if k != "is_mlc"}
    try:
        admission.details = clean_details(sections, admission.details, user=user)
    except ValueError as exc:
        raise IPDError(str(exc))
    if "is_mlc" in data:
        admission.is_mlc = bool(data.get("is_mlc"))
    if admission.details.get("mlc"):
        admission.is_mlc = True
    admission.save(using=db, update_fields=["details", "is_mlc", "updated_at"])
    if admission.is_mlc:
        assign_mlc_number(db, admission)
    return admission


def assign_mlc_number(db, admission):
    """A medico-legal case gets the hospital's next MLC number once; it is kept even if the flag is later turned off."""
    mlc = dict((admission.details or {}).get("mlc") or {})
    if mlc.get("number"):
        return mlc["number"]
    from apps.hospital_setup.models import NextNumber
    mlc["number"], _ = NextNumber.next(admission.branch_department.branch_id, "mlc", db)
    admission.details = {**(admission.details or {}), "mlc": mlc}
    admission.save(using=db, update_fields=["details", "updated_at"])
    return mlc["number"]


def check_bed_suits(settings, admission, bed):
    """A stay that needs isolation goes to an isolation room, an ICU stay to an ICU room (the room types the hospital marked in its IPD settings)."""
    details = admission.details or {}
    room_type = bed.room.room_type_id
    if details.get("isolation") and settings.get("isolation_room_types") and room_type not in settings["isolation_room_types"]:
        raise IPDError(f"This patient needs isolation: {bed_label(bed)} is not in an isolation room.")
    if details.get("care_level") in ("IC", "NI") and settings.get("icu_room_types") and room_type not in settings["icu_room_types"]:
        raise IPDError(f"This patient needs ICU care: {bed_label(bed)} is not in an ICU room.")


def reserve_bed(db, hospital_id, admission, bed, user_id):
    """Hold a free bed for a requested stay until it is admitted (or for the hospital's reservation hours, after which it is let go)."""
    admission = _lock(db, admission)
    if admission.status != Admission.STATUS_REQUESTED:
        raise IPDError("A bed is held only for a requested stay.")
    if admission.bed_id:
        release_bed_hold(db, admission, "")
    bed = Bed.objects.using(db).select_for_update().select_related("room").get(pk=bed.pk)
    if not bed.is_active or bed.status != Bed.STATUS_AVAILABLE or Admission.objects.using(db).filter(bed=bed).exists():
        raise IPDError(f"{bed_label(bed)} is not free.")
    settings = ipd_settings(hospital_id)
    check_bed_suits(settings, admission, bed)
    hours = int(settings.get("reservation_hours") or 24)
    planned = (admission.details or {}).get("planned_date")
    until = timezone.now() + timedelta(hours=hours)
    if planned:
        from datetime import datetime, time
        until = max(until, timezone.make_aware(datetime.combine(date.fromisoformat(planned), time(23, 59))))
    admission.bed = bed
    admission.details = {**(admission.details or {}), "bed_held_until": until.isoformat()}
    admission.save(using=db, update_fields=["bed", "details", "updated_at"])
    return admission


def release_bed_hold(db, admission, reason=""):
    """Let go of the bed held for a stay that is not in yet."""
    if admission.status not in NOT_IN_YET or not admission.bed_id:
        return
    details = dict(admission.details or {})
    details.pop("bed_held_until", None)
    admission.bed, admission.details = None, details
    admission.save(using=db, update_fields=["bed", "details", "updated_at"])


def release_expired_holds(db):
    """Beds held past their time go back to the free pool (run when the bed board or the admissions list is read)."""
    now = timezone.now()
    for stay in Admission.objects.using(db).filter(status__in=NOT_IN_YET, bed__isnull=False):
        until = (stay.details or {}).get("bed_held_until")
        if until and datetime_from(until) < now:
            with transaction.atomic(using=db):
                release_bed_hold(db, _lock(db, stay), "expired")


def datetime_from(text):
    from datetime import datetime
    moment = datetime.fromisoformat(text)
    return timezone.make_aware(moment) if timezone.is_naive(moment) else moment


def _staff_label(user):
    name = getattr(user, "get_full_name", None)
    return (name() if callable(name) else "") or getattr(user, "email", "") or ""


CONSENT_FIELDS = ("kind", "given_by", "relation", "witness", "decided_by", "reason", "procedure", "document_id")


def _consent_note(db, admission, text, user_id, written_at, sections):
    """A consent on the stay, kept as a note of type CN: who gave it (or, in an emergency, which doctor decided without it, and why), for what,
    witnessed by whom, and the signed form among the patient's documents. A refusal or a withdrawal is a consent note of its own kind."""
    from apps.opd.intake import CONSENT_KINDS
    s = {k: str((sections or {}).get(k) or "").strip()[:500] for k in CONSENT_FIELDS}
    if s["kind"] not in CONSENT_KINDS:
        raise IPDError("Choose what the consent is for.")
    if s["kind"] == "EX":
        if not s["decided_by"] or not s["reason"]:
            raise IPDError("An emergency exception needs the doctor who decided and the reason.")
    elif not s["given_by"]:
        raise IPDError("Give who signed (the patient, or their relative or guardian).")
    if s["kind"] in ("RF", "WD") and not s["reason"]:
        raise IPDError("Say what was refused or withdrawn.")
    if s["document_id"] and not s["document_id"].isdigit():
        raise IPDError("Attach the signed form from the patient's documents.")
    clean = {k: v for k, v in s.items() if v}
    return IPDNote.objects.using(db).create(admission=admission, note_type=IPDNote.TYPE_CONSENT, text=(text or "").strip(), sections=clean,
                                            written_by_id=user_id, written_at=_entry_time(admission, written_at, "consent"))


def cancel(db, admission, user_id, reason, note=""):
    """Cancel a stay that has not reached a bed (RQ, or AD still waiting for one); a patient in a bed is discharged instead. Its bill is cancelled
    when nothing was paid on it, and medicine orders written meanwhile stop."""
    from apps.billing.services import cancel_invoice

    admission = _lock(db, admission)
    if admission.status in NOT_IN_YET and admission.bed_id:
        release_bed_hold(db, admission, "The admission was cancelled.")
    if admission.status not in (Admission.STATUS_ASKED, Admission.STATUS_REQUESTED, Admission.STATUS_ADMITTED) or admission.bed_id:
        raise IPDError("Only a stay that is not yet in a bed can be cancelled; discharge it instead.")
    _check_option(db, OptionList.LIST_CANCEL_REASON, reason, "reason")
    kept_bill = None
    invoice = charges.stay_invoice(db, admission, create=False)
    if invoice is not None:
        if invoice.paid_amount > 0:
            kept_bill = invoice.invoice_number           # a deposit was taken: the bill stays with its money
        else:
            cancel_invoice(invoice, db, "The admission was cancelled.")
    admission.status, admission.cancel_reason, admission.cancel_note = Admission.STATUS_CANCELLED, reason, (note or "")[:255]
    admission.save(using=db)
    now = timezone.now()
    MedicationOrder.objects.using(db).filter(admission=admission, status=MedicationOrder.STATUS_ACTIVE).update(
        status=MedicationOrder.STATUS_STOPPED, stop_at=Greatest(Value(now), F("start_at")), stop_reason="The admission was cancelled.", updated_at=now)
    MedicationDose.objects.using(db).filter(order__admission=admission, status=MedicationDose.STATUS_DUE).update(
        status=MedicationDose.STATUS_HELD, note="Admission cancelled", updated_at=now)
    return kept_bill


# ── beds and departments ──

def assign_bed(db, admission, bed, user_id, notes=""):
    """Put the patient in a bed, or move them to another one (a BD movement either way). The bed left behind goes to cleaning."""
    admission = _lock(db, admission)
    if admission.status not in (Admission.STATUS_ADMITTED, Admission.STATUS_DISCHARGING):
        raise IPDError("The stay must be admitted before it gets a bed.")
    bed = Bed.objects.using(db).select_for_update().select_related("room").get(pk=bed.pk)
    if admission.bed_id == bed.pk:
        raise IPDError("The patient is already in this bed.")
    if not bed.is_active or bed.status != Bed.STATUS_AVAILABLE or Admission.objects.using(db).filter(bed=bed).exists():
        raise IPDError(f"{bed_label(bed)} is not free.")
    moving = admission.bed_id is not None
    if moving:
        Bed.objects.using(db).filter(pk=admission.bed_id).update(status=Bed.STATUS_CLEANING, updated_at=timezone.now())
        admission.bed = None
        admission.save(using=db, update_fields=["bed", "updated_at"])
    admission.bed = bed
    admission.save(using=db, update_fields=["bed", "updated_at"])
    AdmissionMovement.objects.using(db).create(admission=admission, movement_type=AdmissionMovement.TYPE_BED, to_bed=bed, moved_by_id=user_id,
                                               notes=(notes or "")[:255])
    if moving:
        record_event(db, admission.patient_id, HospitalEvent.TYPE_TRANSFER, branch_department_id=admission.branch_department_id, created_by_id=user_id)
    return admission


def transfer_department(db, admission, branch_department, user_id, attending_doctor_id=None, notes=""):
    """The stay moves to another department (and, if given, another attending doctor)."""
    admission = _lock(db, admission)
    if admission.status not in (Admission.STATUS_ADMITTED,):
        raise IPDError("Only an admitted stay can move department.")
    if branch_department.pk == admission.branch_department_id:
        raise IPDError("The stay is already in this department.")
    admission.branch_department = branch_department
    if attending_doctor_id:
        admission.attending_doctor_id = attending_doctor_id
    admission.save(using=db)
    AdmissionMovement.objects.using(db).create(admission=admission, movement_type=AdmissionMovement.TYPE_DEPARTMENT,
                                               to_department=branch_department, moved_by_id=user_id, notes=(notes or "")[:255])
    record_event(db, admission.patient_id, HospitalEvent.TYPE_TRANSFER, branch_department_id=branch_department.pk, created_by_id=user_id)
    return admission


def set_bed_status(db, bed, status):
    """Housekeeping: a cleaned bed becomes available, a broken one blocked. A bed with a patient keeps its status."""
    if status not in dict(Bed.STATUS_CHOICES):
        raise IPDError("Unknown bed status.")
    if Admission.objects.using(db).filter(bed=bed).exists() and status != Bed.STATUS_AVAILABLE:
        raise IPDError("A bed with a patient in it cannot be marked cleaning or blocked.")
    bed.status = status
    bed.save(using=db, update_fields=["status", "updated_at"])
    return bed


# ── discharge ──

def start_discharge(db, admission, user_id, expected_date=None, hospital_id=None):
    """The doctor starts the discharge: the stay is DI and its summary is drafted from the stay's records."""
    admission = _lock(db, admission)
    if admission.status not in (Admission.STATUS_ADMITTED,):
        raise IPDError("Only an admitted stay can start discharge.")
    admission.status = Admission.STATUS_DISCHARGING
    if expected_date:
        admission.expected_discharge_date = expected_date
    admission.save(using=db)
    return draft_summary(db, admission, hospital_id)


def complete_discharge(db, hospital_id, admission, user_id, discharge_type):
    """The patient leaves. A normal discharge or a transfer out needs the signed summary (leaving against advice or death does not). The bill is
    brought up to date to this moment, the bed goes to cleaning, open medicine orders end, and the signed summary is published to the patient's record
    once the transaction commits. Returns (admission, bill)."""
    admission = _lock(db, admission)
    if admission.status not in (Admission.STATUS_ADMITTED, Admission.STATUS_DISCHARGING):
        raise IPDError("This stay is not open.")
    if discharge_type not in dict(Admission.DISCHARGE_CHOICES):
        raise IPDError("Choose the kind of discharge.")
    summary = DischargeSummary.objects.using(db).filter(admission=admission).first()
    if discharge_type in NEEDS_SIGNED_SUMMARY and (summary is None or not summary.is_signed):
        raise IPDError("The discharge summary must be signed by the doctor first.")
    now = timezone.now()
    admission.discharged_at, admission.discharge_type, admission.status = now, discharge_type, Admission.STATUS_DISCHARGED
    if admission.bed_id:
        Bed.objects.using(db).filter(pk=admission.bed_id).update(status=Bed.STATUS_CLEANING, updated_at=now)
        AdmissionMovement.objects.using(db).create(admission=admission, movement_type=AdmissionMovement.TYPE_BED_RELEASED, moved_by_id=user_id,
                                                   moved_at=now, notes="Discharge")
    admission.save(using=db)
    invoice = charges.sync_stay_charges(db, admission, ipd_settings(hospital_id), user_id, until=now)
    Admission.objects.using(db).filter(pk=admission.pk).update(bed=None)
    admission.bed = None
    for order in MedicationOrder.objects.using(db).filter(admission=admission, status=MedicationOrder.STATUS_ACTIVE):
        order.status, order.stop_at = MedicationOrder.STATUS_COMPLETED, max(now, order.start_at)
        order.save(using=db, update_fields=["status", "stop_at", "updated_at"])
    MedicationDose.objects.using(db).filter(order__admission=admission, status=MedicationDose.STATUS_DUE, due_at__gt=now).update(
        status=MedicationDose.STATUS_HELD, note="Discharged", updated_at=now)
    MedicationDose.objects.using(db).filter(order__admission=admission, status=MedicationDose.STATUS_DUE, due_at__lte=now).update(
        status=MedicationDose.STATUS_MISSED, note="Not charted before discharge", updated_at=now)
    record_event(db, admission.patient_id, HospitalEvent.TYPE_DISCHARGE, branch_department_id=admission.branch_department_id, created_by_id=user_id)
    if summary is not None and summary.is_signed:
        _publish_after_commit(db, hospital_id, summary.pk)
    return admission, invoice


def _publish_after_commit(db, hospital_id, summary_id):
    def publish():
        from apps.ipd.publish import publish_discharge_summary
        try:
            publish_discharge_summary(db, hospital_id, summary_id)
        except Exception:
            logger.exception("ipd: publishing discharge summary %s failed (%s)", summary_id, db)
    transaction.on_commit(publish, using=db)


# ── discharge summary ──

def gather_content(db, admission):
    """What the system knows about the stay, in the extraction format (the raw shape documents.services.extraction.normalise reads): the stay band,
    procedures done, investigations, the medicines running now (as medicines on discharge, for the doctor to edit) and the daily readings."""
    from apps.ipd.publish import daily_readings

    procedures = [{"name": p.procedure_name, "kind": "SURGERY" if p.anaesthesia_type in ("GA", "SA", "RA") else "OTHER",
                   "performed_on": str(timezone.localtime(p.ended_at or p.scheduled_at).date()), "details": (p.findings or "")[:150]}
                  for p in Procedure.objects.using(db).filter(admission=admission, status=Procedure.STATUS_DONE)]
    investigations = [{"test_name": r.test.name, "requested_on": str(timezone.localtime(r.ordered_at).date()), "status": r.status}
                      for r in admission.ad_lab_requests.using(db).select_related("test")]
    medications = [{"drug_text": f"{o.drug_name} {o.dosage}".strip(), "generic": o.generic_name, "dose": o.dosage, "frequency": o.frequency,
                    "route": o.route, "status": "continue"}
                   for o in MedicationOrder.objects.using(db).filter(admission=admission, status=MedicationOrder.STATUS_ACTIVE)]
    vitals, measurements = daily_readings(db, admission)
    ward = admission.bed.room.room_type.name if admission.bed_id else ""
    return {
        "admission": {"admitted_on": str(timezone.localtime(admission.admitted_at).date()) if admission.admitted_at else None,
                      "discharged_on": str(timezone.localtime(admission.discharged_at).date()) if admission.discharged_at else None,
                      "ward": "ICU" if "icu" in ward.lower() else "WARD", "evidence": admission.reason[:255]},
        "diagnoses": [], "procedures": procedures, "investigations": investigations, "medications": medications,
        "vitals": vitals, "measurements": measurements,
    }


def draft_summary(db, admission, hospital_id=None):
    """The stay's summary, drafted from its records. A draft is refreshed with what was gathered; what the doctor wrote (diagnoses, medicines on
    discharge, suggestions, the sections) is kept. A new summary takes the hospital's first template."""
    summary, made = DischargeSummary.objects.using(db).get_or_create(admission=admission)
    if summary.is_signed:
        return summary
    gathered = gather_content(db, admission)
    kept = summary.content or {}
    for key in ("diagnoses", "medications", "suggested_diagnoses", "template"):
        if kept.get(key):
            gathered[key] = kept[key]
    summary.content = gathered
    if not summary.sections:
        templates = ipd_settings(hospital_id).get("discharge_templates") or DEFAULT_DISCHARGE_TEMPLATES
        _copy_template(summary, templates[0])
    summary.save(using=db, update_fields=["content", "sections", "updated_at"])
    return summary


def _copy_template(summary, template):
    """The template's sections on the summary; text already written under the same heading is kept."""
    written = {x["key"]: x for x in summary.sections or [] if (x.get("text") or "").strip()}
    sections = []
    for x in template["sections"]:
        old = written.get(x["key"])
        sections.append({**{k: x.get(k) for k in ("key", "title", "prompt", "sources", "required")},
                         "text": old["text"] if old else "", "state": old.get("state", "edited") if old else "empty",
                         "generated_at": old.get("generated_at") if old else None, "error": ""})
    summary.sections = sections
    summary.content = {**(summary.content or {}), "template": template["key"]}


def apply_template(db, hospital_id, summary, template_key):
    """The doctor picks another template for a draft."""
    if summary.is_signed:
        raise IPDError("A signed summary cannot be changed.")
    template = next((t for t in ipd_settings(hospital_id).get("discharge_templates") or [] if t["key"] == template_key), None)
    if template is None:
        raise IPDError("Choose one of the hospital's templates.")
    _copy_template(summary, template)
    summary.save(using=db, update_fields=["sections", "content", "updated_at"])
    return summary


def may_use_ai(admission):
    """Whether the patient allows their records to be read by the automated step (consent "ai_reading")."""
    from apps.patients import consent

    return consent.allows(admission.patient.awpid, "ai_reading")


def start_generation(db, hospital_id, summary, keys=None, diagnoses=False):
    """Queue the LLM to write these sections (default: every empty one) and, if asked, suggest the diagnoses with ICD-10 codes. The sections show
    "generating" until the background task writes them."""
    from django.conf import settings as dj

    if summary.is_signed:
        raise IPDError("A signed summary cannot be changed.")
    if not dj.LLM_API_URL:
        raise IPDError("Automatic drafting is not set up for this hospital.")
    if not may_use_ai(summary.admission):
        raise IPDError("The patient has switched off automatic reading of their records. Write the summary by hand.")
    wanted = set(keys or [x["key"] for x in summary.sections if not (x.get("text") or "").strip()])
    for x in summary.sections:
        if x["key"] in wanted:
            x["state"], x["error"] = "generating", ""
    if diagnoses:
        summary.content = {**(summary.content or {}), "suggesting": True}
    if not wanted and not diagnoses:
        raise IPDError("Every section already has text. Choose a section to write again.")
    summary.save(using=db, update_fields=["sections", "content", "updated_at"])

    def queue():
        from apps.ipd.tasks import generate_summary_task
        generate_summary_task.delay(db, hospital_id, str(summary.pk), sorted(wanted), diagnoses)
    transaction.on_commit(queue, using=db)
    return summary


def _source_facts(db, admission, content):
    """{source key: text} — the stay's records, written out for the LLM."""
    def notes(types):
        rows = IPDNote.objects.using(db).filter(admission=admission, note_type__in=types, status=IPDNote.STATUS_VALID).order_by("written_at")
        out = []
        for n in rows:
            body = n.text
            if n.sections:
                body = "; ".join(f"{label}: {n.sections[k]}" for k, label in IPDNote.ADMISSION_SECTIONS if n.sections.get(k)) + (f"; {n.text}" if n.text else "")
            out.append(f"[{timezone.localtime(n.written_at):%d %b %H:%M} {n.get_note_type_display()}] {body}")
        return "\n".join(out)

    stay = content.get("admission") or {}
    facts = {
        "stay": f"Admitted {stay.get('admitted_on') or '-'}; department {admission.branch_department.department.name}; reason: {admission.reason or '-'}",
        "admission_note": notes([IPDNote.TYPE_ADMISSION]),
        "doctor_notes": notes([IPDNote.TYPE_DOCTOR]),
        "nursing_notes": notes([IPDNote.TYPE_NURSING, IPDNote.TYPE_HANDOVER]),
        "procedures": "\n".join(
            f"{p.procedure_name} on {timezone.localtime(p.ended_at or p.scheduled_at):%d %b %Y}; anaesthesia {p.get_anaesthesia_type_display() or '-'}; "
            f"findings: {p.findings or '-'}; notes: {p.procedure_notes or '-'}; complications: {p.complications or 'none'}; "
            f"implants: {', '.join((i.get('name') or '') if isinstance(i, dict) else str(i) for i in p.implants) or 'none'}; post-op: {p.post_op_instructions or '-'}"
            for p in Procedure.objects.using(db).filter(admission=admission, status=Procedure.STATUS_DONE)),
        "investigations": "\n".join(f"{t['test_name']} ({t['requested_on']}, {t['status']})" for t in content.get("investigations") or []),
        "vitals": "\n".join(f"{v['measured_on']}: BP {v.get('systolic') or '-'}/{v.get('diastolic') or '-'}, pulse {v.get('pulse') or '-'}, "
                             f"temp {v.get('temperature') or '-'} C, SpO2 {v.get('spo2') or '-'}%, RR {v.get('resp_rate') or '-'}"
                             for v in content.get("vitals") or []),
        "medications": "\n".join(f"{o.drug_name} {o.dosage} {o.get_frequency_display()} {o.route} ({o.get_status_display()}, from "
                                  f"{timezone.localtime(o.start_at):%d %b})"
                                  for o in MedicationOrder.objects.using(db).filter(admission=admission).order_by("start_at")),
    }
    return {k: v for k, v in facts.items() if (v or "").strip()}


SECTION_SYSTEM = ("You write one section of a hospital discharge summary for the treating doctor to check. Use only the facts given; never invent "
                  "a finding, value, date, medicine or diagnosis. If the facts do not cover the section, say briefly what is not recorded. Plain clinical "
                  "English, short sentences, no headings, no markdown. Reply with JSON: {\"text\": \"...\"}.")

DIAGNOSES_SYSTEM = ("From the facts of a hospital stay, list the final diagnoses a doctor would most likely record, with the ICD-10 code of each. "
                    "Mark the main one as primary. Use only what the facts support. Reply with JSON: "
                    "{\"diagnoses\": [{\"condition\": \"...\", \"icd10\": \"...\", \"is_primary\": true}]}.")


def _ask_json(system, user):
    import json

    from apps.documents.integration import ask_llm

    answer = ask_llm(system, user)
    start, end = answer.find("{"), answer.rfind("}")
    return json.loads(answer[start:end + 1] if start >= 0 else answer)


def generate_sections(db, summary_id, keys, diagnoses=False):
    """The background step: write each section from its prompt and its sources, and suggest the diagnoses. Each section is saved as it is done, so
    the screen fills in one by one; a failure marks only that section."""
    summary = DischargeSummary.objects.using(db).select_related("admission__patient", "admission__branch_department__department").get(pk=summary_id)
    if summary.is_signed:
        return
    admission = summary.admission
    facts = _source_facts(db, admission, summary.content or {})
    for key in keys:
        section = next((x for x in summary.sections if x["key"] == key), None)
        if section is None:
            continue
        given = "\n\n".join(f"## {dict(SUMMARY_SOURCES)[src]}\n{facts[src]}" for src in (section.get("sources") or ALL_SOURCES) if src in facts)
        try:
            text = str(_ask_json(SECTION_SYSTEM, f"Section: {section['title']}\nWhat to write: {section.get('prompt') or section['title']}\n\n"
                                                 f"Facts:\n{given or 'Nothing recorded.'}").get("text") or "").strip()
            fields = {"text": text, "state": "generated" if text else "empty", "generated_at": timezone.now().isoformat(), "error": ""}
        except Exception as exc:  # the LLM is outside our control: keep the section editable and say why
            logger.warning("ipd: writing section %s of summary %s failed: %s", key, summary_id, exc)
            fields = {"state": "failed", "error": "Could not write this section. Try again or write it by hand."}
        with transaction.atomic(using=db):
            fresh = DischargeSummary.objects.using(db).select_for_update().get(pk=summary_id)
            if fresh.is_signed:
                return
            for x in fresh.sections:
                if x["key"] == key and x.get("state") == "generating":
                    x.update(fields)
            fresh.save(using=db, update_fields=["sections", "updated_at"])
    if diagnoses:
        suggested, error_text = [], ""
        try:
            given = "\n\n".join(f"## {dict(SUMMARY_SOURCES)[k]}\n{v}" for k, v in facts.items())
            for d in _ask_json(DIAGNOSES_SYSTEM, given or "Nothing recorded.").get("diagnoses") or []:
                if str(d.get("condition") or "").strip():
                    suggested.append({"condition": str(d["condition"]).strip()[:255], "icd10_guess": str(d.get("icd10") or "").strip()[:10],
                                      "is_primary": bool(d.get("is_primary"))})
        except Exception as exc:
            logger.warning("ipd: suggesting diagnoses for summary %s failed: %s", summary_id, exc)
            error_text = "Could not suggest diagnoses."
        with transaction.atomic(using=db):
            fresh = DischargeSummary.objects.using(db).select_for_update().get(pk=summary_id)
            content = dict(fresh.content or {})
            content.pop("suggesting", None)
            content["suggested_diagnoses"], content["suggest_error"] = suggested, error_text
            fresh.content = content
            fresh.save(using=db, update_fields=["content", "updated_at"])


def update_summary(db, summary, data):
    """The doctor's or nurse's part of a draft: diagnoses [{condition, icd10_guess, is_primary}], medicines on discharge, the sections' text
    ({key: text}) and the follow-up."""
    if summary.is_signed:
        raise IPDError("A signed summary cannot be changed.")
    content = dict(summary.content or {})
    if "diagnoses" in data:
        content["diagnoses"] = [{"condition": (d.get("condition") or "").strip()[:255], "icd10_guess": (d.get("icd10_guess") or d.get("icd10") or "").strip()[:10],
                                 "is_primary": bool(d.get("is_primary"))} for d in data["diagnoses"] or [] if (d.get("condition") or "").strip()]
    if "medications" in data:
        content["medications"] = [{k: m.get(k) for k in ("drug_text", "generic", "dose", "frequency", "route", "duration_days", "status")}
                                  for m in data["medications"] or [] if (m.get("drug_text") or "").strip()]
    summary.content = content
    if "sections" in data:
        texts = data["sections"] or {}
        for section in summary.sections:
            if section["key"] in texts:
                text = (texts[section["key"]] or "").strip()
                if text != (section.get("text") or ""):
                    section["text"], section["state"] = text, ("edited" if text else "empty")
    if "follow_up_in_days" in data:
        summary.follow_up_in_days = data["follow_up_in_days"] or None
    summary.save(using=db)
    return summary


def sign_summary(db, hospital_id, summary, doctor_id):
    """The doctor signs the summary: it needs at least one diagnosis and text in every required section, and nothing still being written.
    A stay already discharged publishes it now."""
    if summary.is_signed:
        raise IPDError("The summary is already signed.")
    if not (summary.content or {}).get("diagnoses"):
        raise IPDError("Add at least one diagnosis before signing.")
    if any(s.get("state") == "generating" for s in summary.sections):
        raise IPDError("Some sections are still being written. Wait for them to finish.")
    missing = [s["title"] for s in summary.sections if s.get("required") and not (s.get("text") or "").strip()]
    if missing:
        raise IPDError(f"Write these sections before signing: {', '.join(missing)}.")
    summary.signed_by_id, summary.signed_at = doctor_id, timezone.now()
    summary.save(using=db)
    if summary.admission.status == Admission.STATUS_DISCHARGED:
        _publish_after_commit(db, hospital_id, summary.pk)
    return summary


# ── notes and readings ──

def add_note(db, admission, note_type, text, user_id, written_at=None, sections=None):
    """A note on an admitted stay. An admission note (AN) has its history and examination under the set headings; a stay has one valid admission
    note (a wrong one is marked entered in error and written again)."""
    if admission.status not in OPEN or admission.status in NOT_IN_YET:
        raise IPDError("Notes are written on an admitted stay.")
    if note_type not in dict(IPDNote.TYPE_CHOICES):
        raise IPDError("Unknown note type.")
    clean = {}
    if note_type == IPDNote.TYPE_CONSENT:
        return _consent_note(db, admission, text, user_id, written_at, sections)
    if note_type == IPDNote.TYPE_ADMISSION:
        if IPDNote.objects.using(db).filter(admission=admission, note_type=IPDNote.TYPE_ADMISSION, status=IPDNote.STATUS_VALID).exists():
            raise IPDError("This stay already has an admission note; mark it entered in error to write it again.")
        keys = dict(IPDNote.ADMISSION_SECTIONS)
        clean = {k: str(v).strip() for k, v in (sections or {}).items() if k in keys and str(v or "").strip()}
        if not clean.get("chief_complaints") or not clean.get("general_examination"):
            raise IPDError("Write at least the chief complaints and the general examination.")
    elif not (text or "").strip():
        raise IPDError("The note is empty.")
    return IPDNote.objects.using(db).create(admission=admission, note_type=note_type, text=(text or "").strip(), sections=clean, written_by_id=user_id,
                                            written_at=_entry_time(admission, written_at, "note"))


def void_note(db, note, reason):
    if note.status == IPDNote.STATUS_ENTERED_IN_ERROR:
        raise IPDError("The note is already marked entered in error.")
    if not (reason or "").strip():
        raise IPDError("Give the reason.")
    note.status, note.error_reason = IPDNote.STATUS_ENTERED_IN_ERROR, reason.strip()[:255]
    note.save(using=db, update_fields=["status", "error_reason"])
    return note


def record_vitals(db, hospital_id, admission, user_id, data):
    """One set of ward readings (IP: a new row each time, never replacing the last). The department's own readings are checked against its setup.
    A child's weight, height and head circumference go to the shared growth chart once a day (the day's latest)."""
    from rest_framework.exceptions import ValidationError

    from apps.documents.lib_documents import source_uuid
    from apps.documents.models import GrowthMeasurement
    from apps.hospital_patients.vitals_service import FIELDS, GROWTH
    from apps.hospital_setup.vitals_config import clean_extra, department_config
    from core.utils import age_years_months

    if admission.status not in (Admission.STATUS_ADMITTED, Admission.STATUS_DISCHARGING):
        raise IPDError("Readings are recorded on an admitted stay.")
    row = Vitals(visit_type=Vitals.VISIT_IP, admission=admission, patient_id=admission.patient_id, recorded_by_id=user_id,
                 recorded_at=_entry_time(admission, data.get("recorded_at"), "reading"))
    for f in FIELDS:
        if f in data:
            setattr(row, f, data[f])
    if data.get("extra_values"):
        extra, errors = clean_extra(department_config(admission.branch_department.department), data["extra_values"])
        if errors:
            raise ValidationError({"extra_values": errors})
        row.extra_values = extra
    if not row.values and not row.nurse_notes:
        raise IPDError("Enter at least one reading.")
    row.save(using=db)
    details = admission.patient.get_patient_details()
    age = age_years_months(details["date_of_birth"])
    growth = {f: data[f] for f in GROWTH if data.get(f) is not None}
    if growth and age is not None and age[0] < 18 and details.get("record") is not None:
        day = timezone.localtime(row.recorded_at).date()
        GrowthMeasurement.objects.using("default").update_or_create(
            source_id=source_uuid(f"{db}:ipd:{admission.pk}:{day}"),
            defaults={"patient": details["record"], "source_hospital_id": hospital_id, "measured_on": day, **growth})
    return row


# ── medicines: orders, the chart (doses) and issues (what is charged) ──

def order_medicine(db, admission, data, doctor_id):
    from apps.opd.models import Prescription

    if admission.status not in (Admission.STATUS_ADMITTED, Admission.STATUS_DISCHARGING):
        raise IPDError("Medicines are ordered on an admitted stay.")
    medicine = None
    if data.get("medicine"):
        medicine = BillingService.objects.using(db).filter(pk=data["medicine"], is_active=True).exclude(form="").first()
        if medicine is None:
            raise IPDError("That medicine is not in the price list.")
    drug_name = (data.get("drug_name") or (medicine.name if medicine else "")).strip()
    if not drug_name or not (data.get("dosage") or "").strip():
        raise IPDError("Give the medicine and its dose.")
    if data.get("frequency") not in dict(Prescription.FREQUENCY_CHOICES):
        raise IPDError("Choose how often it is given.")
    if data.get("route", "oral") not in dict(Prescription.ROUTE_CHOICES):
        raise IPDError("Choose the route.")
    start = data.get("start_at") or timezone.now()
    return MedicationOrder.objects.using(db).create(
        admission=admission, medicine=medicine, drug_name=drug_name[:255], generic_name=(data.get("generic_name") or (medicine.generic_name if medicine else ""))[:255],
        dosage=data["dosage"].strip()[:50], frequency=data["frequency"], route=data.get("route") or "oral", instructions=data.get("instructions") or "",
        start_at=start, stop_at=data.get("stop_at") or None, ordered_by_id=doctor_id)


def stop_order(db, order, user_id, reason=""):
    if order.status != MedicationOrder.STATUS_ACTIVE:
        raise IPDError("This order is not running.")
    now = timezone.now()
    order.status, order.stop_at, order.stopped_by_id, order.stop_reason = MedicationOrder.STATUS_STOPPED, max(now, order.start_at), user_id, (reason or "")[:255]
    order.save(using=db)
    MedicationDose.objects.using(db).filter(order=order, status=MedicationDose.STATUS_DUE, due_at__gt=now).update(
        status=MedicationDose.STATUS_HELD, note="Order stopped", updated_at=now)
    return order


def _due_times(order, settings, day):
    tz = timezone.get_current_timezone()
    times = (settings.get("dose_times") or {}).get(order.frequency) or []
    out = []
    for text in times:
        try:
            hours, minutes = (int(p) for p in str(text).split(":")[:2])
        except ValueError:
            continue
        out.append(timezone.make_aware(datetime.combine(day, datetime.min.time().replace(hour=hours, minute=minutes)), tz))
    return out


def ensure_doses(db, hospital_id, admission, until=None):
    """The chart's due doses up to `until` (default: the end of tomorrow), made from each running order's frequency and the hospital's dose times.
    "stat" is one dose at the start; "sos" has no fixed doses (each one given is recorded as it happens)."""
    settings = ipd_settings(hospital_id)
    now = timezone.now()
    until = until or timezone.make_aware(datetime.combine(timezone.localdate() + timedelta(days=1), datetime.max.time()))
    for order in MedicationOrder.objects.using(db).filter(admission=admission, status=MedicationOrder.STATUS_ACTIVE):
        end = min(until, order.stop_at) if order.stop_at else until
        wanted = []
        if order.frequency == "stat":
            wanted = [order.start_at]
        elif order.frequency != "sos":
            day = timezone.localtime(order.start_at).date()
            while day <= timezone.localtime(end).date():
                wanted += [t for t in _due_times(order, settings, day) if order.start_at <= t <= end]
                day += timedelta(days=1)
        have = set(MedicationDose.objects.using(db).filter(order=order).values_list("due_at", flat=True))
        MedicationDose.objects.using(db).bulk_create([MedicationDose(order=order, due_at=t) for t in wanted if t not in have], ignore_conflicts=True)
    return now


def record_dose(db, dose, status, user_id, skip_reason="", note=""):
    """The nurse marks a dose given, held, missed or refused (a reason from the list for all but given). A dose already marked is not changed."""
    if dose.status != MedicationDose.STATUS_DUE:
        raise IPDError("This dose is already marked.")
    _stay_open(db, MedicationOrder.objects.using(db).filter(pk=dose.order_id).values_list("admission_id", flat=True).first(), "Doses are charted")
    if status == MedicationDose.STATUS_GIVEN:
        dose.given_at, dose.given_by_id = timezone.now(), user_id
    elif status in (MedicationDose.STATUS_HELD, MedicationDose.STATUS_MISSED, MedicationDose.STATUS_REFUSED):
        _check_option(db, OptionList.LIST_DOSE_SKIP_REASON, skip_reason, "reason")
        dose.skip_reason = skip_reason
    else:
        raise IPDError("Unknown dose status.")
    dose.status, dose.note = status, (note or "")[:255]
    dose.save(using=db)
    return dose


def give_as_needed(db, order, user_id, note=""):
    """A dose of an "as needed" (sos) order, recorded when given."""
    if order.status != MedicationOrder.STATUS_ACTIVE or order.frequency != "sos":
        raise IPDError("Only a running 'as needed' order is given this way.")
    _stay_open(db, order.admission_id, "Doses are given")
    now = timezone.now()
    return MedicationDose.objects.using(db).create(order=order, due_at=now, status=MedicationDose.STATUS_GIVEN, given_at=now, given_by_id=user_id,
                                                   note=(note or "")[:255])


def issue_medicine(db, hospital_id, admission, medicine, quantity, user_id, order=None):
    """Units handed to the ward (a negative quantity is a return, at most what is still kept). Each issue is a line on the stay's bill."""
    if admission.status not in (Admission.STATUS_ADMITTED, Admission.STATUS_DISCHARGING):
        raise IPDError("Medicines are issued to an admitted stay.")
    if not quantity:
        raise IPDError("Give the number of units.")
    if quantity < 0:
        from django.db.models import Sum
        kept = MedicineIssue.objects.using(db).filter(admission=admission, medicine=medicine).aggregate(t=Sum("quantity"))["t"] or 0
        if -quantity > kept:
            raise IPDError(f"Only {kept} unit(s) of {medicine.name} can be returned.")
    issue = MedicineIssue.objects.using(db).create(admission=admission, order=order, medicine=medicine, quantity=quantity, issued_by_id=user_id)
    charges.sync_stay_charges(db, admission, ipd_settings(hospital_id), user_id)
    return issue


# ── procedures ──

def schedule_procedure(db, hospital_id, data, user_id):
    """A procedure for a stay (IP) or a visit (OP), with the hospital's pre-op checklist to tick."""
    from apps.billing.models import BillingService
    from apps.hospital_setup.models import Room
    from apps.opd.models import Appointment

    admission = appointment = None
    if data.get("admission"):
        # a requested stay may have its planned procedure booked already; it is done once the patient is in
        admission = Admission.objects.using(db).filter(pk=data["admission"], status__in=OPEN).exclude(status=Admission.STATUS_ASKED).first()
        if admission is None:
            raise IPDError("The stay is not admitted or requested.")
    else:
        appointment = Appointment.objects.using(db).filter(pk=data.get("appointment")).first()
        if appointment is None:
            raise IPDError("Choose the stay or the visit.")
    service = BillingService.objects.using(db).filter(pk=data.get("service"), is_active=True).first() if data.get("service") else None
    name = (data.get("procedure_name") or (service.name if service else "")).strip()
    if not name:
        raise IPDError("Name the procedure.")
    if not data.get("scheduled_at") or not data.get("surgeon"):
        raise IPDError("Give the time and the surgeon.")
    room = Room.objects.using(db).filter(pk=data.get("room")).first() if data.get("room") else None
    checklist = {item: False for item in ipd_settings(hospital_id).get("pre_op_checklist") or []}
    return Procedure.objects.using(db).create(
        admission=admission, appointment=appointment, room=room, service=service, procedure_name=name[:255], scheduled_at=data["scheduled_at"],
        surgeon_id=data["surgeon"], anaesthetist_id=data.get("anaesthetist") or None, anaesthesia_type=data.get("anaesthesia_type") or "",
        team=data.get("team") or [], pre_op_checklist=checklist)


PROCEDURE_TEXT = ("findings", "procedure_notes", "complications", "post_op_instructions")


def update_procedure(db, procedure, data, user_id):
    """Tick the checklist, write the notes, and move the procedure on: start (every checklist item ticked), finish (charged on its bill), or cancel."""
    if procedure.status in (Procedure.STATUS_DONE, Procedure.STATUS_CANCELLED) and data.get("action"):
        raise IPDError("This procedure is closed.")
    if "pre_op_checklist" in data:
        procedure.pre_op_checklist = {**procedure.pre_op_checklist, **{k: bool(v) for k, v in (data["pre_op_checklist"] or {}).items()}}
    for field in PROCEDURE_TEXT:
        if field in data:
            setattr(procedure, field, data[field] or "")
    for field in ("implants", "team"):
        if field in data:
            setattr(procedure, field, data[field] or [])
    if "blood_loss_ml" in data:
        procedure.blood_loss_ml = data["blood_loss_ml"] or None
    if "anaesthesia_type" in data:
        procedure.anaesthesia_type = data["anaesthesia_type"] or ""
    action, now = data.get("action"), timezone.now()
    if action == "start":
        if procedure.status != Procedure.STATUS_SCHEDULED:
            raise IPDError("Only a scheduled procedure can start.")
        if not all(procedure.pre_op_checklist.values()):
            raise IPDError("Tick every item of the pre-op checklist first.")
        procedure.status, procedure.started_at = Procedure.STATUS_IN_PROGRESS, now
    elif action == "finish":
        if procedure.status != Procedure.STATUS_IN_PROGRESS:
            raise IPDError("Only a procedure in progress can finish.")
        procedure.status, procedure.ended_at = Procedure.STATUS_DONE, now
    elif action == "cancel":
        procedure.status = Procedure.STATUS_CANCELLED
    elif action:
        raise IPDError("Unknown action.")
    procedure.save(using=db)
    if action == "finish":
        record_event(db, procedure.patient.pk, HospitalEvent.TYPE_PROCEDURE, created_by_id=user_id)
        charges.charge_procedure(db, procedure, user_id)
    return procedure


# ── insurance ──

INSURANCE_TEXT = (("insurer", 100), ("tpa", 100), ("policy_number", 50), ("member_id", 50), ("policy_holder", 100), ("relation", 20),
                  ("pre_auth_number", 50), ("remarks", 255))


def save_insurance(db, admission, data, user_id):
    """The insurance a stay is admitted under (one row per stay): created on first save, then updated as the pre-authorisation moves on."""
    from decimal import Decimal, InvalidOperation

    from django.utils.dateparse import parse_date

    from apps.ipd.models import AdmissionInsurance

    if admission.status == Admission.STATUS_CANCELLED:
        raise IPDError("This stay was cancelled.")
    row = AdmissionInsurance.objects.using(db).filter(admission=admission).first() or AdmissionInsurance(admission=admission)
    for field, size in INSURANCE_TEXT:
        if field in data:
            setattr(row, field, str(data[field] or "").strip()[:size])
    if not row.insurer or not row.policy_number:
        raise IPDError("Give the insurer and the policy number.")
    if "mode" in data:
        if data["mode"] not in dict(AdmissionInsurance.MODE_CHOICES):
            raise IPDError("Choose cashless or reimbursement.")
        row.mode = data["mode"]
    if "pre_auth_status" in data:
        if data["pre_auth_status"] not in dict(AdmissionInsurance.STATUS_CHOICES):
            raise IPDError("Unknown pre-authorisation status.")
        row.pre_auth_status = data["pre_auth_status"]
    if "valid_till" in data:
        row.valid_till = parse_date(str(data["valid_till"] or "")) if data["valid_till"] else None
    for field in ("requested_amount", "approved_amount"):
        if field in data:
            try:
                value = Decimal(str(data[field])) if data[field] not in (None, "") else None
            except InvalidOperation:
                raise IPDError("Amounts must be numbers.")
            if value is not None and value < 0:
                raise IPDError("Amounts cannot be negative.")
            setattr(row, field, value)
    if row.pre_auth_status in (AdmissionInsurance.STATUS_APPROVED, AdmissionInsurance.STATUS_PARTIAL) and row.approved_amount is None:
        raise IPDError("Give the approved amount.")
    if row.pre_auth_status == AdmissionInsurance.STATUS_REJECTED:
        row.approved_amount = None
    row.recorded_by_id = user_id
    row.save(using=db)
    return row
