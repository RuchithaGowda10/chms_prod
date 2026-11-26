"""Celery task of the patient lifecycle batch: orchestration only, the work is in patient_lifecycle.py."""
from celery import shared_task

from apps.patients import patient_lifecycle


@shared_task(ignore_result=True)
def nightly_patient_lifecycle():
    """Run once a night (register the schedule with `manage.py run_patient_lifecycle --register-schedule`)."""
    return patient_lifecycle.run()


@shared_task(ignore_result=True)
def nightly_retention():
    """Once a night (register with `manage.py apply_retention --register-schedule`): count what is past its retention period, and erase it only when the
    platform administrator has switched the mode to 'erase'. With no periods set it does nothing."""
    from apps.hospital_master.platform_settings import get_retention
    from apps.patients import retention
    cfg = get_retention()
    return retention.run(cfg["periods"], erase=cfg["mode"] == "erase")
