"""A patient closing their account: the request from the app, and the Atomwalk admin's review. The work itself is done by the nightly batch (patient_lifecycle.py).

The patient asks (password needed). From that moment the account is "delete requested" and cannot sign in. The same goes for each child whose only guardian
is this patient. The Atomwalk admin accepts the request; erasure is not optional, so there is nothing to decline."""

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from core.api.permissions import IsPatient, IsPlatformAdmin
from core.api.response import error, not_found, success

from apps.patients.models import Patient, PatientDeletionRequest, PatientLifecycleBatch, PatientRelationship
from apps.patients.services import accounts, check_password

ACKNOWLEDGEMENT = ("We've received your request to delete your account. We'll review it and complete it within 2 to 5 working days. "
                   "Your account is now closed to sign-in. Hospitals you have visited keep their own medical and billing records.")


def sole_guardian_dependents(patient):
    """The children whose only guardian is this patient."""
    dependents = Patient.objects.using("default").filter(p_dependent__guardian=patient).distinct()
    return [d for d in dependents if PatientRelationship.objects.using("default").filter(dependent=d).count() == 1]


def request_deletion(patient):
    """Queue the deletion of this patient and of the children only they look after, and block the sign-in. Returns the new requests."""
    created = []
    with transaction.atomic(using="default"):
        for person in [patient, *sole_guardian_dependents(patient)]:
            if person.account_status != Patient.ACCOUNT_ACTIVE:
                continue
            created.append(PatientDeletionRequest.objects.using("default").create(patient=person))
            Patient.objects.using("default").filter(pk=person.pk).update(account_status=Patient.ACCOUNT_DELETE_REQUESTED)
    return created


class PortalDeleteRequestView(APIView):
    """POST /api/v1/portal/profile/delete-request/   {"password": "..."}   the signed-in patient asks to close their account."""
    permission_classes = [IsPatient]

    def post(self, request):
        patient = accounts().filter(pk=request.user.pk).first()
        if patient is None:
            return error("No patient account found.", status=403)
        if not check_password(patient, str(request.data.get("password") or "")):
            return error("That password is not right.", errors={"password": "Incorrect."})
        if patient.account_status != Patient.ACCOUNT_ACTIVE:
            return error("A request to delete this account has already been made.", status=409)
        request_deletion(patient)
        return success(message=ACKNOWLEDGEMENT, data={"status": Patient.ACCOUNT_DELETE_REQUESTED})


def _row(deletion_request):
    patient = deletion_request.patient
    return {
        "id": deletion_request.pk, "awpid": patient.awpid, "patient_name": patient.full_name, "is_dependent": patient.is_dependent,
        "status": deletion_request.status, "account_status": patient.account_status,
        "requested_at": deletion_request.requested_at, "reviewed_by_email": deletion_request.reviewed_by_email, "reviewed_at": deletion_request.reviewed_at,
        "hospitals_total": len(patient.hospital_counts), "hospitals_copied": len(deletion_request.hospital_ids_copied),
        "closed_at": deletion_request.closed_at, "last_error": deletion_request.last_error,
    }


class DeletionRequestListView(APIView):
    """GET /api/v1/platform/patient-deletion-requests/?status=PR|AC|CO   the requests, newest first."""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def get(self, request):
        rows = PatientDeletionRequest.objects.using("default").select_related("patient")
        if status := request.query_params.get("status"):
            rows = rows.filter(status=status)
        return success(data=[_row(r) for r in rows[:300]])


class DeletionRequestAcceptView(APIView):
    """POST /api/v1/platform/patient-deletion-requests/<id>/accept/   the admin accepts; the nightly batch then does the work."""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def post(self, request, pk):
        deletion_request = PatientDeletionRequest.objects.using("default").select_related("patient").filter(pk=pk).first()
        if deletion_request is None:
            return not_found("Request not found.")
        if deletion_request.status != PatientDeletionRequest.STATUS_PENDING_REVIEW:
            return error("This request has already been accepted.", status=409)
        children = [d.pk for d in sole_guardian_dependents(deletion_request.patient)]
        PatientDeletionRequest.objects.using("default").filter(
            (Q(pk=pk) | Q(patient_id__in=children)) & Q(status=PatientDeletionRequest.STATUS_PENDING_REVIEW)
        ).update(status=PatientDeletionRequest.STATUS_ACCEPTED, reviewed_by_email=getattr(request.user, "email", "") or "", reviewed_at=timezone.now())
        return success(message="Accepted. It will be carried out by the next nightly run.")


class LifecycleBatchListView(APIView):
    """GET /api/v1/platform/patient-lifecycle-batches/   the latest nightly runs."""
    permission_classes = [IsAuthenticated, IsPlatformAdmin]

    def get(self, request):
        rows = PatientLifecycleBatch.objects.using("default").all()[:30]
        return success(data=[{"id": b.pk, "status": b.status, "started_at": b.started_at, "finished_at": b.finished_at, "error_count": b.error_count, "details": b.details} for b in rows])
