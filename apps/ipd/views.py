"""apps/ipd/views.py — /api/v1/ipd/: beds, stays, ward work (notes, readings, medicine chart, issues), procedures, discharge, and the IPD setup.

Every endpoint needs the licence's IPD (RequireIPD). Who may do what: the doctor asks for a stay, orders medicines, writes doctor's notes, starts the
discharge and signs the summary; the front desk admits, gives beds, cancels and completes the discharge; nurses write nursing notes and handovers,
record readings, chart doses and receive issued medicines; the hospital admin sets up beds, the medicine catalogue and the IPD rules."""
import re
from datetime import datetime

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.views import APIView

from apps.billing.services import BillingError
from apps.hospital_patients.models import HospitalPatient, Vitals
from apps.hospital_setup.models import Bed, BranchDepartment, OptionList, Room, StaffUser
from apps.ipd import charges, services
from apps.ipd.models import (Admission, AdmissionInsurance, DischargeSummary, IPDNote, MedicationDose, MedicationOrder, MedicineIssue,
                             Procedure)
from apps.ipd.services import IPDError
from core.api.idempotency import OnceOnly
from core.api.permissions import IsHospitalStaff, RequireIPD, _acts_as
from core.api.response import created, error, not_found, success


def roles(*keys):
    """A permission: the user acts as one of these roles (the hospital admin always may)."""
    class Roles(BasePermission):
        message = "You do not have permission for this IPD action."

        def has_permission(self, request, view):
            return _acts_as(request.user, *keys, "hospital_admin")
    return Roles


DOCTOR, NURSE, DESK = roles("doctor"), roles("nurse"), roles("front_desk")
CLINICAL, WARD, DESK_OR_WARD = roles("doctor", "nurse"), roles("nurse", "front_desk"), roles("doctor", "nurse", "front_desk")
ADMIN = roles()


class IPDView(OnceOnly, APIView):
    """Signed-in hospital staff of a hospital whose licence includes IPD; `write` lists who may POST / PATCH / PUT / DELETE. A user group granted
    the "ipd" module may read every IPD screen, but its writes still need the role (in_module honours grant_opens_writes). A change sent twice is
    made once (OnceOnly), and every change that goes through is written to the audit log."""
    write = (DESK_OR_WARD,)
    grant_opens_writes = False

    def get_permissions(self):
        base = [IsAuthenticated(), RequireIPD(), IsHospitalStaff()]
        return base if self.request.method == "GET" else base + [p() for p in self.write]

    def handle_exception(self, exc):
        if isinstance(exc, (IPDError, BillingError)):
            return error(str(exc))
        return super().handle_exception(exc)

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        if request.method not in ("GET", "HEAD", "OPTIONS") and response.status_code < 400 and not self.repeated:
            self._audit(request, kwargs)
        return response

    def _audit(self, request, kwargs):
        """Every IPD change that went through: who, what (the screen and the action), on which record, and which fields were sent (not their values).
        A change on a stay names its patient."""
        from apps.hospital_setup.compliance_services import log_action
        db = getattr(request, "hospital_db", None)
        if not db:
            return
        name = re.sub(r"(?<!^)(?=[A-Z])", "_", type(self).__name__.removesuffix("View")).lower()     # in_module keeps the view's own name
        pk = kwargs.get("pk") or ""
        patient = None
        if pk and "/admissions/" in request.path:
            patient = Admission.objects.using(db).filter(pk=pk).values_list("patient_id", flat=True).first()
        data = request.data if hasattr(request.data, "keys") else {}
        meta = {"path": request.path, "method": request.method, "fields": sorted(str(k) for k in data.keys())[:40]}
        if kwargs.get("action"):
            meta["action"] = kwargs["action"]
        log_action(request, db, action=f"ipd.{name}.{kwargs.get('action') or request.method.lower()}", resource_type="IPD",
                   resource_id=pk, patient_id=patient, metadata=meta)


def _when(value):
    return value.isoformat() if value else None


# A staff member's name lives on their login in the shared database: one query each. Lists name the same few people many times
# (every note, dose, reading), so names are kept for a minute here instead of being read again for every row.
_NAMES = {}
_NAME_SECONDS = 60


def _ask_row(stay, ask):
    """Who at the desk asked the doctor, by name (the login's name; kept text when the person is gone)."""
    if not ask:
        return None
    who = StaffUser.objects.using(stay._state.db).filter(pk=ask.get("asked_by_id")).first() if ask.get("asked_by_id") else None
    return {**ask, "asked_by": (_staff_name(who) if who else "") or ask.get("asked_by", "")}


def _staff_name(staff):
    if not staff:
        return ""
    import time
    key, now = str(staff.user_id), time.monotonic()
    hit = _NAMES.get(key)
    if hit and now - hit[1] < _NAME_SECONDS:
        return hit[0]
    name = staff.get_full_name()
    _NAMES[key] = (name, now)
    return name


def _patient_rows(patients):
    """{patient pk: {name, uhid, gender, date_of_birth}} for many patients with one look-up of the shared records."""
    patients = [p for p in patients if p is not None]
    if not patients:
        return {}
    patients[0].get_patient_details(batch=patients[1:])
    out = {}
    for p in patients:
        d = p.get_patient_details()
        dob = d.get("date_of_birth")
        out[p.pk] = {"patient_id": p.pk, "name": d.get("full_name") or "-", "uhid": p.uhid, "gender": d.get("gender") or "",
                     "date_of_birth": dob.isoformat() if hasattr(dob, "isoformat") else dob, "mobile": d.get("mobile") or ""}
    return out


def _bed_row(bed):
    return {"bed_id": bed.pk, "bed_number": bed.bed_number, "label": services.bed_label(bed), "room_id": bed.room_id, "room": bed.room.name,
            "room_type_id": bed.room.room_type_id, "room_type": bed.room.room_type.name, "floor": bed.room.floor.name, "status": bed.status, "is_active": bed.is_active}


# What the desk still has to ask an emergency patient (or their family) once they are admitted
TO_COMPLETE = (("mobile", "mobile number"), ("date_of_birth", "date of birth"), ("gender", "sex"))


def _new_patient_row(a):
    """The patient of an emergency request who is not registered yet, as the doctor gave them."""
    n = a.new_patient or {}
    return {"patient_id": None, "name": n.get("full_name") or "Unknown", "uhid": "", "gender": n.get("gender") or "", "date_of_birth": None,
            "age_years": n.get("age_years"), "mobile": n.get("mobile") or "", "not_registered": True}


def admission_row(a, patients=None):
    if a.patient_id is None:
        patient = _new_patient_row(a)
    else:
        patient = (patients or {}).get(a.patient_id) or _patient_rows([a.patient])[a.patient_id]
    to_complete = []
    details = a.details or {}
    if a.admission_type == services.EMERGENCY and a.patient_id is not None and a.status in services.OPEN:
        to_complete = [label for key, label in TO_COMPLETE if not patient.get(key)]
    if details.get("guardian_missing") and a.status in services.OPEN:
        to_complete.append("guardian (the child came without one)")
    return {
        "admission_id": a.pk, "admission_number": a.admission_number, "status": a.status, "status_label": a.get_status_display(), "awaiting_bed": a.status == Admission.STATUS_ADMITTED and not a.bed_id,
        "patient": patient, "new_patient": a.new_patient or {}, "to_complete": to_complete, "details": details,
        "mlc_number": (details.get("mlc") or {}).get("number", ""), "triage": details.get("triage", ""), "ask": _ask_row(a, details.get("ask")),
        "bed_held_until": details.get("bed_held_until") if a.status in services.NOT_IN_YET else None, "referral": a.referral or {},
        "branch_department_id": a.branch_department_id, "department": a.branch_department.department.name, "branch_id": a.branch_department.branch_id,
        "attending_doctor_id": a.attending_doctor_id, "attending_doctor": _staff_name(a.attending_doctor), "requested_by": _staff_name(a.requested_by),
        "bed": _bed_row(a.bed) if a.bed_id else None, "admission_type": a.admission_type, "admission_source": a.admission_source, "reason": a.reason,
        "is_mlc": a.is_mlc, "attendant_name": a.attendant_name, "attendant_phone": a.attendant_phone,
        "expected_discharge_date": a.expected_discharge_date.isoformat() if a.expected_discharge_date else None,
        "is_readmission": a.previous_admission_id is not None, "previous_admission_id": a.previous_admission_id, "source_appointment_id": a.source_appointment_id,
        "requested_at": _when(a.created_at), "admitted_at": _when(a.admitted_at), "discharged_at": _when(a.discharged_at),
        "discharge_type": a.discharge_type, "cancel_reason": a.cancel_reason, "cancel_note": a.cancel_note,
    }


