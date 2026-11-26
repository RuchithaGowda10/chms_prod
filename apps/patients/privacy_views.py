"""apps/patients/privacy_views.py — the patient app's "Privacy & consent" screens (DPDP): the patient's choices, who has seen their records,
a copy of their data, and who to write to. All of them act for the signed-in patient or, with ?patient_awpid=, for a dependent they are guardian of
(resolve_target_awpid_and_dob does that check)."""
import json
import logging
from datetime import timedelta

from django.contrib.auth.models import User
from django.db.models import Q
from django.http import HttpResponse
from django.utils import timezone
from rest_framework.views import APIView

from apps.hospital_master.models import Hospital
from apps.hospital_master.services import ensure_hospital_db
from apps.patients import consent
from apps.patients.models import EmergencyAccessLog, Patient, PatientBooking, PatientRelationship, PatientRightsRequest, RecordsShareRequest
from apps.patients.services import resolve_target_awpid_and_dob
from core.api.permissions import IsPatient
from core.api.response import error, success

logger = logging.getLogger(__name__)

# What hospital staff did, in the words a patient reads (the audit actions that read a patient's record).
_STAFF_VIEWS = {
    "patient.view": "Opened your profile",
    "patient.history.view": "Opened your medical history",
    "patient.document.view": "Opened a document",
    "patient.lab_result.view": "Opened a lab result",
}
# staff roles are stored as one letter on the user group, and as a word on the signed-in user (what the audit log copies)
_ROLE_LABEL = {"d": "Doctor", "n": "Nurse", "f": "Front desk", "a": "Hospital admin", "l": "Doctor",
               "doctor": "Doctor", "nurse": "Nurse", "front_desk": "Front desk", "hospital_admin": "Hospital admin", "all": "Doctor", "lab_tech": "Lab technician", "t": "Lab technician"}
_DOCTOR_ROLES = ("d", "l", "doctor", "all")


def _target(request):
    awpid, _dob, err = resolve_target_awpid_and_dob(request)
    if err:
        return None, err
    patient = Patient.objects.using("default").filter(awpid=awpid).first()
    if patient is None:
        return None, error("No patient account found.", status=404)
    return patient, None


def _ip(request):
    xff = request.META.get("HTTP_X_FORWARDED_FOR")
    return xff.split(",")[0].strip() if xff else request.META.get("REMOTE_ADDR")


class PortalConsentView(APIView):
    """GET  /api/v1/portal/consents/?patient_awpid=   — the choices, with the patient's current answer and the history of changes
    POST /api/v1/portal/consents/                    — {purpose, granted}: save one choice"""
    permission_classes = [IsPatient]

    def get(self, request):
        patient, err = _target(request)
        if err:
            return err
        return success(data={"notice_version": consent.NOTICE_VERSION, "choices": consent.choices_for(patient), "history": consent.history_for(patient)})

    def post(self, request):
        patient, err = _target(request)
        if err:
            return err
        purpose, granted = request.data.get("purpose"), request.data.get("granted")
        if purpose not in consent.BY_CODE or not isinstance(granted, bool):
            return error("Say which choice to change and whether it is on or off.", status=400)
        me = Patient.objects.using("default").filter(pk=request.user.pk).values_list("awpid", flat=True).first() or ""
        consent.record_choice(patient, purpose, granted, by_awpid=me, ip=_ip(request))
        return success(data={"choices": consent.choices_for(patient), "history": consent.history_for(patient)},
                       message="Saved." if granted else "Switched off.")


