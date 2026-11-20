"""python manage.py load_patient_seed seeds/patient_9000030000.json [--apply]

Adds what `export_patient_seed` wrote to this server. A row that is already here is left alone; a row that is not is created, with the number counters moved on past
the numbers that came in. The doctor, branch, department and price-list services the records point at must already exist here (found by name or phone): if one does
not, nothing is written, unless --allow-missing-hospitals is given: then a hospital that is missing only leaves the "came from hospital" label blank. Without --apply it only shows what it would do and changes nothing."""
import json
from collections import Counter, defaultdict
from contextlib import ExitStack
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.hospital_master import patient_seed as seed
from apps.hospital_master.models import Hospital
from apps.hospital_master.services import ensure_hospital_db
from core.db_router import set_hospital_db


class Command(BaseCommand):
    help = "Add the records in a patient seed file to this server (a dry run unless --apply)."

    def add_arguments(self, p):
        p.add_argument("file")
        p.add_argument("--apply", action="store_true", help="write the changes (without it, nothing is changed)")
        p.add_argument("--allow-missing-hospitals", action="store_true",
                       help="a record that says which hospital it came from keeps that blank when the hospital is not on this server (and says which), instead of stopping")

    def handle(self, *a, **o):
        path = Path(o["file"])
        if not path.exists():
            raise CommandError(f"{path} not found.")
        data = json.loads(path.read_text(encoding="utf-8"))
        here = {h.hospital_code: h for h in Hospital.objects.using("default").filter(is_active=True)}
        missing = [code for code in data["hospitals"] if code not in here]
        if missing:
            raise CommandError("These hospitals are not on this server: " + ", ".join(missing))
        codes_to_pk = {code: h.pk for code, h in here.items()}
        for code in data["hospitals"]:
            ensure_hospital_db(here[code].db_name)

        stats = {"created": Counter(), "existing": Counter(), "skipped": Counter()}
        try:
            with ExitStack() as stack:
                for alias in ["default", *[here[c].db_name for c in data["hospitals"]]]:
                    stack.enter_context(transaction.atomic(using=alias))
                seed.load_block("default", None, data["shared"], codes_to_pk, stats, o["allow_missing_hospitals"])
                for code, block in data["hospitals"].items():
                    set_hospital_db(here[code].db_name)            # a model's own checks read related rows through the router, which needs to know the hospital
                    try:
                        seed.load_block(here[code].db_name, here[code].db_name, block, codes_to_pk, stats, o["allow_missing_hospitals"])
                    finally:
                        set_hospital_db(None)
                if not o["apply"]:
                    for alias in ["default", *[here[c].db_name for c in data["hospitals"]]]:
                        transaction.set_rollback(True, using=alias)
        except seed.SeedError as exc:
            raise CommandError(str(exc))

        if stats.get("blank"):
            self.stdout.write(self.style.WARNING("Hospitals not on this server, so \"came from hospital\" was left blank for: " + ", ".join(sorted(stats["blank"]))))
        for name in ("created", "existing", "skipped"):
            c = stats[name]
            self.stdout.write(f"{name:9}: " + (", ".join(f"{k.split('.')[-1]} {v}" for k, v in sorted(c.items())) or "none"))
        self.stdout.write(self.style.SUCCESS("Applied." if o["apply"] else "Dry run only: nothing was changed. Run again with --apply to write it."))
