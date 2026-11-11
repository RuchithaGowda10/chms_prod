"""The patient lifecycle batch: one nightly run that marks dormant hospital patients inactive and carries out account closures.

Phases, in this order, each safe to repeat:
  1. dormancy  every hospital: a patient with no visit, bill or event for PATIENT_INACTIVE_AFTER_MONTHS months becomes inactive ("NA"), and active ("A") again
               as soon as there is newer activity. A front desk reactivation sets last_activity_on to today, so it holds for a full new period.
  2. copy      an accepted deletion request: the patient's name, birth date, gender and mobile are written to every hospital that holds the patient
               (patient.hospital_counts), one hospital at a time, then the patient is "ready for verification".
  3. verify    every hospital's copy is read back and compared; then the patient is "verified".
  4. close     what the patient made in the shared records (uploads and what was read from them) is deleted, the stored files after the commit.
               The patient row stays, and so does everything a hospital issued or wrote.

Every run is one PatientLifecycleBatch row; only one can be running at a time. Hospital databases are written only in `patient_identity_snapshot`,
`activity_status` and `last_activity_on` of the hospital's own patient row."""

import logging
from datetime import timedelta

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import Max, Q
from django.utils import timezone

from apps.hospital_master.models import Hospital
from apps.hospital_master.services import ensure_hospital_db
from apps.patients.models import (Patient, PatientBooking, PatientDeletionRequest, PatientLifecycleBatch, RecordsPrivacy, RecordsShareRequest,
                                  RecurrenceFlag)

logger = logging.getLogger(__name__)

STALE_AFTER = timedelta(hours=6)       # a run that says "running" for longer than this is taken to have died
SNAPSHOT_FIELDS = ("awpid", "full_name", "date_of_birth", "gender", "mobile")


# ── who is linked to which hospital ─────────────────────────────────────────

def link_hospital(awpid, hospital_id):
    """Note on the shared patient that this hospital now holds them (patient.hospital_counts). Safe to call again."""
    patient = Patient.objects.using("default").filter(awpid=awpid).first()
    if patient is None or hospital_id is None or hospital_id in patient.hospital_counts:
        return
    Patient.objects.using("default").filter(pk=patient.pk).update(hospital_counts=[*patient.hospital_counts, hospital_id])


def identity_snapshot(patient):
    """What a hospital keeps of a patient who closes their account."""
    return {"awpid": patient.awpid, "full_name": patient.full_name, "gender": patient.gender or "", "mobile": patient.mobile or "",
            "date_of_birth": patient.date_of_birth.isoformat() if patient.date_of_birth else None}


# ── phase 1: dormancy ───────────────────────────────────────────────────────

def _day(value):
    return value.date() if hasattr(value, "date") else value


def _dormancy_of_hospital(db, today, cutoff, dry_run):
    from apps.billing.models import Invoice
    from apps.hospital_patients.models import HospitalEvent, HospitalPatient
    from apps.opd.models import Appointment

    live = Appointment.objects.using(db).exclude(status__in=[Appointment.STATUS_CANCELLED, Appointment.STATUS_NO_SHOW])
    newest = {}
    for rows in (live.values("patient_id").annotate(d=Max("scheduled_date")), Invoice.objects.using(db).values("patient_id").annotate(d=Max("created_at")),
                 HospitalEvent.objects.using(db).values("patient_id").annotate(d=Max("created_at"))):
        for row in rows:
            if row["d"] is not None:
                newest[row["patient_id"]] = max(newest.get(row["patient_id"], _day(row["d"])), _day(row["d"]))
    upcoming = set(live.filter(scheduled_date__gte=today).values_list("patient_id", flat=True))

    marked = reactivated = 0
    for patient in HospitalPatient.objects.using(db).all():
        last = max(d for d in (_day(patient.registered_at), newest.get(patient.pk), patient.last_activity_on) if d is not None)
        status = HospitalPatient.ACTIVITY_ACTIVE if (patient.pk in upcoming or last >= cutoff) else HospitalPatient.ACTIVITY_INACTIVE
        if last == patient.last_activity_on and status == patient.activity_status:
            continue
        marked += status == HospitalPatient.ACTIVITY_INACTIVE and patient.activity_status != status
        reactivated += status == HospitalPatient.ACTIVITY_ACTIVE and patient.activity_status != status
        if not dry_run:
            HospitalPatient.objects.using(db).filter(pk=patient.pk).update(last_activity_on=last, activity_status=status)
    return {"marked_inactive": marked, "reactivated": reactivated}