def _staff_people(db, user_ids, emails=()):
    """{auth user id or lower-case email: who} for the staff who made these audit entries (an entry may carry only the email: look both up).
    `who` says the person's name, role, specialisation and department."""
    emails = {e.strip().lower() for e in emails if e}
    users = {u.pk: u for u in User.objects.using("default").filter(Q(pk__in=[i for i in user_ids if i]) | Q(email__in=emails))} if (user_ids or emails) else {}
    from apps.hospital_setup.models import StaffUser
    staff = {str(s.user_id): s for s in StaffUser.objects.using(db).filter(user_id__in=[u.username for u in users.values() if len(u.username) == 36])
             .select_related("department", "user_group")}
    out = {}
    for uid, u in users.items():
        s = staff.get(u.username)
        name = f"{u.first_name} {u.last_name}".strip() or "A member of the hospital team"
        role = s.user_group.role if s else ""
        role_label = _ROLE_LABEL.get(role, "") or (s.user_group.name if s else "")
        is_doctor = role in _DOCTOR_ROLES
        who = {
            "name": f"Dr. {name}" if is_doctor and not name.lower().startswith("dr") else name,
            "role": role_label,
            "specialisation": s.specialisation if s else "",
            "department": s.department.name if s and s.department_id else "",
        }
        out[uid] = who
        if u.email:
            out[u.email.strip().lower()] = who
    return out


def _visits_by_day(db, awpid):
    """{date: [visit]} for the patient's visits at one hospital, so an opened record can be tied to the visit it happened in."""
    from apps.opd.models import Appointment
    out = {}
    qs = (Appointment.objects.using(db).filter(patient__awpid=awpid).exclude(status=Appointment.STATUS_CANCELLED)
          .select_related("doctor", "branch_department__department"))
    for a in qs:
        out.setdefault(a.scheduled_date, []).append({
            "doctor": a.doctor.get_full_name(), "department": a.branch_department.department.name if a.branch_department_id else "",
            "reason": (a.chief_complaint or "").strip()[:80]})
    return out


def _visit_for(visits, day, who, actor_role):
    """The visit this opening belongs to, or None. A doctor is matched to a visit with that doctor that day; nurses and the front desk to any visit that day."""
    same_day = visits.get(day) or []
    if not same_day:
        return None
    if actor_role in _DOCTOR_ROLES or who.get("role") == "Doctor":
        bare = (who.get("name") or "").lower().removeprefix("dr. ").strip()
        mine = [v for v in same_day if v["doctor"].lower().removeprefix("dr. ").strip() == bare]
        same_day = mine
    if not same_day:
        return None
    v = same_day[0]
    return {"date": day.strftime("%d %b %Y"), "doctor": v["doctor"], "department": v["department"], "reason": v["reason"]}


