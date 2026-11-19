"""python manage.py backfill_consent_documents [--hospital cp_aayug_clinic] [--apply]

Gives every patient a copy of each consent form they signed before consents were shown in their records: the signed PDF is copied to
patients/<awpid>/consents/ and a "Consent" document is added to their records, dated the day the form was answered. A record that already has its
document is skipped, so the command can be run again. Without --apply it only reports what it would do."""
import logging

from django.core.management.base import BaseCommand

from apps.documents.lib_documents import source_uuid
from apps.documents.models import MedicalDocument
from apps.hospital_master.models import Hospital
from apps.hospital_master.services import ensure_hospital_db
from apps.hospital_setup.consent_services import share_with_patient
from apps.hospital_setup.models import ConsentRecord

logger = logging.getLogger(__name__)


class Command(BaseCommand):
    help = "Add a Consent document to each patient's records for every consent form signed before this feature."

    def add_arguments(self, parser):
        parser.add_argument("--hospital", help="Only this hospital database.")
        parser.add_argument("--apply", action="store_true", help="Make the changes (the default is to report only).")

    def handle(self, *args, **options):
        hospitals = Hospital.objects.using("default").filter(is_active=True)
        if options.get("hospital"):
            hospitals = hospitals.filter(db_name=options["hospital"])
        for hospital in hospitals:
            db = hospital.db_name
            ensure_hospital_db(db)
            todo = failed = 0
            for record in ConsentRecord.objects.using(db).select_related("patient", "form").order_by("pk"):
                source_id = source_uuid(f"{db}:consent:{record.pk}")
                if MedicalDocument.objects.using("default").filter(source_type=MedicalDocument.Source.CONSENT, source_id=source_id).exists():
                    continue
                todo += 1
                if options["apply"] and share_with_patient(db, hospital, record.patient, record) is None:
                    failed += 1
            verb = "done" if options["apply"] else "would add"
            self.stdout.write(f"{hospital.name} ({db}): {verb} {todo} consent documents; {failed} failed.")