def _admissions(db):
    return Admission.objects.using(db).select_related("patient", "branch_department__department", "attending_doctor", "requested_by", "bed__room__floor", "bed__room__room_type")


BED_BRANCH, ROOM_BRANCH, STAY_BRANCH = "room__floor__branch_id", "floor__branch_id", "admission__branch_department__branch_id"


def _in_branch(request, rows, path="branch_department__branch_id"):
    """Only the rows of the user's own branch: a stay, note, bed or procedure of another branch reads as not found. The hospital admin, and a user
    with no branch, see every branch."""
    branch = getattr(request.user, "branch_id", None)
    if not branch or _acts_as(request.user, "hospital_admin"):
        return rows
    return rows.filter(**{path: branch})


def _admission(request, pk, lock=False):
    return _in_branch(request, _admissions(request.hospital_db)).filter(pk=pk).first()


def _note_row(n):
    return {"ipd_note_id": n.pk, "note_type": n.note_type, "note_type_label": n.get_note_type_display(), "text": n.text, "written_by": _staff_name(n.written_by),
            "written_by_id": n.written_by_id, "written_at": _when(n.written_at), "status": n.status, "error_reason": n.error_reason,
            "sections": [{"key": k, "label": label, "text": n.sections[k]} for k, label in IPDNote.ADMISSION_SECTIONS if n.sections.get(k)]}


def _vitals_row(v):
    from apps.documents.lib_vitals import bmi
    return {"vitals_id": v.pk, "recorded_at": _when(v.recorded_at), "recorded_by": _staff_name(v.recorded_by), "values": v.values, "nurse_notes": v.nurse_notes,
            "bmi": bmi(v), "status": v.status, "error_reason": v.error_reason}


def _order_row(o):
    return {"medication_order_id": o.pk, "medicine_id": o.medicine_id, "drug_name": o.drug_name, "generic_name": o.generic_name, "dosage": o.dosage,
            "frequency": o.frequency, "frequency_label": o.get_frequency_display(), "route": o.route, "instructions": o.instructions, "status": o.status,
            "start_at": _when(o.start_at), "stop_at": _when(o.stop_at), "ordered_by": _staff_name(o.ordered_by), "stop_reason": o.stop_reason}


def _dose_row(d, missed_after):
    late = d.status == MedicationDose.STATUS_DUE and timezone.now() > d.due_at + missed_after
    return {"medication_dose_id": d.pk, "order_id": d.order_id, "due_at": _when(d.due_at), "status": d.status, "overdue": late,
            "given_at": _when(d.given_at), "given_by": _staff_name(d.given_by), "skip_reason": d.skip_reason, "note": d.note}


def _issue_row(i, billed):
    return {"medicine_issue_id": i.pk, "medicine_id": i.medicine_id, "medicine": i.medicine.name, "quantity": i.quantity, "order_id": i.order_id,
            "issued_by": _staff_name(i.issued_by), "issued_at": _when(i.issued_at), "billed": f"{charges.ISSUE}{i.pk}" in billed}


def _issue_rows(db, issues):
    billed = charges.billed_sources(db, [f"{charges.ISSUE}{i.pk}" for i in issues])
    return [_issue_row(i, billed) for i in issues]


PROCEDURE_RELATED = ("admission__patient", "appointment__patient", "room", "surgeon", "anaesthetist")


def procedure_rows(db, procedures):
    procedures = list(procedures)
    patients = _patient_rows([p.patient for p in procedures])
    billed = charges.billed_sources(db, [f"{charges.PROCEDURE}{p.pk}" for p in procedures])
    return [procedure_row(p, patients, billed) for p in procedures]


def procedure_row(p, patients, billed):
    return {"procedure_id": p.pk, "visit_type": "IP" if p.is_inpatient else "OP", "patient": patients.get(p.patient.pk), "admission_id": p.admission_id,
            "appointment_id": p.appointment_id, "room_id": p.room_id, "room": p.room.name if p.room_id else "", "service_id": p.service_id,
            "procedure_name": p.procedure_name, "procedure_code": p.service.code if p.service_id else "", "status": p.status, "status_label": p.get_status_display(),
            "scheduled_at": _when(p.scheduled_at), "started_at": _when(p.started_at), "ended_at": _when(p.ended_at), "surgeon_id": p.surgeon_id,
            "surgeon": _staff_name(p.surgeon), "anaesthetist_id": p.anaesthetist_id, "anaesthetist": _staff_name(p.anaesthetist), "team": p.team,
            "anaesthesia_type": p.anaesthesia_type, "pre_op_checklist": p.pre_op_checklist, "findings": p.findings, "procedure_notes": p.procedure_notes,
            "complications": p.complications, "implants": p.implants, "blood_loss_ml": p.blood_loss_ml, "post_op_instructions": p.post_op_instructions,
            "billed": f"{charges.PROCEDURE}{p.pk}" in billed}


def summary_row(s):
    content = s.content or {}
    return {"discharge_summary_id": s.pk, "is_signed": s.is_signed, "sections": s.sections, "content": content, "template": content.get("template"),
            "suggested_diagnoses": content.get("suggested_diagnoses") or [], "suggesting": bool(content.get("suggesting")),
            "suggest_error": content.get("suggest_error") or "", "generating": any(x.get("state") == "generating" for x in s.sections or []),
            "follow_up_in_days": s.follow_up_in_days, "signed_by": _staff_name(s.signed_by), "signed_at": _when(s.signed_at)}


def insurance_row(i):
    if i is None:
        return None
    return {"admission_insurance_id": i.pk, "mode": i.mode, "mode_label": i.get_mode_display(), "insurer": i.insurer, "tpa": i.tpa,
            "policy_number": i.policy_number, "member_id": i.member_id, "policy_holder": i.policy_holder, "relation": i.relation,
            "valid_till": i.valid_till.isoformat() if i.valid_till else None, "pre_auth_number": i.pre_auth_number, "pre_auth_status": i.pre_auth_status,
            "pre_auth_status_label": i.get_pre_auth_status_display(), "requested_amount": str(i.requested_amount) if i.requested_amount is not None else None,
            "approved_amount": str(i.approved_amount) if i.approved_amount is not None else None, "remarks": i.remarks,
            "recorded_by": _staff_name(i.recorded_by), "updated_at": _when(i.updated_at)}


# ── setup lists and rules ──