class PortalAccessHistoryView(APIView):
    """GET /api/v1/portal/access-history/?patient_awpid= — who has opened this patient's records: hospital staff (by name, role and hospital), emergency
    QR scans, and doctors the patient approved through a sharing session. Newest first, the latest 100."""
    permission_classes = [IsPatient]
    LIMIT = 100

    def get(self, request):
        patient, err = _target(request)
        if err:
            return err
        from apps.documents.lib_documents import display_name
        from apps.documents.models import MedicalDocument
        from apps.hospital_setup.models import AuditLog

        titles = {str(d.pk): display_name(d) or "a document" for d in MedicalDocument.objects.using("default").filter(patient=patient).only("id", "document_ref_name", "file_name")}
        events = []

        for hospital in Hospital.objects.using("default").filter(is_active=True):
            if patient.hospital_counts and hospital.pk not in patient.hospital_counts:
                continue
            try:
                ensure_hospital_db(hospital.db_name)
                rows = list(AuditLog.objects.using(hospital.db_name).filter(
                    Q(patient__awpid=patient.awpid, action__in=list(_STAFF_VIEWS))
                    | Q(action="patient.document.view", resource_type="SharedDocument", resource_id__in=list(titles))
                ).order_by("-created_at")[: self.LIMIT])
                people = _staff_people(hospital.db_name, {r.actor_user_id for r in rows}, {r.actor_email for r in rows})
                visits = _visits_by_day(hospital.db_name, patient.awpid)
                for r in rows:
                    who = people.get(r.actor_user_id) or people.get((r.actor_email or "").strip().lower()) or {"name": r.actor_email or "A member of the hospital team", "role": _ROLE_LABEL.get(r.actor_role, ""), "specialisation": "", "department": ""}
                    what = _STAFF_VIEWS.get(r.action, "Opened your record")
                    detail = titles.get(r.resource_id, "") if r.action == "patient.document.view" else ""
                    visit = _visit_for(visits, timezone.localtime(r.created_at).date(), who, r.actor_role)
                    events.append({"when": r.created_at, "kind": "hospital", "what": what, "detail": detail, "who": who, "where": hospital.name, "visit": visit})
            except Exception as exc:                                   # one hospital's database being down must not hide the rest
                logger.warning("access history: skipped %s (%s)", hospital.db_name, exc)

        for r in EmergencyAccessLog.objects.using("default").filter(patient=patient, event=EmergencyAccessLog.EVENT_VIEWED).order_by("-created_at")[: self.LIMIT]:
            events.append({"when": r.created_at, "kind": "emergency", "what": "Scanned your emergency QR code",
                           "detail": "They saw only the short medical summary.", "who": {"name": "Someone with your QR code", "role": "", "specialisation": "", "department": ""}, "where": ""})

        shared = (RecordsShareRequest.objects.using("default").filter(patient=patient, opened_at__isnull=False)
                  .exclude(status=RecordsShareRequest.STATUS_DENIED).order_by("-opened_at")[: self.LIMIT])
        for r in shared:
            events.append({"when": r.opened_at, "kind": "shared", "what": "Viewed the records you chose to share",
                           "detail": "You approved this when they asked.", "who": {"name": r.requester_label or "A doctor you approved", "role": "Doctor", "specialisation": "", "department": ""}, "where": ""})

        events.sort(key=lambda e: e["when"], reverse=True)
        events = events[: self.LIMIT]
        cutoff = timezone.now() - timedelta(days=30)
        recent = [e for e in events if e["when"] >= cutoff]
        return success(data={
            "events": events,
            "summary": {"total": len(events), "last_30_days": len(recent), "people": len({(e["who"]["name"], e["where"]) for e in events})},
            "note": "Hospitals you were treated at also keep their own record of who opened your file there.",
        })


PROCESSORS = consent.PROCESSORS      # the one list, kept in apps/patients/consent.py


def shared_with(patient):
    """Who this patient's information was shared with: the hospitals that hold it, the doctors they approved, the services that process it for us, and
    how many times the emergency QR was scanned (DPDP Act section 11(1)(b))."""
    hospitals = list(Hospital.objects.using("default").filter(pk__in=patient.hospital_counts or []).values_list("name", flat=True))
    sessions = (RecordsShareRequest.objects.using("default").filter(patient=patient, status__in=[RecordsShareRequest.STATUS_APPROVED, RecordsShareRequest.STATUS_ENDED,
                RecordsShareRequest.STATUS_EXPIRED]).exclude(decided_at__isnull=True).order_by("-decided_at"))
    doctors = {}
    for s in sessions:
        d = doctors.setdefault(s.requester_label or "A doctor you approved", {"name": s.requester_label or "A doctor you approved", "times": 0, "last": s.decided_at})
        d["times"] += 1
    scans = EmergencyAccessLog.objects.using("default").filter(patient=patient, event=EmergencyAccessLog.EVENT_VIEWED).count()
    return {"hospitals": hospitals, "doctors": list(doctors.values()), "emergency_qr_scans": scans, "processors": PROCESSORS}


class PortalSharedWithView(APIView):
    """GET /api/v1/portal/shared-with/?patient_awpid= — who this patient's information was shared with."""
    permission_classes = [IsPatient]

    def get(self, request):
        patient, err = _target(request)
        if err:
            return err
        return success(data=shared_with(patient))


