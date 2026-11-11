"""Celery task of the patient lifecycle batch: orchestration only, the work is in patient_lifecycle.py."""
from celery import shared_task

from apps.patients import patient_lifecycle


@shared_task(ignore_result=True)
def nightly_patient_lifecycle():
    """Run once a night (register the schedule with `manage.py run_patient_lifecycle --register-schedule`)."""
    return patient_lifecycle.run()
