"""Management command: provision_hospital"""

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.utils.text import slugify

from apps.hospital_master.models import Hospital, Subscription
from apps.hospital_master.services import parameters_of
from apps.hospital_master.services import create_hospital_database, run_hospital_migrations


class Command(BaseCommand):
    help = "Provision a new hospital hospital"

    def add_arguments(self, parser):
        parser.add_argument("--name", required=True, help="Hospital display name")
        parser.add_argument("--hospital-code", default=None,
                            help="Hospital code slug (auto-derived from name if omitted)")
        parser.add_argument("--city", default="")
        parser.add_argument("--state", default="")
        parser.add_argument("--gstin", default="")
        parser.add_argument("--admin-mobile", required=True, dest="admin_mobile")
        parser.add_argument("--admin-email", required=False, default="", dest="admin_email")
        parser.add_argument("--max-users", type=int, required=True, dest="max_users",
                            help="How many staff logins the hospital may have (the hospital admin included)")
        parser.add_argument("--max-branches", type=int, default=1, dest="max_branches")
        parser.add_argument("--ipd", action="store_true", help="IPD inclusive: without it the hospital gets OPD only")
        parser.add_argument("--max-beds", type=int, default=0, dest="max_beds", help="Licensed beds (needed with --ipd)")

    def handle(self, *args, **options):
        name = options["name"]
        hospital_code = options["hospital_code"] or slugify(name)
        city = options["city"]
        state = options["state"]
        gstin = options["gstin"]
        admin_mobile = options["admin_mobile"]
        admin_email = options["admin_email"] or None
        max_users, max_branches, ipd, max_beds = options["max_users"], options["max_branches"], options["ipd"], options["max_beds"]
        if max_users < 1 or max_branches < 1:
            raise CommandError("--max-users and --max-branches must be at least 1.")
        if ipd and max_beds < 1:
            raise CommandError("IPD inclusive needs --max-beds of at least 1.")
        if not ipd and max_beds:
            raise CommandError("--max-beds is only for an IPD-inclusive hospital (add --ipd).")
        licence = f"{max_users} users, {max_branches} branches, " + (f"IPD with {max_beds} beds" if ipd else "OPD only")

        # Derive db_name from hospital_code
        db_name = hospital_code.replace("-", "_").replace(" ", "_").lower()
        db_name = f"{settings.HOSPITAL_DB_PREFIX}{db_name}"

        self.stdout.write(f"\n{'='*60}")
        self.stdout.write(f"  Provisioning: {name}")
        self.stdout.write(f"  Hospital code:    {hospital_code}")
        self.stdout.write(f"  DB Name:      {db_name}")
        self.stdout.write(f"  Licence:      {licence}")
        self.stdout.write(f"{'='*60}\n")

        # ── 1. Validate uniqueness ────────────────────────────────────
        if Hospital.objects.filter(hospital_code=hospital_code).exists():
            raise CommandError(f"Hospital with hospital_code '{hospital_code}' already exists.")
        if Hospital.objects.filter(db_name=db_name).exists():
            raise CommandError(f"Hospital with db_name '{db_name}' already exists.")

        # ── 2. Create Hospital ─────────────────────────────────────────
        self.stdout.write("[ 1/5 ] Creating Hospital record...")
        hospital = Hospital.objects.create(
            name=name,
            hospital_code=hospital_code,
            db_name=db_name,
            city=city,
            state=state,
            gstin=gstin,
            is_active=True,
        )
        self.stdout.write(self.style.SUCCESS(f"    Hospital created (id={hospital.pk})"))

        parameters_of(hospital)

        # ── 3. Create Subscription ───────────────────────────────────
        self.stdout.write("[ 2/5 ] Creating Subscription...")
        Subscription.objects.create(hospital=hospital, status="active", max_users=max_users, max_branches=max_branches,
                                    ipd_enabled=ipd, max_beds=max_beds if ipd else 0)
        self.stdout.write(self.style.SUCCESS(f"    Subscription created: {licence}"))

        # ── 4. Create PostgreSQL database ────────────────────────────
        self.stdout.write(f"[ 3/5 ] Creating database '{db_name}'...")
        try:
            create_hospital_database(db_name)
            self.stdout.write(self.style.SUCCESS("    Database created"))
        except Exception as e:
            hospital.delete()
            raise CommandError(f"Failed to create database: {e}")

        # ── 5. Run hospital migrations ─────────────────────────────────
        self.stdout.write("[ 4/5 ] Running hospital migrations...")
        try:
            run_hospital_migrations(db_name)
            self.stdout.write(self.style.SUCCESS("    Migrations complete"))
        except Exception as e:
            raise CommandError(f"Migration failed: {e}")

        # ── 6. Create hospital admin StaffUser ───────────────────────
        self.stdout.write("[ 5/5 ] Creating hospital admin user...")
        from apps.hospital_setup.models import DEMO_PASSWORD
        temp_password = DEMO_PASSWORD
        try:
            from apps.hospital_setup.staff_services import create_staff, next_employee_id, set_login_password
            admin = create_staff(
                db_name, hospital.pk, "hospital_admin",
                phone=admin_mobile, email=admin_email or None, employee_id=next_employee_id(db_name),
                first_name="Hospital", last_name="Admin",
            )
            set_login_password(admin, temp_password)
            self.stdout.write(self.style.SUCCESS(f"    Admin user created: {admin_mobile}"))
        except Exception as e:
            self.stdout.write(self.style.WARNING(f"    StaffUser creation failed: {e}"))
            self.stdout.write(self.style.WARNING("    You can create the admin via the API later."))

        # ── Done ─────────────────────────────────────────────────────
        self.stdout.write("\n" + "=" * 60)
        self.stdout.write(self.style.SUCCESS("  ✓ HOSPITAL PROVISIONED SUCCESSFULLY"))
        self.stdout.write("=" * 60)
        self.stdout.write(f"  Hospital:      {name}")
        self.stdout.write(f"  Hospital code:     {hospital_code}")
        self.stdout.write(f"  DB Name:       {db_name}")
        self.stdout.write(f"  Admin Mobile:  {admin_mobile}")
        self.stdout.write(f"  Temp Password: {temp_password}")
        self.stdout.write(f"  Licence:       {licence}")
        self.stdout.write("")
        self.stdout.write("  Login at the frontend with:")
        self.stdout.write(f"    Hospital code: {hospital_code}")
        self.stdout.write(f"    Mobile:    {admin_mobile}")
        self.stdout.write(f"    Password:  {temp_password}")
        self.stdout.write("=" * 60 + "\n")
