"""Management command: backfill_hospital_counts

Fills patient.hospital_counts for patients who were linked to hospitals before it existed: reads each hospital's patient rows once and notes the hospital
on the shared patient. Safe to run again."""

from django.core.management.base import BaseCommand

from apps.hospital_master.models import Hospital
from apps.hospital_master.services import ensure_hospital_db
from apps.hospital_patients.models import HospitalPatient
from apps.patients.patient_lifecycle import link_hospital


class Command(BaseCommand):
    help = "Record on each shared patient which hospitals already hold them"

    def handle(self, *args, **options):
        for hospital in Hospital.objects.using("default").all():
            ensure_hospital_db(hospital.db_name)
            awpids = list(HospitalPatient.objects.using(hospital.db_name).values_list("awpid", flat=True))
            for awpid in awpids:
                link_hospital(awpid, hospital.pk)
            self.stdout.write(f"{hospital.name}: {len(awpids)} patient(s)")