def mark_dormant_patients(dry_run, out, errors):
    months = settings.PATIENT_INACTIVE_AFTER_MONTHS
    if not months:
        out["skipped"] = "switched off (PATIENT_INACTIVE_AFTER_MONTHS is 0)"
        return
    today = timezone.localdate()
    cutoff = today - timedelta(days=round(months * 30.44))
    for hospital in Hospital.objects.using("default").filter(is_active=True):
        try:
            ensure_hospital_db(hospital.db_name)
            out[hospital.db_name] = _dormancy_of_hospital(hospital.db_name, today, cutoff, dry_run)
        except Exception as exc:
            logger.exception("lifecycle: dormancy failed for %s", hospital.db_name)
            errors.append(f"dormancy {hospital.db_name}: {exc}")


# ── phase 2: copy the identity to the hospitals ─────────────────────────────

def _accepted(patient_status):
    return (PatientDeletionRequest.objects.using("default").select_related("patient")
            .filter(status=PatientDeletionRequest.STATUS_ACCEPTED, patient__account_status=patient_status).order_by("pk"))


def copy_identity_to_hospitals(dry_run, out, errors):
    from apps.hospital_patients.models import HospitalPatient

    out["ready_for_verification"] = 0
    for request in _accepted(Patient.ACCOUNT_DELETE_REQUESTED):
        patient, copied = request.patient, list(request.hospital_ids_copied)
        try:
            for hospital_id in [h for h in patient.hospital_counts if h not in copied]:
                hospital = Hospital.objects.using("default").filter(pk=hospital_id).first()
                if hospital is not None and not dry_run:
                    ensure_hospital_db(hospital.db_name)
                    HospitalPatient.objects.using(hospital.db_name).filter(awpid=patient.awpid).update(
                        patient_identity_snapshot={**identity_snapshot(patient), "copied_at": timezone.now().isoformat()})
                if not dry_run:
                    copied.append(hospital_id)
                    PatientDeletionRequest.objects.using("default").filter(pk=request.pk).update(hospital_ids_copied=copied, last_error="")
            if not dry_run and set(patient.hospital_counts) <= set(copied):
                Patient.objects.using("default").filter(pk=patient.pk).update(account_status=Patient.ACCOUNT_READY_FOR_VERIFICATION)
                out["ready_for_verification"] += 1
        except Exception as exc:
            logger.exception("lifecycle: copy failed for %s", patient.awpid)
            PatientDeletionRequest.objects.using("default").filter(pk=request.pk).update(last_error=str(exc)[:500])
            errors.append(f"copy {patient.awpid}: {exc}")


# ── phase 3: verify the copies ──────────────────────────────────────────────

def verify_copies(dry_run, out, errors):
    from apps.hospital_patients.models import HospitalPatient

    out["verified"] = 0
    for request in _accepted(Patient.ACCOUNT_READY_FOR_VERIFICATION):
        patient, expected = request.patient, identity_snapshot(request.patient)
        try:
            problems = []
            for hospital_id in patient.hospital_counts:
                hospital = Hospital.objects.using("default").filter(pk=hospital_id).first()
                if hospital is None:
                    continue
                ensure_hospital_db(hospital.db_name)
                row = HospitalPatient.objects.using(hospital.db_name).filter(awpid=patient.awpid).first()
                if row is not None and {k: (row.patient_identity_snapshot or {}).get(k) for k in SNAPSHOT_FIELDS} != {k: expected[k] for k in SNAPSHOT_FIELDS}:
                    problems.append(hospital.name)
            if problems:
                raise ValueError("the copy does not match at: " + ", ".join(problems))
            if not dry_run:
                Patient.objects.using("default").filter(pk=patient.pk).update(account_status=Patient.ACCOUNT_VERIFIED)
                out["verified"] += 1
        except Exception as exc:
            logger.exception("lifecycle: verification failed for %s", patient.awpid)
            PatientDeletionRequest.objects.using("default").filter(pk=request.pk).update(last_error=str(exc)[:500])
            errors.append(f"verify {patient.awpid}: {exc}")


# ── phase 4: close the account ──────────────────────────────────────────────

