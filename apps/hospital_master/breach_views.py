"""apps/hospital_master/breach_views.py — the platform's register of personal data breaches (DPDP Act section 8(6)): record one, track when the Data Protection
Board and the affected patients were told, and get drafts of the two messages. Platform administrators only.

The wording of the drafts is an outline to be checked by counsel against the Rules: the Act leaves the form and the time limits to the Rules."""
from datetime import timedelta

from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from apps.hospital_master.models import Hospital, PersonalDataBreach
from core.api.permissions import IsPlatformAdmin
from core.api.response import created, error, not_found, success

REPORT_WITHIN_HOURS = 72          # the detailed report to the Board: a reminder, to be confirmed against the Rules


def _row(b):
    due = b.discovered_at + timedelta(hours=REPORT_WITHIN_HOURS)
    return {
        "id": b.pk, "title": b.title, "description": b.description, "data_involved": b.data_involved,
        "hospital_id": b.hospital_id, "hospital_name": b.hospital.name if b.hospital_id else "", "patients_affected": b.patients_affected,
        "discovered_at": b.discovered_at, "board_told_at": b.board_told_at, "board_report_at": b.board_report_at, "patients_told_at": b.patients_told_at,
        "status": b.status, "status_label": b.get_status_display(), "report_due_at": due,
        "report_overdue": b.board_report_at is None and timezone.now() > due, "created_at": b.created_at,
    }


def _when(value):
    """An ISO date-time (or blank) from the screen -> aware datetime or None; raises ValueError for text that is not a date-time."""
    if value in (None, ""):
        return None
    dt = parse_datetime(str(value))
    if dt is None:
        raise ValueError("Enter a valid date and time.")
    return dt if timezone.is_aware(dt) else timezone.make_aware(dt)


def _apply(b, data):
    problems = {}
    for field, label, maximum in (("title", "a short title", 150), ("description", "what happened", 4000), ("data_involved", "the data involved", 2000)):
        if field in data:
            value = str(data.get(field, "")).strip()
            if field in ("title", "description") and not value:
                problems[field] = f"Please give {label}."
            elif len(value) > maximum:
                problems[field] = "That is too long."
            else:
                setattr(b, field, value)
    for field in ("discovered_at", "board_told_at", "board_report_at", "patients_told_at"):
        if field in data:
            try:
                value = _when(data.get(field))
            except ValueError as exc:
                problems[field] = str(exc)
                continue
            if field == "discovered_at" and value is None:
                problems[field] = "Say when it was discovered."
            else:
                setattr(b, field, value)
    if "patients_affected" in data:
        raw = data.get("patients_affected")
        if raw in (None, ""):
            b.patients_affected = None
        else:
            try:
                b.patients_affected = max(0, int(raw))
            except (TypeError, ValueError):
                problems["patients_affected"] = "Enter a number."
    if "hospital_id" in data:
        hid = data.get("hospital_id")
        if hid in (None, ""):
            b.hospital = None
        elif Hospital.objects.using("default").filter(pk=hid).exists():
            b.hospital_id = int(hid)
        else:
            problems["hospital_id"] = "Choose a hospital from the list."
    if "status" in data and data["status"] in (PersonalDataBreach.STATUS_OPEN, PersonalDataBreach.STATUS_CLOSED):
        b.status = data["status"]
    return problems


class BreachListCreateView(APIView):
    """GET /api/v1/platform/breaches/ — the register, newest first. POST — record a breach: {title, description, discovered_at, data_involved?, hospital_id?, patients_affected?}"""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def get(self, request):
        return success(data=[_row(b) for b in PersonalDataBreach.objects.using("default").select_related("hospital")[:200]])

    def post(self, request):
        b = PersonalDataBreach()
        problems = _apply(b, request.data)
        for field in ("title", "description", "discovered_at"):
            if not getattr(b, field, None) and field not in problems:
                problems[field] = "This is needed."
        if problems:
            return error("Please fix the highlighted fields.", errors=problems)
        b.save(using="default")
        return created(data=_row(b), message="Recorded.")


class BreachDetailView(APIView):
    """PATCH /api/v1/platform/breaches/<id>/ — update it, e.g. {board_told_at, board_report_at, patients_told_at, status}."""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def patch(self, request, pk):
        b = PersonalDataBreach.objects.using("default").select_related("hospital").filter(pk=pk).first()
        if b is None:
            return not_found("Breach not found.")
        problems = _apply(b, request.data)
        if problems:
            return error("Please fix the highlighted fields.", errors=problems)
        b.save(using="default")
        return success(data=_row(b), message="Saved.")


class BreachDraftsView(APIView):
    """GET /api/v1/platform/breaches/<id>/drafts/ — an outline of the report to the Board and of the message to affected patients, filled from the record."""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def get(self, request, pk):
        b = PersonalDataBreach.objects.using("default").select_related("hospital").filter(pk=pk).first()
        if b is None:
            return not_found("Breach not found.")
        found = timezone.localtime(b.discovered_at).strftime("%d %b %Y, %I:%M %p")
        where = b.hospital.name if b.hospital_id else "the Atomwalk platform"
        count = f"{b.patients_affected} patient(s)" if b.patients_affected is not None else "an unknown number of patients (to be confirmed)"
        board = (
            "REPORT OF A PERSONAL DATA BREACH TO THE DATA PROTECTION BOARD OF INDIA (outline: confirm the required contents with counsel)\n\n"
            f"1. What happened: {b.description}\n"
            f"2. When it was discovered: {found}\n"
            f"3. Where: {where}\n"
            f"4. Personal data involved: {b.data_involved or '(to be completed)'}\n"
            f"5. People affected: {count}\n"
            "6. Likely effect on the affected people: (to be completed)\n"
            "7. Cause, as far as it is known: (to be completed)\n"
            "8. What has been done to contain it and to stop it happening again: (to be completed)\n"
            "9. What the affected people have been told, and when: (to be completed)\n"
            "10. Contact for the Board: (name, email, phone of the privacy contact)\n")
        patients = (
            "Subject: A security incident that may affect your information\n\n"
            "Dear patient,\n\n"
            f"On {found} we found that {b.description.rstrip('.')}. The information involved was: {b.data_involved or '(to be completed)'}.\n\n"
            "What this could mean for you: (to be completed in plain words)\n"
            "What we have done: (to be completed)\n"
            "What you can do: (for example, be careful with calls or messages asking for your details, and write to us if you see anything unusual)\n\n"
            "You can write to us with questions or complaints under Privacy & Consent, Your rights in the patient app, or at the privacy contact published there.\n\n"
            "We are sorry that this happened.\nAtomwalk Clinical HMS\n")
        return success(data={"board_report": board, "patient_notice": patients})
