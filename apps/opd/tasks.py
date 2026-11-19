"""apps/opd/tasks.py — the one step after an encounter is signed that talks to an outside server (the
hospital's own SMTP account), so it runs off the request/response cycle instead of delaying the doctor's screen.

A Celery worker is a separate process: it never receives the live model instances or raw PDF bytes the request
had in memory, only plain arguments, so this task re-fetches everything itself before handing off to the same
decision logic (email on file? hospital's mailbox verified? anything to attach?) the request-side code would
use if it ran inline."""

import logging

from celery import shared_task

logger = logging.getLogger(__name__)


@shared_task(
    bind=True, autoretry_for=(Exception,), retry_backoff=True, retry_backoff_max=300,
    retry_jitter=True, max_retries=3, acks_late=True, reject_on_worker_lost=True, ignore_result=True,
)
def email_visit_documents_task(self, encounter_id, db, hospital_id, prescription_doc_id=None, note_doc_id=None):
    from apps.documents.models import MedicalDocument
    from apps.opd.archive import email_visit_documents_to_patient
    from apps.opd.models import OPDEncounter

    enc = (OPDEncounter.objects.using(db).select_related("appointment__patient")
           .filter(pk=encounter_id).first())
    if enc is None:
        logger.warning("email_visit_documents_task: encounter %s no longer exists (db=%s)", encounter_id, db)
        return

    prescription_doc = MedicalDocument.objects.using("default").filter(pk=prescription_doc_id).first() if prescription_doc_id else None
    note_doc = MedicalDocument.objects.using("default").filter(pk=note_doc_id).first() if note_doc_id else None

    email_visit_documents_to_patient(enc, db, hospital_id, prescription_doc, note_doc)
