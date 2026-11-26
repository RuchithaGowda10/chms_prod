"""Management command: apply_retention

Counts the platform's records that are past their retention period (set in Platform admin > Data protection > Retention), and with --erase deletes them
when the mode there is also "erase". Without --erase it only reports. --register-schedule creates the nightly Celery beat entry (02:30 unless --at)."""
import json

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from apps.hospital_master.platform_settings import get_retention
from apps.patients import retention


class Command(BaseCommand):
    help = "Report (or, with --erase and mode 'erase', delete) platform records older than their retention period"

    def add_arguments(self, parser):
        parser.add_argument("--erase", action="store_true", help="Delete what is due, but only if the mode in Data protection is also 'erase'")
        parser.add_argument("--register-schedule", action="store_true", help="Create the nightly schedule for Celery beat, then stop")
        parser.add_argument("--at", default="02:30", help="Time of day for --register-schedule, 24-hour HH:MM (default 02:30)")

    def handle(self, *args, **options):
        if options["register_schedule"]:
            return self._register(options["at"])
        cfg = get_retention()
        erase = options["erase"] and cfg["mode"] == "erase"
        if options["erase"] and not erase:
            self.stdout.write(self.style.WARNING("The mode in Data protection is 'report', so nothing will be erased."))
        self.stdout.write(json.dumps({"periods": cfg["periods"], "mode": cfg["mode"], "result": retention.run(cfg["periods"], erase=erase)}, indent=2))

    def _register(self, at):
        try:
            from django_celery_beat.models import CrontabSchedule, PeriodicTask
        except ImportError:
            raise CommandError("django_celery_beat is not installed.")
        try:
            hour, minute = (int(x) for x in at.split(":"))
            assert 0 <= hour < 24 and 0 <= minute < 60
        except (ValueError, AssertionError):
            raise CommandError("--at must be a time like 02:30 (24-hour).")
        schedule, _ = CrontabSchedule.objects.get_or_create(minute=str(minute), hour=str(hour), day_of_week="*", day_of_month="*", month_of_year="*", timezone=settings.TIME_ZONE)
        _, created = PeriodicTask.objects.update_or_create(name="Retention check", defaults={"task": "apps.patients.tasks.nightly_retention", "crontab": schedule, "enabled": True})
        self.stdout.write(self.style.SUCCESS(f"Nightly {hour:02d}:{minute:02d} ({settings.TIME_ZONE}) schedule {'created' if created else 'updated'}."))
