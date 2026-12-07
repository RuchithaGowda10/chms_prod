"""apps/ipd/tasks.py — the LLM writes discharge summary sections off the request (each call can take many seconds); the work is in services."""
import logging

from celery import shared_task

logger = logging.getLogger(__name__)


@shared_task(bind=True, soft_time_limit=600, time_limit=660, acks_late=True, reject_on_worker_lost=True, ignore_result=True)
def generate_summary_task(self, db, hospital_id, summary_id, keys, diagnoses=False):
    from apps.hospital_master.services import ensure_hospital_db
    from apps.ipd import services

    ensure_hospital_db(db)
    try:
        services.generate_sections(db, summary_id, keys, diagnoses)
    except Exception:
        # nothing is retried (the doctor can ask again); sections left "generating" are marked failed so the screen does not wait forever
        logger.exception("ipd: writing summary %s failed (%s)", summary_id, db)
        from apps.ipd.models import DischargeSummary
        summary = DischargeSummary.objects.using(db).filter(pk=summary_id).first()
        if summary is not None:
            for x in summary.sections:
                if x.get("state") == "generating":
                    x["state"], x["error"] = "failed", "Could not write this section. Try again or write it by hand."
            content = dict(summary.content or {})
            if content.pop("suggesting", None):
                content["suggest_error"] = "Could not suggest diagnoses."
            summary.content = content
            summary.save(using=db, update_fields=["sections", "content", "updated_at"])