class OptionsView(IPDView):
    """GET /ipd/options/ — the IPD dropdown lists and the rules the screens need (dose times, pre-op checklist, frequencies, routes)."""

    def get(self, request):
        from apps.opd.models import Prescription
        db = request.hospital_db
        services.ensure_lists(db)
        lists = {}
        for row in OptionList.objects.using(db).filter(list_type__in=[*OptionList.IPD_DEFAULTS, OptionList.LIST_PAYMENT_MODE], is_active=True):
            lists.setdefault(row.list_type, []).append({"value": row.value, "label": row.label})
        settings = services.ipd_settings(request.user.hospital_id)
        from apps.billing.models import BillingService
        from apps.hospital_setup.models import RoomType
        from apps.hospital_setup.rbac import role_q
        from apps.hospital_setup.staff_services import attach_logins
        # names are on the logins (shared database), so load them in one query and sort here
        staff = lambda role: sorted(({"staff_id": s.pk, "name": s.get_full_name()}
                                     for s in attach_logins(StaffUser.objects.using(db).filter(role_q(role), is_active=True))),
                                    key=lambda row: row["name"].lower())
        places = BranchDepartment.objects.using(db).filter(is_active=True, department__is_active=True).select_related("branch", "department")
        # where each doctor works (branch, department), so a screen lists only the doctors of the chosen department
        from apps.hospital_setup.models import StaffBranchAssignment
        # (a doctor's department is on their staff record; an assignment may name another department at that branch)
        own_department = dict(StaffUser.objects.using(db).filter(role_q("doctor")).values_list("pk", "department_id"))
        works_at = {}
        for staff_id, branch_id, department_id in StaffBranchAssignment.objects.using(db).values_list("staff_id", "branch_id", "department_id"):
            works_at.setdefault(staff_id, []).append([branch_id, department_id or own_department.get(staff_id)])
        return success(data={
            "departments": [{"branch_department_id": p.pk, "name": p.department.name, "department_id": p.department_id, "branch_id": p.branch_id,
                             "branch": p.branch.name} for p in places],
            "doctors": [{**d, "places": works_at.get(d["staff_id"], [])} for d in staff("doctor")], "nurses": staff("nurse"),
            "rooms": [{"room_id": r.pk, "name": r.name, "room_type_id": r.room_type_id, "room_type": r.room_type.name, "floor": r.floor.name,
                       "branch_id": r.floor.branch_id} for r in Room.objects.using(db).filter(is_active=True).select_related("floor", "room_type")],
            "room_types": [{"room_type_id": t.pk, "name": t.name, "bed_charge_id": t.bed_charge_id}
                           for t in RoomType.objects.using(db).filter(is_active=True)],
            "services": [{"service_id": s.pk, "name": s.name, "unit_price": str(s.unit_price)}
                         for s in BillingService.objects.using(db).filter(is_active=True, form="", package_uses=0)],
            "lists": lists, "settings": settings, "frequencies": [{"value": v, "label": l} for v, l in Prescription.FREQUENCY_CHOICES],
            "routes": [{"value": v, "label": l} for v, l in Prescription.ROUTE_CHOICES],
            "discharge_types": [{"value": v, "label": l} for v, l in Admission.DISCHARGE_CHOICES],
            "anaesthesia_types": [{"value": v, "label": l} for v, l in Procedure.ANAESTHESIA_CHOICES],
            "note_types": [{"value": v, "label": l} for v, l in IPDNote.TYPE_CHOICES],
            "admission_note_sections": [{"key": k, "label": l} for k, l in IPDNote.ADMISSION_SECTIONS],
            "summary_sources": [{"value": v, "label": l} for v, l in services.SUMMARY_SOURCES],
            "forms": [{"value": v, "label": l} for v, l in BillingService.FORM_CHOICES],
            "insurance_modes": [{"value": v, "label": l} for v, l in AdmissionInsurance.MODE_CHOICES],
            "pre_auth_statuses": [{"value": v, "label": l} for v, l in AdmissionInsurance.STATUS_CHOICES],
        })


class SettingsView(IPDView):
    """GET / PATCH /ipd/settings/ — the hospital's IPD rules (HospitalParameters.ipd_settings). PATCH sends the keys to change; admin only."""
    write = (ADMIN,)
    KEYS = ("bed_day", "discharge_cutoff", "deposit", "daily_charges", "dose_times", "missed_dose_after_minutes", "pre_op_checklist", "readmission_days",
            "discharge_templates", "reservation_hours", "partial_deposit", "icu_room_types", "isolation_room_types", "discount_limit_pct")

    def get(self, request):
        return success(data=services.ipd_settings(request.user.hospital_id))

    def patch(self, request):
        from apps.hospital_master.models import HospitalParameters
        params = HospitalParameters.objects.using("default").filter(hospital_id=request.user.hospital_id).first()
        if params is None:
            return not_found("Hospital settings not found.")
        changes = {k: v for k, v in request.data.items() if k in self.KEYS}
        if "bed_day" in changes and changes["bed_day"] not in ("midnight", "24h"):
            return error("Bed-day must be 'midnight' or '24h'.")
        if "discharge_templates" in changes:
            changes["discharge_templates"] = services.clean_templates(changes["discharge_templates"])
        try:
            if "reservation_hours" in changes:
                changes["reservation_hours"] = max(1, min(int(changes["reservation_hours"]), 24 * 14))
            if "discount_limit_pct" in changes:
                changes["discount_limit_pct"] = max(0, min(int(changes["discount_limit_pct"]), 100))
            for key in ("icu_room_types", "isolation_room_types"):
                if key in changes:
                    changes[key] = sorted({int(x) for x in changes[key] or []})
        except (TypeError, ValueError):
            return error("Check the numbers: reservation hours and discount limit are whole numbers, room types are a list.")
        if "partial_deposit" in changes:
            changes["partial_deposit"] = bool(changes["partial_deposit"])
        if "pre_op_checklist" in changes:
            changes["pre_op_checklist"] = [str(x).strip()[:80] for x in changes["pre_op_checklist"] or [] if str(x).strip()]
        params.ipd_settings = {**services.ipd_settings(request.user.hospital_id), **changes}
        params.save(using="default", update_fields=["ipd_settings"])
        return success(data=params.ipd_settings, message="IPD settings saved.")


# ── beds ──

class BedListView(IPDView):
    """GET /ipd/beds/?branch= — the bed board: every bed with its state and the stay in it. POST {room, bed_number} — add a bed (admin; counted in
    the licence's beds)."""
    write = (ADMIN,)

    def get(self, request):
        db = request.hospital_db
        beds = _in_branch(request, Bed.objects.using(db), BED_BRANCH).select_related("room__floor", "room__room_type").order_by("room__floor__level", "room__name", "bed_number")
        branch = request.query_params.get("branch") or None
        if branch:
            beds = beds.filter(room__floor__branch_id=branch)
        if request.query_params.get("include_inactive") != "1":
            beds = beds.filter(is_active=True)
        services.release_expired_holds(db)
        settings = services.ipd_settings(request.user.hospital_id)
        icu, isolation = set(settings.get("icu_room_types") or []), set(settings.get("isolation_room_types") or [])
        stays = {a.bed_id: a for a in _admissions(db).filter(bed__in=list(beds))}
        patients = _patient_rows([a.patient for a in stays.values()])
        rows = []
        for bed in beds:
            stay = stays.get(bed.pk)
            row = _bed_row(bed)
            row["is_icu"], row["is_isolation"] = bed.room.room_type_id in icu, bed.room.room_type_id in isolation
            row["occupancy"] = ("reserved" if stay.status in services.NOT_IN_YET else "occupied") if stay else (
                "free" if bed.status == Bed.STATUS_AVAILABLE and bed.is_active else bed.get_status_display().lower())
            row["admission"] = {"admission_id": stay.pk, "admission_number": stay.admission_number, "status": stay.status, "patient": patients.get(stay.patient_id),
                                "attending_doctor": _staff_name(stay.attending_doctor), "since": _when(stay.admitted_at)} if stay else None
            rows.append(row)
        counts = {k: sum(1 for r in rows if r["occupancy"] == k) for k in ("free", "occupied", "reserved", "cleaning", "blocked")}
        return success(data={"beds": rows, "counts": counts})

    def post(self, request):
        from apps.hospital_master.models import Hospital
        from apps.hospital_master.services import LimitCheckFailed, check_limit
        db = request.hospital_db
        room = _in_branch(request, Room.objects.using(db), ROOM_BRANCH).filter(pk=request.data.get("room"), is_active=True).first()
        number = (request.data.get("bed_number") or "").strip()
        if room is None or not number:
            return error("Choose the ward and give the bed number.")
        if Bed.objects.using(db).filter(room=room, bed_number=number).exists():
            return error("This ward already has that bed number.")
        hospital = Hospital.objects.using("default").get(pk=request.user.hospital_id)
        try:
            check_limit(hospital, db, "beds")
        except LimitCheckFailed as exc:
            return error(exc.message, status=exc.status)
        bed = Bed.objects.using(db).create(room=room, bed_number=number[:20])
        bed = Bed.objects.using(db).select_related("room__floor", "room__room_type").get(pk=bed.pk)
        return created(data=_bed_row(bed), message="Bed added.")


