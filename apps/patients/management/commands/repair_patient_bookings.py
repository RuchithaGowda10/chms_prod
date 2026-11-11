"""Management command: repair_patient_bookings — give every appointment a patient can see in their login its row in the patient's booking list.

The list a patient sees (My Appointments) reads a row written when the appointment is made. If that write failed once (it is allowed to fail without stopping the
booking) the appointment is real at the hospital but never appears for the patient. This finds those appointments and writes the missing rows. Safe to run again.

    python manage.py repair_patient_bookings [--hospital-id N] [--dry-run]
"""
from django.core.management.base import BaseCommand

from apps.hospital_master.models import Hospital
from apps.hospital_master.services import ensure_hospital_db


class Command(BaseCommand):
    help = "Write the missing patient booking rows for appointments that exist at a hospital but not in the patient's list."

    def add_arguments(self, parser):
        parser.add_argument("--hospital-id", type=int, help="Only this hospital.")
        parser.add_argument("--dry-run", action="store_true", help="Count what is missing without writing.")

    def handle(self, *args, **opts):
        from apps.opd.models import Appointment
        from apps.patients.models import PatientBooking
        from apps.patients.services import sync_patient_booking

        hospitals = Hospital.objects.using("default").filter(is_active=True)
        if opts.get("hospital_id"):
            hospitals = hospitals.filter(pk=opts["hospital_id"])
        missing_total = fixed_total = 0
        for hospital in hospitals:
            try:
                ensure_hospital_db(hospital.db_name)
            except Exception as exc:  # a hospital whose database is not reachable is reported, not fatal
                self.stderr.write(f"{hospital.name}: database not reachable ({exc})")
                continue
            have = set(PatientBooking.objects.using("default").filter(hospital=hospital).values_list("appointment_id", flat=True))
            missing = [a for a in Appointment.objects.using(hospital.db_name).select_related("patient", "doctor") if a.pk not in have]
            fixed = 0
            if not opts["dry_run"]:
                for appointment in missing:
                    sync_patient_booking(appointment, hospital.db_name)
                have_now = set(PatientBooking.objects.using("default").filter(hospital=hospital).values_list("appointment_id", flat=True))
                fixed = sum(1 for a in missing if a.pk in have_now)
            self.stdout.write(f"{hospital.name}: {len(missing)} appointment(s) without a booking row, {fixed} repaired"
                              f" ({len(missing) - fixed} have no portal account to show them to)." if not opts["dry_run"]
                              else f"{hospital.name}: {len(missing)} appointment(s) without a booking row.")
            missing_total += len(missing)
            fixed_total += fixed
        self.stdout.write(f"Done: {missing_total} found, {fixed_total} repaired.")