class PortalDataExportView(APIView):
    """GET /api/v1/portal/my-data/?patient_awpid= — a JSON copy of what the patient app itself holds about this patient. Records kept by a hospital
    are the hospital's and are asked for there; the file says so."""
    permission_classes = [IsPatient]

    def get(self, request):
        patient, err = _target(request)
        if err:
            return err
        from apps.documents.models import MedicalDocument

        profile = {f.name: getattr(patient, f.name) for f in Patient._meta.concrete_fields
                   if f.name not in ("id", "password", "photo", "source_hospital", "hospital_counts")}
        profile["has_photo"] = bool(patient.photo)
        profile["registered_at_hospitals"] = list(Hospital.objects.using("default").filter(pk__in=patient.hospital_counts or []).values_list("name", flat=True))

        docs = [{"id": d.pk, "type": d.doc_classification, "file_name": d.file_name.name.rsplit("/", 1)[-1] if d.file_name else "", "added_on": d.created_at,
                 "from_hospital": d.source_hospital.name if d.source_hospital_id else "uploaded by you"}
                for d in MedicalDocument.objects.using("default").filter(patient=patient).select_related("source_hospital").order_by("-created_at")[:2000]]
        bookings = list(PatientBooking.objects.using("default").filter(patient=patient).values()[:2000])
        dependents = [r.dependent.full_name for r in PatientRelationship.objects.using("default").filter(guardian=patient).select_related("dependent")]

        body = {
            "generated_at": timezone.now(), "patient_awpid": patient.awpid,
            "about_this_file": ("This is the information the Atomwalk patient app holds about you. Medical records made at a hospital are kept by that hospital "
                                "(for the period the law requires); ask the hospital for a copy of those."),
            "profile": profile, "dependents": dependents, "reports_and_documents": docs, "bookings": bookings, "shared_with": shared_with(patient),
            "your_choices": consent.choices_for(patient), "choice_history": consent.history_for(patient, limit=500),
        }
        resp = HttpResponse(json.dumps(body, default=str, indent=2), content_type="application/json")
        resp["Content-Disposition"] = "attachment; filename=my-data-" + patient.awpid + ".json"
        return resp


class PortalPrivacyContactView(APIView):
    """GET /api/v1/portal/privacy-contact/ — who to write to about personal data. Fields are blank until the company sets them."""
    permission_classes = [IsPatient]

    def get(self, request):
        from apps.hospital_master.platform_settings import get_privacy_contact
        return success(data=get_privacy_contact())


def _rights_row(r):
    return {"id": r.pk, "kind": r.kind, "kind_label": r.get_kind_display(), "message": r.message, "status": r.status, "status_label": r.get_status_display(),
            "response": r.response, "responded_at": r.responded_at, "created_at": r.created_at}


class PortalRightsRequestView(APIView):
    """GET  /api/v1/portal/rights-requests/?patient_awpid=  — this patient's written requests, with the answers
    POST /api/v1/portal/rights-requests/                   — {kind, message}: send one (a complaint, naming someone to act for them, or another question)"""
    permission_classes = [IsPatient]
    MAX_OPEN = 5                       # a patient cannot bury the inbox: answer or close some first

    def get(self, request):
        patient, err = _target(request)
        if err:
            return err
        return success(data=[_rights_row(r) for r in PatientRightsRequest.objects.using("default").filter(patient=patient)[:50]])

    def post(self, request):
        patient, err = _target(request)
        if err:
            return err
        kind = request.data.get("kind")
        message = str(request.data.get("message", "")).strip()
        if kind not in dict(PatientRightsRequest.KIND_CHOICES):
            return error("Choose what your request is about.", status=400)
        if len(message) < 10:
            return error("Please tell us a little more (at least a sentence).", errors={"message": "Please tell us a little more."}, status=400)
        if len(message) > 2000:
            return error("Please keep it under 2000 characters.", errors={"message": "Too long."}, status=400)
        if PatientRightsRequest.objects.using("default").filter(patient=patient, status=PatientRightsRequest.STATUS_OPEN).count() >= self.MAX_OPEN:
            return error("You already have several requests waiting for an answer. Please wait for a reply before sending more.", status=429)
        me = Patient.objects.using("default").filter(pk=request.user.pk).values_list("awpid", flat=True).first() or ""
        row = PatientRightsRequest.objects.using("default").create(patient=patient, kind=kind, message=message, created_by=me)
        return success(data=_rights_row(row), message="Sent. We will reply here.")