class BedDetailView(IPDView):
    """PATCH /ipd/beds/<id>/ — {status} (AV cleaned, CL cleaning, BL blocked; nurses and front desk), {bed_number, is_active} (admin)."""

    def patch(self, request, pk):
        from apps.hospital_master.models import Hospital
        from apps.hospital_master.services import LimitCheckFailed, check_limit
        db = request.hospital_db
        with transaction.atomic(using=db):
            bed = _in_branch(request, Bed.objects.using(db), BED_BRANCH).select_for_update(of=("self",)).select_related("room__floor", "room__room_type").filter(pk=pk).first()
            if bed is None:
                return not_found("Bed not found.")
            if "status" in request.data:
                services.set_bed_status(db, bed, request.data["status"])
            if "bed_number" in request.data or "is_active" in request.data:
                if not ADMIN().has_permission(request, self):
                    return error("Only the hospital admin changes beds.", status=403)
                if "is_active" in request.data:
                    active = bool(request.data["is_active"])
                    if not active and Admission.objects.using(db).filter(bed=bed).exists():
                        return error("A bed with a patient in it cannot be switched off.")
                    if active and not bed.is_active:
                        try:
                            check_limit(Hospital.objects.using("default").get(pk=request.user.hospital_id), db, "beds")
                        except LimitCheckFailed as exc:
                            return error(exc.message, status=exc.status)
                    bed.is_active = active
                if (request.data.get("bed_number") or "").strip():
                    bed.bed_number = request.data["bed_number"].strip()[:20]
                bed.save(using=db)
        return success(data=_bed_row(bed), message="Bed updated.")


class WardListView(IPDView):
    """GET /ipd/wards/ — the rooms that have beds, with their beds' counts and the nurses on them now. POST {room, nurse, day_of_week, start_time,
    end_time} — put a nurse on a ward for a shift (admin; a room block in the nurse's schedule). DELETE ?block= — remove a shift."""
    write = (ADMIN,)

    def get(self, request):
        from apps.hospital_setup.room_utils import block_json, room_blocks, ward_nurses
        db = request.hospital_db
        now = timezone.localtime()
        from collections import Counter
        from apps.hospital_setup.rbac import role_q
        rooms = list(_in_branch(request, Room.objects.using(db), ROOM_BRANCH).filter(r_beds__isnull=False, is_active=True).distinct()
                     .select_related("floor", "room_type"))
        # the counts and the nurse list once for all rooms, not once per room
        beds_in = Counter(Bed.objects.using(db).filter(room__in=rooms, is_active=True).values_list("room_id", flat=True))
        busy_in = Counter(Admission.objects.using(db).filter(bed__room__in=rooms, bed__is_active=True).values_list("bed__room_id", flat=True))
        nurse_ids = set(StaffUser.objects.using(db).filter(role_q("nurse")).values_list("pk", flat=True))
        out = []
        for room in rooms:
            blocks = room_blocks(db, room_id=room.pk)
            out.append({"room_id": room.pk, "name": room.name, "room_type_id": room.room_type_id, "room_type": room.room_type.name, "floor": room.floor.name,
                        "branch_id": room.floor.branch_id, "beds": beds_in[room.pk], "occupied": busy_in[room.pk], "nurses_now": [{"staff_id": n.pk, "name": _staff_name(n)} for n in ward_nurses(db, room.pk, now)],
                        "shifts": [block_json(db, b) for b in blocks if b["doctor_id"] in nurse_ids]})
        return success(data=out)

    def post(self, request):
        from apps.hospital_setup.rbac import role_q
        from apps.hospital_setup.room_utils import as_time, block_json, save_block
        db = request.hospital_db
        room = _in_branch(request, Room.objects.using(db), ROOM_BRANCH).select_related("floor").filter(pk=request.data.get("room"), r_beds__isnull=False).distinct().first()
        nurse = StaffUser.objects.using(db).filter(role_q("nurse"), pk=request.data.get("nurse"), is_active=True).first()
        if room is None or nurse is None:
            return error("Choose the ward and the nurse.")
        try:
            day, start, end = int(request.data.get("day_of_week")), as_time(request.data.get("start_time")), as_time(request.data.get("end_time"))
        except (TypeError, ValueError):
            return error("Give the day and the shift's start and end.")
        if start == end:
            return error("The shift needs a start and an end.")
        block = save_block(db, room, nurse, day, start, end)
        if block is None:
            return error("The nurse does not work at this ward's branch.")
        return created(data=block_json(db, block), message="Shift saved.")

    def delete(self, request):
        from apps.hospital_setup.room_utils import remove_block
        remove_block(request.hospital_db, request.query_params.get("block"))
        return success(message="Shift removed.")


# ── stays ──

class AdmissionListView(IPDView):
    """GET /ipd/admissions/?status=open|RQ|AD|AC|DI|DC|CN&doctor=me&ward=mine&q= — stays. POST — the doctor asks for a stay: {patient,
    branch_department, admission_type, admission_source, reason, source_appointment?, attending_doctor?, is_mlc?, attendant_name?, attendant_phone?,
    expected_discharge_date?, referral?}."""
    write = (DOCTOR,)

    def get(self, request):
        db = request.hospital_db
        stays = _admissions(db)
        status = request.query_params.get("status") or "open"
        stays = stays.filter(status__in=services.OPEN) if status == "open" else stays.filter(status__in=status.split(","))
        if request.query_params.get("doctor") == "me":
            stays = stays.filter(attending_doctor_id=request.user.pk)
        if request.query_params.get("ward") == "mine":
            from apps.hospital_setup.room_utils import nurse_wards
            wards = nurse_wards(db, request.user.pk, timezone.localtime())
            if wards is not None:
                stays = stays.filter(bed__room__in=wards)
        stays = _in_branch(request, stays)
        q = (request.query_params.get("q") or "").strip()
        if q:
            stays = stays.filter(admission_number__icontains=q) | stays.filter(patient__uhid__icontains=q)
        services.release_expired_holds(db)
        stays = list(stays.order_by("-created_at")[:200])
        rank = {"R": 0, "A": 1, "G": 2}
        stays.sort(key=lambda a: (a.status != Admission.STATUS_ASKED, rank.get((a.details or {}).get("triage"), 3)))    # asks first, reds first
        patients = _patient_rows([a.patient for a in stays])
        return success(data=[admission_row(a, patients) for a in stays])

    def post(self, request):
        db = request.hospital_db
        patient = HospitalPatient.objects.using(db).filter(pk=request.data.get("patient")).first() if request.data.get("patient") else None
        place = _in_branch(request, BranchDepartment.objects.using(db), "branch_id").filter(pk=request.data.get("branch_department"), is_active=True).first()
        if place is None:
            return error("Choose the department.")
        if patient is None and not request.data.get("new_patient"):
            return error("Choose the patient, or for an emergency give what you know of them.")
        with transaction.atomic(using=db):
            stay = services.request_admission(db, request.user.hospital_id, patient=patient, branch_department=place, requested_by_id=request.user.pk,
                                              data=request.data)
        return created(data=admission_row(_admission(request, stay.pk)), message="Admission requested.")


class AdmissionDetailView(IPDView):
    """GET /ipd/admissions/<id>/ — the stay with its moves, its bill and its summary state."""

    def get(self, request, pk):
        db = request.hospital_db
        stay = _admission(request, pk)
        if stay is None:
            return not_found("Stay not found.")
        moves = [{"movement_type": m.movement_type, "label": m.get_movement_type_display(), "to_bed": services.bed_label(m.to_bed) if m.to_bed_id else "",
                  "to_department": m.to_department.department.name if m.to_department_id else "", "moved_by": _staff_name(m.moved_by),
                  "moved_at": _when(m.moved_at), "notes": m.notes}
                 for m in stay.ad_movements.using(db).select_related("to_bed__room", "to_department__department", "moved_by")]
        summary = DischargeSummary.objects.using(db).filter(admission=stay).first()
        return success(data={**admission_row(stay), "movements": moves, "bill": charges.bill_summary(charges.stay_invoice(db, stay, create=False), db),
                             "summary_status": None if summary is None else ("signed" if summary.is_signed else "draft"),
                             "deposit_asked": str(charges.deposit_asked(services.ipd_settings(request.user.hospital_id), stay.bed)) if stay.bed_id else None})


class _StayAction(IPDView):
    """A POST on one stay inside a transaction; subclasses implement act(request, db, stay) and return (stay, message)."""

    def post(self, request, pk):
        db = request.hospital_db
        stay = _in_branch(request, Admission.objects.using(db)).filter(pk=pk).first()
        if stay is None:
            return not_found("Stay not found.")
        with transaction.atomic(using=db):
            result, message = self.act(request, db, stay)
        if isinstance(result, dict):
            return success(data=result, message=message)
        return success(data=admission_row(_admission(request, stay.pk)), message=message)