def close_account(request):
    """Delete what the patient made and mark the account closed. Returns the stored files to remove once the database work is committed."""
    from apps.documents.models import Admission, BirthHistory, ClinicalEvent, DocumentBatch, GrowthMeasurement, ImmunizationRecord, LabResult, MedicalDocument

    patient = request.patient
    files = []
    with transaction.atomic(using="default"):
        own_docs = MedicalDocument.objects.using("default").filter(patient=patient, created_by_type="P", source_hospital__isnull=True)
        doc_ids = list(own_docs.values_list("pk", flat=True))
        files += [d.file_name.name for d in own_docs if d.file_name]
        # what was read from the patient's own uploads, and what they entered themselves; a hospital's own rows and documents stay
        made_by_patient = Q(document_id__in=doc_ids) | Q(document__isnull=True, source_hospital__isnull=True)
        for model in (BirthHistory, ClinicalEvent, GrowthMeasurement, ImmunizationRecord, LabResult):
            model.objects.using("default").filter(patient=patient).filter(made_by_patient).delete()
        # an admission has no source-hospital column, so only the ones read from the patient's own uploads go
        Admission.objects.using("default").filter(patient=patient, document_id__in=doc_ids).delete()
        own_docs.delete()
        DocumentBatch.objects.using("default").filter(patient=patient, b_documents__isnull=True).delete()
        PatientBooking.objects.using("default").filter(patient=patient).delete()
        RecordsPrivacy.objects.using("default").filter(patient=patient).delete()
        RecurrenceFlag.objects.using("default").filter(patient=patient).delete()
        RecordsShareRequest.objects.using("default").filter(patient=patient, status__in=[RecordsShareRequest.STATUS_PENDING, RecordsShareRequest.STATUS_APPROVED]).update(
            status=RecordsShareRequest.STATUS_ENDED, pending_download_id=None, shown_private_ids=[])
        if patient.photo:
            files.append(patient.photo.name)
        Patient.objects.using("default").filter(pk=patient.pk).update(account_status=Patient.ACCOUNT_CLOSED, photo=None)
        PatientDeletionRequest.objects.using("default").filter(pk=request.pk).update(status=PatientDeletionRequest.STATUS_COMPLETED, closed_at=timezone.now(), last_error="")
    return files


def close_accounts(dry_run, out, errors):
    from apps.documents.lib_documents import _safe_delete

    out["closed"] = 0
    for request in _accepted(Patient.ACCOUNT_VERIFIED):
        try:
            if dry_run:
                continue
            for name in close_account(request):
                try:
                    _safe_delete(name)
                except Exception:
                    logger.warning("lifecycle: could not delete the stored file %s", name, exc_info=True)
            out["closed"] += 1
        except Exception as exc:
            logger.exception("lifecycle: closing %s failed", request.patient.awpid)
            PatientDeletionRequest.objects.using("default").filter(pk=request.pk).update(last_error=str(exc)[:500])
            errors.append(f"close {request.patient.awpid}: {exc}")


# ── the run ─────────────────────────────────────────────────────────────────

def _start_batch():
    """A new batch row, or None when another run is in progress."""
    now = timezone.now()
    PatientLifecycleBatch.objects.using("default").filter(status=PatientLifecycleBatch.Status.RUNNING, started_at__lt=now - STALE_AFTER).update(
        status=PatientLifecycleBatch.Status.FAILED, finished_at=now, details={"error": "the run stopped without finishing"})
    try:
        with transaction.atomic(using="default"):
            return PatientLifecycleBatch.objects.using("default").create()
    except IntegrityError:
        return None


def run(dry_run=False):
    """One nightly run. A dry run changes nothing and leaves no batch row. Returns {"batch": id or None, "summary": {...}, "errors": [...]}."""
    batch = None
    if not dry_run:
        batch = _start_batch()
        if batch is None:
            return {"batch": None, "summary": {}, "errors": ["another run is already in progress"]}
    summary = {"dormancy": {}, "copy": {}, "verify": {}, "close": {}}
    errors = []
    try:
        mark_dormant_patients(dry_run, summary["dormancy"], errors)
        copy_identity_to_hospitals(dry_run, summary["copy"], errors)
        verify_copies(dry_run, summary["verify"], errors)
        close_accounts(dry_run, summary["close"], errors)
    except Exception as exc:
        logger.exception("lifecycle: the run failed")
        if batch is not None:
            PatientLifecycleBatch.objects.using("default").filter(pk=batch.pk).update(
                status=PatientLifecycleBatch.Status.FAILED, finished_at=timezone.now(), error_count=len(errors) + 1, details={"summary": summary, "errors": errors + [str(exc)]})
        raise
    if batch is not None:
        PatientLifecycleBatch.objects.using("default").filter(pk=batch.pk).update(
            status=PatientLifecycleBatch.Status.COMPLETED_WITH_ERRORS if errors else PatientLifecycleBatch.Status.COMPLETED,
            finished_at=timezone.now(), error_count=len(errors), details={"summary": summary, "errors": errors})
    return {"batch": batch.pk if batch else None, "summary": summary, "errors": errors}
