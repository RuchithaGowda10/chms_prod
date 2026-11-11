"""Management command: run_patient_lifecycle

Runs the patient lifecycle batch (dormancy marking and account closures) by hand, the same function the nightly task runs.
  --dry-run            report what would happen and change nothing
  --register-schedule  create the daily schedule for Celery beat, 02:00 unless --at HH:MM is given (does not run the batch)"""

import json

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from apps.patients import patient_lifecycle


class Command(BaseCommand):
    help = "Run the patient lifecycle batch: mark dormant hospital patients inactive and carry out accepted account deletions"

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true", help="Show what would happen without changing anything")
        parser.add_argument("--register-schedule", action="store_true", help="Create the daily schedule for Celery beat (default 02:00, see --at), then stop")
        parser.add_argument("--at", default="02:00", help="Time of day for --register-schedule, 24-hour HH:MM (default 02:00)")

    def handle(self, *args, **options):
        if options["register_schedule"]:
            return self._register_schedule(options["at"])
        result = patient_lifecycle.run(dry_run=options["dry_run"])
        self.stdout.write(json.dumps(result, indent=2, default=str))
        if result["errors"]:
            self.stderr.write(self.style.WARNING(f"{len(result['errors'])} problem(s), see above."))

    def _register_schedule(self, at="02:00"):
        try:
            from django_celery_beat.models import CrontabSchedule, PeriodicTask
        except ImportError:
            raise CommandError("django_celery_beat is not installed.")
        try:
            hour, minute = (int(x) for x in at.split(":"))
            assert 0 <= hour < 24 and 0 <= minute < 60
        except (ValueError, AssertionError):
            raise CommandError("--at must be a time like 17:50 (24-hour).")
        schedule, _ = CrontabSchedule.objects.get_or_create(minute=str(minute), hour=str(hour), day_of_week="*", day_of_month="*", month_of_year="*", timezone=settings.TIME_ZONE)
        _, created = PeriodicTask.objects.update_or_create(
            name="Patient lifecycle batch", defaults={"task": "apps.patients.tasks.nightly_patient_lifecycle", "crontab": schedule, "enabled": True})
        self.stdout.write(self.style.SUCCESS(f"Daily {hour:02d}:{minute:02d} ({settings.TIME_ZONE}) schedule {'created' if created else 'updated'}."))