def _bed_from(request, db, required=True):
    bed = _in_branch(request, Bed.objects.using(db), BED_BRANCH).select_related("room__floor", "room__room_type").filter(pk=request.data.get("bed")).first() if request.data.get("bed") else None
    if bed is None and required:
        raise IPDError("Choose a bed.")
    return bed


class AskDoctorView(IPDView):
    """POST /ipd/admissions/ask/ — the front desk asks a doctor to admit an emergency arrival: {patient? | new_patient?, branch_department, doctor,
    note, triage?, arrival?, is_mlc?, mlc?, guardian_missing?, consent_exception?, attendant_name?, attendant_phone?}. The doctor completes it
    (confirm) or cancels it."""
    write = (DESK,)

    def post(self, request):
        db = request.hospital_db
        patient = HospitalPatient.objects.using(db).filter(pk=request.data.get("patient")).first() if request.data.get("patient") else None
        place = _in_branch(request, BranchDepartment.objects.using(db), "branch_id").filter(pk=request.data.get("branch_department"), is_active=True).first()
        if place is None:
            return error("Choose the department.")
        if patient is None and not request.data.get("new_patient"):
            return error("Find the patient, or give what you know of them.")
        with transaction.atomic(using=db):
            stay = services.ask_doctor(db, request.user.hospital_id, patient=patient, new_patient=request.data.get("new_patient"), branch_department=place,
                                       doctor_id=request.data.get("doctor"), asked_by=request.user, data=request.data)
        return created(data=admission_row(_admission(request, stay.pk)), message="Admission request sent to the physician.")


class ConfirmAskView(_StayAction):
    """POST /ipd/admissions/<id>/confirm/ {reason, admission_type?, attending_doctor?, is_mlc?} — the doctor turns the desk's ask into a request."""
    write = (DOCTOR,)

    def act(self, request, db, stay):
        services.confirm_ask(db, request.user.hospital_id, stay, request.user.pk, request.data)
        return None, "Admission confirmed. The patient is ready for admission."


class StayDetailsView(_StayAction):
    """POST /ipd/admissions/<id>/details/ — the stay's other details (ipd.details): any of planned_date, care_level, isolation, maternity, mlc,
    custody, attendants, consent_exception, guardian_missing, triage, arrival, death; and is_mlc."""
    write = (DESK_OR_WARD,)

    def act(self, request, db, stay):
        services.update_details(db, stay, request.data, request.user)
        return None, "Details saved."


class ReserveBedView(_StayAction):
    """POST /ipd/admissions/<id>/reserve/ {bed} — hold a bed for a requested stay; {bed: null} lets it go."""
    write = (DESK,)

    def act(self, request, db, stay):
        bed = _bed_from(request, db, required=False)
        if bed is None:
            services.release_bed_hold(db, services._lock(db, stay), "")
            return None, "Bed reservation released."
        services.reserve_bed(db, request.user.hospital_id, stay, bed, request.user.pk)
        return None, "Bed reserved."


class AdmitView(_StayAction):
    """POST /ipd/admissions/<id>/admit/ {bed?, deposit?: {amount, payment_mode, transaction_ref?}, patient?, register?} — the front desk admits a
    requested stay. An emergency request for someone not registered yet also names them: `patient` (a registered patient the desk found) or
    `register` ({full_name, gender?, date_of_birth?, mobile?}, registered now)."""
    write = (DESK,)

    def act(self, request, db, stay):
        unregistered = stay.patient_id is None
        patient = None
        if unregistered and request.data.get("patient"):
            patient = HospitalPatient.objects.using(db).filter(pk=request.data.get("patient")).first()
            if patient is None:
                raise IPDError("That patient was not found.")
        stay = services.admit(db, request.user.hospital_id, stay, request.user.pk, bed=_bed_from(request, db, required=False), deposit=request.data.get("deposit"),
                              patient=patient, register=request.data.get("register"))
        if unregistered:
            from apps.hospital_setup.compliance_services import log_action
            log_action(request, db, action="patient.register" if patient is None else "admission.patient_linked", resource_type="Patient",
                       resource_id=stay.patient_id, patient_id=stay.patient, metadata={"admission": str(stay.pk), "emergency": True})
            return None, f"Patient {'registered and ' if patient is None else ''}admitted."
        return None, "Patient admitted."


class CancelView(_StayAction):
    """POST /ipd/admissions/<id>/cancel/ {reason, note?} — cancel a stay that is not in a bed."""
    write = (roles("doctor", "front_desk"),)

    def act(self, request, db, stay):
        kept = services.cancel(db, stay, request.user.pk, request.data.get("reason"), request.data.get("note"))
        return None, "Admission cancelled." + (f" Bill {kept} keeps the deposit paid on it." if kept else "")


class BedMoveView(_StayAction):
    """POST /ipd/admissions/<id>/bed/ {bed, notes?} — give the stay its bed, or move it to another."""
    write = (WARD,)

    def act(self, request, db, stay):
        moving = stay.bed_id is not None
        bed = _bed_from(request, db)
        services.check_bed_suits(services.ipd_settings(request.user.hospital_id), stay, bed)
        services.assign_bed(db, stay, bed, request.user.pk, request.data.get("notes"))
        return None, "Bed changed." if moving else "Bed given."


class DepartmentMoveView(_StayAction):
    """POST /ipd/admissions/<id>/department/ {branch_department, attending_doctor?, notes?}."""
    write = (roles("doctor", "front_desk"),)

    def act(self, request, db, stay):
        place = _in_branch(request, BranchDepartment.objects.using(db), "branch_id").filter(pk=request.data.get("branch_department"), is_active=True).first()
        if place is None:
            raise IPDError("Choose the department.")
        services.transfer_department(db, stay, place, request.user.pk, request.data.get("attending_doctor"), request.data.get("notes"))
        return None, "Department changed."


class StartDischargeView(_StayAction):
    """POST /ipd/admissions/<id>/discharge/start/ {expected_date?} — the doctor starts the discharge; the summary is drafted."""
    write = (DOCTOR,)

    def act(self, request, db, stay):
        services.start_discharge(db, stay, request.user.pk, parse_date(request.data.get("expected_date") or "") if request.data.get("expected_date") else None,
                                     request.user.hospital_id)
        return None, "Discharge started; the summary is drafted."


class DischargeView(_StayAction):
    """POST /ipd/admissions/<id>/discharge/ {discharge_type} — the patient leaves; returns the stay and its final bill."""
    write = (roles("doctor", "front_desk"),)

    def act(self, request, db, stay):
        stay, invoice = services.complete_discharge(db, request.user.hospital_id, stay, request.user.pk, request.data.get("discharge_type"))
        return {**admission_row(_admission(request, stay.pk)), "bill": charges.bill_summary(invoice, db)}, "Patient discharged."


# ── ward work ──

def _stay_or_404(request, pk):
    stay = _in_branch(request, Admission.objects.using(request.hospital_db)).select_related("patient", "branch_department__department", "bed__room").filter(pk=pk).first()
    if stay is None:
        raise IPDError("Stay not found.")
    return stay


class NotesView(IPDView):
    """GET /ipd/admissions/<id>/notes/?type=DR|NS|HO — notes, newest first. POST {note_type, text, written_at?}: doctors write DR, nurses NS and HO."""
    write = (CLINICAL,)

    def get(self, request, pk):
        notes = _in_branch(request, IPDNote.objects.using(request.hospital_db), STAY_BRANCH).filter(admission_id=pk).select_related("written_by")
        if request.query_params.get("type"):
            notes = notes.filter(note_type__in=request.query_params["type"].split(","))
        return success(data=[_note_row(n) for n in notes])

    def post(self, request, pk):
        db = request.hospital_db
        stay = _stay_or_404(request, pk)
        kind = request.data.get("note_type")
        if kind in (IPDNote.TYPE_DOCTOR, IPDNote.TYPE_ADMISSION) and not _acts_as(request.user, "doctor"):
            return error("Admission notes and doctor's notes are written by doctors.", status=403)
        if kind in (IPDNote.TYPE_NURSING, IPDNote.TYPE_HANDOVER) and not _acts_as(request.user, "nurse"):
            return error("Nursing notes and handovers are written by nurses.", status=403)
        written_at = parse_datetime(request.data.get("written_at") or "") if request.data.get("written_at") else None
        note = services.add_note(db, stay, kind, request.data.get("text"), request.user.pk, written_at, request.data.get("sections"))
        return created(data=_note_row(IPDNote.objects.using(db).select_related("written_by").get(pk=note.pk)), message="Note saved.")


