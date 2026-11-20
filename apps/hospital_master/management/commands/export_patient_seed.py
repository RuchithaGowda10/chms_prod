"""python manage.py export_patient_seed --mobile 9000030000 [--out seeds/patient_9000030000.json]

Writes the records that already exist for one mobile number and the family linked to it (shared records, and each hospital's own records for them) to one JSON file,
so the same data can be added to another server with `load_patient_seed`. Nothing is created or changed. Password hashes and login times are never written.
Files kept in the bucket (documents, photos) are not copied: the server has to use the same bucket and folder."""
import json
from collections import Counter
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError

from apps.hospital_master import patient_seed as seed
from apps.hospital_master.models import Hospital
from apps.hospital_master.services import ensure_hospital_db
from apps.hospital_patients.models import HospitalPatient
from apps.patients.models import Patient


class Command(BaseCommand):
    help = "Export the existing records of one patient and their family to a JSON file."

    def add_arguments(self, p):
        p.add_argument("--mobile", required=True, help="the patient's mobile number, e.g. 9000030000")
        p.add_argument("--out", default="", help="file to write (default: seeds/patient_<mobile>.json)")
        p.add_argument("--journey-only", action="store_true", help="only this person's own health journey (records and timeline): no family, visits, bills or bookings")

    def handle(self, *a, **o):
        identity = Patient.objects.using("default").filter(mobile=o["mobile"]).first()
        if identity is None:
            raise CommandError(f"No patient with mobile {o['mobile']}.")
        family = [] if o["journey_only"] else list(Patient.objects.using("default").filter(guardian_mobile=o["mobile"]).exclude(pk=identity.pk).order_by("date_of_birth"))
        people = [identity, *family]
        awpids = [p.awpid for p in people]
        hospitals = list(Hospital.objects.using("default").filter(is_active=True).order_by("pk"))
        codes = {h.pk: h.hospital_code for h in hospitals}

        out = {"version": 1, "mobile": o["mobile"], "awpids": awpids, "shared": None, "hospitals": {}}
        found = seed.collect("default", people, shared=True, exclude=seed.NOT_JOURNEY if o["journey_only"] else ())
        out["shared"] = seed.export_block("default", found, None, codes)
        counts = {"shared": Counter({m._meta.label: len(v) for m, v in found.items()})}

        for h in [] if o["journey_only"] else hospitals:
            ensure_hospital_db(h.db_name)
            roots = list(HospitalPatient.objects.using(h.db_name).filter(awpid__in=awpids))
            if not roots:
                continue
            found = seed.collect(h.db_name, roots, shared=False)
            out["hospitals"][h.hospital_code] = seed.export_block(h.db_name, found, h.db_name, codes)
            counts[h.hospital_code] = Counter({m._meta.label: len(v) for m, v in found.items()})
            for m in found:
                if m._meta.many_to_many:
                    self.stderr.write(f"Warning: {m._meta.label} has many-to-many fields; those links are not exported.")

        path = Path(o["out"] or f"seeds/patient_{o['mobile']}.json")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(seed.dumps(out), encoding="utf-8")
        for where, c in counts.items():
            self.stdout.write(f"{where}: " + ", ".join(f"{k.split('.')[-1]} {v}" for k, v in sorted(c.items())))
        self.stdout.write(self.style.SUCCESS(f"Wrote {path} ({path.stat().st_size // 1024} KB): {len(people)} people, {len(out['hospitals'])} hospital(s)."))