class NoteVoidView(IPDView):
    """POST /ipd/notes/<id>/void/ {reason} — mark a note entered in error (its writer or an admin)."""
    write = (CLINICAL,)

    def post(self, request, pk):
        db = request.hospital_db
        note = _in_branch(request, IPDNote.objects.using(db), STAY_BRANCH).select_related("written_by").filter(pk=pk).first()
        if note is None:
            return not_found("Note not found.")
        if note.written_by_id != request.user.pk and not _acts_as(request.user, "hospital_admin"):
            return error("Only the person who wrote the note can mark it entered in error.", status=403)
        return success(data=_note_row(services.void_note(db, note, request.data.get("reason"))), message="Note marked entered in error.")


class VitalsView(IPDView):
    """GET /ipd/admissions/<id>/vitals/ — the stay's readings, newest first. POST — one set of readings (the OPD vitals fields, extra_values, recorded_at?)."""
    write = (CLINICAL,)

    def get(self, request, pk):
        rows = _in_branch(request, Vitals.objects.using(request.hospital_db), STAY_BRANCH).filter(admission_id=pk, visit_type=Vitals.VISIT_IP).select_related("recorded_by").order_by("-recorded_at")
        return success(data=[_vitals_row(v) for v in rows])

    def post(self, request, pk):
        db = request.hospital_db
        stay = _stay_or_404(request, pk)
        data = dict(request.data)
        if data.get("recorded_at"):
            data["recorded_at"] = parse_datetime(data["recorded_at"])
        with transaction.atomic(using=db):
            row = services.record_vitals(db, request.user.hospital_id, stay, request.user.pk, data)
        return created(data=_vitals_row(Vitals.objects.using(db).select_related("recorded_by").get(pk=row.pk)), message="Readings saved.")


class VitalsVoidView(IPDView):
    """POST /ipd/vitals/<id>/void/ {reason} — mark a ward reading entered in error."""
    write = (CLINICAL,)

    def post(self, request, pk):
        db = request.hospital_db
        row = _in_branch(request, Vitals.objects.using(db), STAY_BRANCH).select_related("recorded_by").filter(pk=pk, visit_type=Vitals.VISIT_IP).first()
        reason = (request.data.get("reason") or "").strip()
        if row is None:
            return not_found("Reading not found.")
        if not reason:
            return error("Give the reason.")
        row.status, row.error_reason = Vitals.STATUS_ENTERED_IN_ERROR, reason[:255]
        row.save(using=db, update_fields=["status", "error_reason", "updated_at"])
        return success(data=_vitals_row(row), message="Reading marked entered in error.")


class OrdersView(IPDView):
    """GET /ipd/admissions/<id>/orders/ — medicine orders. POST {medicine? | drug_name, dosage, frequency, route, instructions?, start_at?, stop_at?} (doctor)."""
    write = (DOCTOR,)

    def get(self, request, pk):
        orders = _in_branch(request, MedicationOrder.objects.using(request.hospital_db), STAY_BRANCH).filter(admission_id=pk).select_related("ordered_by")
        return success(data=[_order_row(o) for o in orders])

    def post(self, request, pk):
        db = request.hospital_db
        stay = _stay_or_404(request, pk)
        data = dict(request.data)
        for key in ("start_at", "stop_at"):
            data[key] = parse_datetime(data[key]) if data.get(key) else None
        order = services.order_medicine(db, stay, data, request.user.pk)
        return created(data=_order_row(MedicationOrder.objects.using(db).select_related("ordered_by").get(pk=order.pk)), message="Medicine ordered.")


class OrderActionView(IPDView):
    """POST /ipd/orders/<id>/stop/ {reason?} (doctor) or /ipd/orders/<id>/give/ {note?} (nurse: one dose of an 'as needed' order)."""
    write = (CLINICAL,)

    def post(self, request, pk, action):
        db = request.hospital_db
        order = _in_branch(request, MedicationOrder.objects.using(db), STAY_BRANCH).select_related("ordered_by").filter(pk=pk).first()
        if order is None:
            return not_found("Order not found.")
        if action not in ("stop", "give"):
            return not_found("Unknown action.")
        with transaction.atomic(using=db):
            if action == "stop":
                if not _acts_as(request.user, "doctor"):
                    return error("Only a doctor stops a medicine.", status=403)
                services.stop_order(db, order, request.user.pk, request.data.get("reason"))
                return success(data=_order_row(order), message="Medicine stopped.")
            if not _acts_as(request.user, "nurse"):
                return error("Doses are given by nurses.", status=403)
            dose = services.give_as_needed(db, order, request.user.pk, request.data.get("note"))
        return created(data=_dose_row(dose, _missed_after(request)), message="Dose recorded.")


def _missed_after(request):
    from datetime import timedelta
    return timedelta(minutes=int(services.ipd_settings(request.user.hospital_id).get("missed_dose_after_minutes") or 60))


class ChartView(IPDView):
    """GET /ipd/admissions/<id>/chart/?date=YYYY-MM-DD — the medicine chart of a day: the orders and their doses (due doses are made first)."""

    def get(self, request, pk):
        db = request.hospital_db
        stay = _stay_or_404(request, pk)
        day = parse_date(request.query_params.get("date") or "") or timezone.localdate()
        if stay.status in services.OPEN:
            with transaction.atomic(using=db):
                services.ensure_doses(db, request.user.hospital_id, stay)
        tz = timezone.get_current_timezone()
        start = timezone.make_aware(datetime.combine(day, datetime.min.time()), tz)
        end = timezone.make_aware(datetime.combine(day, datetime.max.time()), tz)
        missed_after = _missed_after(request)
        orders = MedicationOrder.objects.using(db).filter(admission=stay).select_related("ordered_by")
        doses = MedicationDose.objects.using(db).filter(order__admission=stay, due_at__range=(start, end)).select_related("given_by")
        by_order = {}
        for d in doses:
            by_order.setdefault(d.order_id, []).append(_dose_row(d, missed_after))
        return success(data={"date": day.isoformat(), "orders": [{**_order_row(o), "doses": by_order.get(o.pk, [])} for o in orders
                                                                 if o.pk in by_order or o.status == MedicationOrder.STATUS_ACTIVE]})


class DoseView(IPDView):
    """POST /ipd/doses/<id>/ {status: GV|HD|MS|RF, skip_reason?, note?} — the nurse charts a dose."""
    write = (NURSE,)

    def post(self, request, pk):
        db = request.hospital_db
        with transaction.atomic(using=db):
            dose = _in_branch(request, MedicationDose.objects.using(db), "order__" + STAY_BRANCH).select_for_update(of=("self",)).filter(pk=pk).first()
            if dose is None:
                return not_found("Dose not found.")
            services.record_dose(db, dose, request.data.get("status"), request.user.pk, request.data.get("skip_reason"), request.data.get("note"))
        return success(data=_dose_row(MedicationDose.objects.using(db).select_related("given_by").get(pk=pk), _missed_after(request)), message="Dose charted.")


class IssuesView(IPDView):
    """GET /ipd/admissions/<id>/issues/ — medicines issued to the stay. POST {medicine, quantity (negative: return), order?} — each issue is a bill line."""
    write = (DESK_OR_WARD,)

    def get(self, request, pk):
        db = request.hospital_db
        rows = _in_branch(request, MedicineIssue.objects.using(db), STAY_BRANCH).filter(admission_id=pk).select_related("medicine", "issued_by")
        return success(data=_issue_rows(db, list(rows)))

    def post(self, request, pk):
        db = request.hospital_db
        stay = _stay_or_404(request, pk)
        from apps.billing.models import BillingService
        medicine = BillingService.objects.using(db).filter(pk=request.data.get("medicine"), is_active=True).exclude(form="").first()
        if medicine is None:
            return error("Choose a medicine from the price list.")
        try:
            quantity = int(request.data.get("quantity"))
        except (TypeError, ValueError):
            return error("Give the number of units.")
        order = MedicationOrder.objects.using(db).filter(pk=request.data.get("order"), admission=stay).first() if request.data.get("order") else None
        with transaction.atomic(using=db):
            issue = services.issue_medicine(db, request.user.hospital_id, stay, medicine, quantity, request.user.pk, order)
        issue = MedicineIssue.objects.using(db).select_related("medicine", "issued_by").get(pk=issue.pk)
        return created(data=_issue_rows(db, [issue])[0], message="Return recorded." if quantity < 0 else "Medicine issued.")


class BillView(IPDView):
    """GET /ipd/admissions/<id>/bill/ — the stay's running bill as it stands (reading changes nothing). POST — bring it up to date first (bed-days
    to now, daily charges, issues); only while the patient is in."""

    def get(self, request, pk):
        stay = _stay_or_404(request, pk)
        return success(data=charges.bill_summary(charges.stay_invoice(request.hospital_db, stay, create=False), request.hospital_db))

    def post(self, request, pk):
        db = request.hospital_db
        stay = _stay_or_404(request, pk)
        if stay.status not in (Admission.STATUS_ADMITTED, Admission.STATUS_DISCHARGING):
            raise IPDError("Only the bill of a patient still in is brought up to date.")
        invoice = charges.sync_stay_charges(db, stay, services.ipd_settings(request.user.hospital_id), request.user.pk)
        return success(data=charges.bill_summary(invoice, db), message="Bill brought up to date.")


# ── lab tests ordered in the stay ──

def _lab_row(r):
    report = getattr(r, "lr_report", None)
    return {"lab_request_id": r.pk, "request_number": r.request_number, "test_id": r.test_id, "test": r.test.name, "status": r.status,
            "status_label": r.get_status_display(), "urgency": r.urgency, "clinical_notes": r.clinical_notes, "ordered_at": _when(r.ordered_at),
            "requested_by": _staff_name(r.requested_by), "report_status": report.status if report else None}


class LabView(IPDView):
    """GET /ipd/admissions/<id>/lab/ — the stay's lab requests and the tests that can be ordered. POST {tests: [lab test id], urgency?, clinical_notes?}
    (doctor) — each test goes on the stay's bill, which makes the lab request; the lab may report before the bill is paid."""
    write = (DOCTOR,)

    def get(self, request, pk):
        from apps.lab.models import LabRequest, LabTest
        db = request.hospital_db
        stay = _stay_or_404(request, pk)
        rows = LabRequest.objects.using(db).filter(admission=stay).select_related("test", "requested_by", "lr_report").order_by("-ordered_at")
        tests = LabTest.objects.using(db).filter(is_active=True, service__is_active=True).order_by("name")
        return success(data={"requests": [_lab_row(r) for r in rows],
                             "tests": [{"test_id": t.pk, "name": t.name, "code": t.code, "sample_type": t.sample_type} for t in tests]})

    def post(self, request, pk):
        from apps.billing.services import add_line
        from apps.lab.models import LabRequest, LabTest
        db = request.hospital_db
        stay = _stay_or_404(request, pk)
        if stay.status not in (Admission.STATUS_ADMITTED, Admission.STATUS_DISCHARGING):
            raise IPDError("Lab tests are ordered while the patient is in.")
        ids = request.data.get("tests") or []
        tests = list(LabTest.objects.using(db).filter(pk__in=ids if isinstance(ids, list) else [], is_active=True).select_related("service"))
        if not tests:
            raise IPDError("Choose at least one lab test.")
        urgency = request.data.get("urgency") if request.data.get("urgency") in dict(LabRequest.URGENCY_CHOICES) else "routine"
        notes = (request.data.get("clinical_notes") or "").strip()[:2000]
        made = []
        with transaction.atomic(using=db):
            charges._lock_stay(db, stay)
            invoice = charges.stay_invoice(db, stay, request.user.pk)
            for test in tests:
                line = add_line(invoice, db, {"quantity": 1, "description": test.name}, test.service, request.user.pk)
                req = LabRequest.objects.using(db).filter(invoice_item=line).first()
                if req is None:
                    raise IPDError(f"Could not send {test.name} to the lab.")
                LabRequest.objects.using(db).filter(pk=req.pk).update(urgency=urgency, clinical_notes=notes, requested_by_id=request.user.pk, admission=stay)
                made.append(req.pk)
        rows = LabRequest.objects.using(db).filter(pk__in=made).select_related("test", "requested_by", "lr_report")
        return created(data=[_lab_row(r) for r in rows], message="Lab tests ordered." if len(made) > 1 else "Lab test ordered.")


# ── discharge summary ──

class SummaryView(IPDView):
    """GET /ipd/admissions/<id>/summary/ — the summary as it stands (drafted when the discharge started; reading changes nothing). PATCH — the
    doctor's part of a draft; saving also refreshes what was gathered from the stay's records."""
    write = (DOCTOR,)

    def get(self, request, pk):
        stay = _stay_or_404(request, pk)
        summary = DischargeSummary.objects.using(request.hospital_db).select_related("signed_by").filter(admission=stay).first()
        if summary is None:
            return not_found("Start the discharge first.")
        return success(data=summary_row(summary))

    def patch(self, request, pk):
        db = request.hospital_db
        stay = _stay_or_404(request, pk)
        with transaction.atomic(using=db):
            summary = services.draft_summary(db, stay, request.user.hospital_id)
            services.update_summary(db, summary, request.data)
        return success(data=summary_row(summary), message="Summary saved.")


class SummaryTemplateView(IPDView):
    """POST /ipd/admissions/<id>/summary/template/ {template} — use another of the hospital's templates for the draft (doctor)."""
    write = (DOCTOR,)

    def post(self, request, pk):
        db = request.hospital_db
        stay = _stay_or_404(request, pk)
        with transaction.atomic(using=db):
            summary = services.draft_summary(db, stay, request.user.hospital_id)
            services.apply_template(db, request.user.hospital_id, summary, request.data.get("template"))
        return success(data=summary_row(summary), message="Template applied.")


class SummaryGenerateView(IPDView):
    """POST /ipd/admissions/<id>/summary/generate/ {sections?: [key], diagnoses?: bool} — the LLM writes these sections (default: the empty ones)
    from the stay's records in the background, and suggests diagnoses; the screen polls the summary until nothing is "generating" (doctor)."""
    write = (DOCTOR,)

    def post(self, request, pk):
        db = request.hospital_db
        stay = _stay_or_404(request, pk)
        with transaction.atomic(using=db):
            summary = services.draft_summary(db, stay, request.user.hospital_id)
            summary = DischargeSummary.objects.using(db).select_for_update().select_related("admission__patient").get(pk=summary.pk)
            services.start_generation(db, request.user.hospital_id, summary, request.data.get("sections") or None, bool(request.data.get("diagnoses")))
        summary = DischargeSummary.objects.using(db).select_related("signed_by").get(pk=summary.pk)
        return success(data=summary_row(summary), message="Writing the summary…")


class InsuranceView(IPDView):
    """GET /ipd/admissions/<id>/insurance/ — the stay's insurance, or null. PUT {mode, insurer, tpa?, policy_number, member_id?, policy_holder?,
    relation?, valid_till?, pre_auth_number?, pre_auth_status?, requested_amount?, approved_amount?, remarks?} — save it (front desk, admin)."""
    write = (DESK,)

    def get(self, request, pk):
        row = _in_branch(request, AdmissionInsurance.objects.using(request.hospital_db), STAY_BRANCH).select_related("recorded_by").filter(admission_id=pk).first()
        return success(data=insurance_row(row))

    def put(self, request, pk):
        db = request.hospital_db
        stay = _stay_or_404(request, pk)
        with transaction.atomic(using=db):
            row = services.save_insurance(db, stay, request.data, request.user.pk)
        row = AdmissionInsurance.objects.using(db).select_related("recorded_by").get(pk=row.pk)
        return success(data=insurance_row(row), message="Insurance saved.")


class SummarySignView(IPDView):
    """POST /ipd/admissions/<id>/summary/sign/ — the doctor signs; a stay already discharged publishes it to the patient's record."""
    write = (DOCTOR,)

    def post(self, request, pk):
        db = request.hospital_db
        stay = _stay_or_404(request, pk)
        with transaction.atomic(using=db):
            summary = DischargeSummary.objects.using(db).select_for_update().filter(admission=stay).first()
            if summary is None:
                return error("Start the discharge first.")
            summary = services.draft_summary(db, stay, request.user.hospital_id)      # what is signed has the stay's records as they are now
            services.sign_summary(db, request.user.hospital_id, summary, request.user.pk)
        summary = DischargeSummary.objects.using(db).select_related("signed_by").get(pk=summary.pk)
        return success(data=summary_row(summary), message="Summary signed.")


class SummaryPdfView(IPDView):
    """GET /ipd/admissions/<id>/summary/pdf/ — the summary printed from the hospital's template (a draft prints as a draft)."""

    def get(self, request, pk):
        import base64
        from apps.hospital_setup.document_templates import render_document
        from apps.ipd.publish import summary_context
        db = request.hospital_db
        stay = _stay_or_404(request, pk)
        summary = DischargeSummary.objects.using(db).select_related("signed_by", "admission__attending_doctor", "admission__branch_department__branch",
                                                                    "admission__branch_department__department").filter(admission=stay).first()
        if summary is None:
            return error("There is no summary yet.")
        pdf = render_document(db, "discharge_summary", summary_context(db, request.user.hospital_id, summary))
        return success(data={"file_name": f"Discharge-Summary-{stay.admission_number}.pdf", "pdf_base64": base64.b64encode(pdf).decode()})


# ── procedures ──

class ProcedureListView(IPDView):
    """GET /ipd/procedures/?date=&admission=&room= — the theatre list. POST {admission | appointment, procedure_name | service, scheduled_at,
    surgeon, anaesthetist?, anaesthesia_type?, room?, team?} (doctor)."""
    write = (DOCTOR,)

    def get(self, request):
        db = request.hospital_db
        rows = _in_branch(request, Procedure.objects.using(db), STAY_BRANCH).select_related(*PROCEDURE_RELATED, "service")
        if request.query_params.get("admission"):
            rows = rows.filter(admission_id=request.query_params["admission"])
        if request.query_params.get("room"):
            rows = rows.filter(room_id=request.query_params["room"])
        day = parse_date(request.query_params.get("date") or "")
        if day:
            rows = rows.filter(scheduled_at__date=day)
        return success(data=procedure_rows(db, rows[:300]))

    def post(self, request):
        db = request.hospital_db
        data = dict(request.data)
        data["scheduled_at"] = parse_datetime(data.get("scheduled_at") or "") if data.get("scheduled_at") else None
        if data.get("admission"):
            _stay_or_404(request, data["admission"])
        with transaction.atomic(using=db):
            p = services.schedule_procedure(db, request.user.hospital_id, data, request.user.pk)
        p = Procedure.objects.using(db).select_related(*PROCEDURE_RELATED, "service").get(pk=p.pk)
        return created(data=procedure_rows(db, [p])[0], message="Procedure scheduled.")


class ProcedureDetailView(IPDView):
    """PATCH /ipd/procedures/<id>/ — checklist, notes, and {action: start|finish|cancel}."""
    write = (CLINICAL,)

    def patch(self, request, pk):
        db = request.hospital_db
        with transaction.atomic(using=db):
            p = _in_branch(request, Procedure.objects.using(db), STAY_BRANCH).select_for_update(of=("self",)).filter(pk=pk).first()
            if p is None:
                return not_found("Procedure not found.")
            services.update_procedure(db, p, request.data, request.user.pk)
        p = Procedure.objects.using(db).select_related(*PROCEDURE_RELATED, "service").get(pk=pk)
        return success(data=procedure_rows(db, [p])[0], message="Procedure updated.")


# ── medicine catalogue: price-list services with a form, filed under the "Medicines" category ──

def _medicine_row(m):
    return {"medicine_id": m.pk, "name": m.name, "code": m.code, "generic_name": m.generic_name, "strength": m.strength, "form": m.form,
            "form_label": m.get_form_display(), "category_id": m.category_id, "category": m.category.name if m.category_id else "",
            "unit_price": str(m.unit_price), "tax_rate": str(m.tax_rate), "is_active": m.is_active}


def _medicine_category(db):
    from apps.billing.models import BillingService, ServiceCategory
    category, _ = ServiceCategory.objects.using(db).get_or_create(name__iexact=BillingService.MEDICINE_CATEGORY,
                                                                   defaults={"name": BillingService.MEDICINE_CATEGORY})
    return category


class MedicineListView(IPDView):
    """GET /ipd/medicines/?q=&include_inactive=1 — the medicines on the price list. POST {name, code?, generic_name?, strength?, form?, unit_price,
    tax_rate?} (admin): a new price-list service in the "Medicines" category."""
    write = (ADMIN,)

    def get(self, request):
        from apps.billing.models import BillingService
        rows = BillingService.objects.using(request.hospital_db).exclude(form="").select_related("category")
        if request.query_params.get("include_inactive") != "1":
            rows = rows.filter(is_active=True)
        q = (request.query_params.get("q") or "").strip()
        if q:
            rows = rows.filter(Q(name__icontains=q) | Q(generic_name__icontains=q) | Q(code__iexact=q))
        return success(data=[_medicine_row(m) for m in rows[:500]])

    def post(self, request):
        from apps.billing.models import BillingService
        from apps.billing.services import money
        db = request.hospital_db
        name = (request.data.get("name") or "").strip()
        if not name or request.data.get("unit_price") in (None, ""):
            return error("Give the medicine's name and its price per unit.")
        if BillingService.objects.using(db).filter(name__iexact=name).exists():
            return error("A medicine or service with this name already exists.")
        code = (request.data.get("code") or "").strip()[:50]
        if code and BillingService.objects.using(db).filter(code__iexact=code).exists():
            return error("Another service already uses this code.")
        form = request.data.get("form") or BillingService.FORM_TABLET
        if form not in dict(BillingService.FORM_CHOICES):
            return error("Unknown form.")
        with transaction.atomic(using=db):
            m = BillingService.objects.using(db).create(
                name=name[:200], code=code, category=_medicine_category(db), unit_price=money(request.data["unit_price"]),
                tax_rate=money(request.data.get("tax_rate")), form=form, generic_name=(request.data.get("generic_name") or "")[:200],
                strength=(request.data.get("strength") or "")[:50])
        return created(data=_medicine_row(m), message="Medicine added.")


class MedicineDetailView(IPDView):
    """PATCH /ipd/medicines/<id>/ {generic_name?, strength?, form?, unit_price?, tax_rate?, is_active?} (admin)."""
    write = (ADMIN,)

    def patch(self, request, pk):
        from apps.billing.models import BillingService
        from apps.billing.services import money
        db = request.hospital_db
        m = BillingService.objects.using(db).select_related("category").exclude(form="").filter(pk=pk).first()
        if m is None:
            return not_found("Medicine not found.")
        for field, size in (("generic_name", 200), ("strength", 50)):
            if field in request.data:
                setattr(m, field, (request.data[field] or "")[:size])
        if request.data.get("form") in dict(BillingService.FORM_CHOICES):
            m.form = request.data["form"]
        if "is_active" in request.data:
            m.is_active = bool(request.data["is_active"])
        for field in ("unit_price", "tax_rate"):
            if request.data.get(field) not in (None, ""):
                setattr(m, field, money(request.data[field]))
        m.save(using=db)
        return success(data=_medicine_row(m), message="Medicine updated.")


class RoomTypeChargeView(IPDView):
    """PATCH /ipd/room-types/<id>/ {bed_charge: service id | null} — the price of one bed-day in this kind of room (admin)."""
    write = (ADMIN,)

    def patch(self, request, pk):
        from apps.billing.models import BillingService
        from apps.hospital_setup.models import RoomType
        db = request.hospital_db
        room_type = RoomType.objects.using(db).filter(pk=pk).first()
        if room_type is None:
            return not_found("Room type not found.")
        service = None
        if request.data.get("bed_charge"):
            service = BillingService.objects.using(db).filter(pk=request.data["bed_charge"], is_active=True).first()
            if service is None:
                return error("Choose a service from the price list.")
        room_type.bed_charge = service
        room_type.save(using=db, update_fields=["bed_charge", "updated_at"])
        return success(data={"room_type_id": room_type.pk, "bed_charge_id": room_type.bed_charge_id}, message="Bed price saved.")
