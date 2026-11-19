"""python manage.py seed_billing_demo [--hospital cp_aayug_clinic]

Demo billing data for each hospital database (or the one named): service categories, a price list, payment modes and a few invoices with
lines and payments for the hospital's own patients. Safe to run again: what already exists is left alone and the demo invoices are made once."""
from decimal import Decimal

from django.core.management.base import BaseCommand
from django.db import transaction

from apps.opd.models import Appointment
from apps.billing.models import ServiceCategory, BillingService, Invoice
from apps.billing.services import add_line, add_payment
from apps.hospital_master.models import Hospital
from apps.hospital_master.services import ensure_hospital_db
from apps.hospital_patients.models import HospitalPatient
from apps.hospital_setup.models import Branch, NextNumber, OptionList, StaffUser

DEMO_NOTE = "Demo data"

CATEGORIES = ["Consultation", "Procedure", "Tests", "Vaccination", "Other"]

SERVICES = [   # category, code, name, price, tax %
    ("Consultation", "CON-GEN", "General Consultation", "500", "0"),
    ("Consultation", "CON-FUP", "Follow-up Consultation", "300", "0"),
    ("Consultation", "CON-SPL", "Specialist Consultation", "800", "0"),
    ("Procedure", "PRC-DRS", "Wound Dressing", "200", "5"),
    ("Procedure", "PRC-INJ", "Injection Administration", "100", "0"),
    ("Procedure", "PRC-NEB", "Nebulisation", "250", "5"),
    ("Tests", "LAB-CBC", "Complete Blood Count", "350", "5"),
    ("Tests", "LAB-FBS", "Blood Sugar (Fasting)", "120", "0"),
    ("Tests", "LAB-URN", "Urine Routine", "150", "0"),
    ("Tests", "LAB-LIP", "Lipid Profile", "600", "5"),
    ("Tests", "RAD-CXR", "X-Ray Chest", "500", "5"),
    ("Vaccination", "VAC-POL", "Oral Polio Vaccine", "150", "0"),
    ("Vaccination", "VAC-MMR", "MMR Vaccine", "700", "5"),
    ("Vaccination", "VAC-HEB", "Hepatitis B Vaccine", "400", "5"),
    ("Other", "OTH-REG", "Registration Fee", "100", "0"),
]

PAYMENT_MODES = ["Cash", "Card", "UPI", "Online", "Credit"]

# (lines as (service code, quantity), how much is paid: "all", an amount, or None)
INVOICES = [
    ([("CON-GEN", 1), ("LAB-CBC", 1)], "all", "Cash"),
    ([("CON-FUP", 1), ("LAB-LIP", 1), ("LAB-FBS", 1)], "400", "UPI"),
    ([("CON-GEN", 1), ("PRC-INJ", 2)], None, None),
    ([("VAC-MMR", 1), ("CON-GEN", 1)], "all", "Card"),
]


class Command(BaseCommand):
    help = "Add demo billing data (categories, price list, payment modes, invoices and payments) to the hospital databases."

    def add_arguments(self, parser):
        parser.add_argument("--hospital", help="Only this hospital database (e.g. cp_aayug_clinic).")

    def handle(self, *args, **options):
        hospitals = Hospital.objects.using("default").filter(is_active=True)
        if options.get("hospital"):
            hospitals = hospitals.filter(db_name=options["hospital"])
        for hospital in hospitals:
            ensure_hospital_db(hospital.db_name)
            with transaction.atomic(using=hospital.db_name):
                self._seed(hospital)

    def _seed(self, hospital):
        db = hospital.db_name
        for order, name in enumerate(CATEGORIES):
            ServiceCategory.objects.using(db).get_or_create(name=name, defaults={"sort_order": order})
        categories = {c.name: c for c in ServiceCategory.objects.using(db).all()}
        for category, code, name, price, tax in SERVICES:
            if not BillingService.objects.using(db).filter(code=code).exists() and not BillingService.objects.using(db).filter(name=name).exists():
                BillingService.objects.using(db).create(name=name, code=code, category=categories[category], unit_price=Decimal(price), tax_rate=Decimal(tax))
        BillingService.objects.using(db).filter(code="OTH-REG").update(is_registration_fee=True)    # the demo registration fee is added to a new patient's first bill
        for order, mode in enumerate(PAYMENT_MODES):
            OptionList.objects.using(db).get_or_create(
                list_type=OptionList.LIST_PAYMENT_MODE, value=mode, defaults={"label": mode, "is_system": True, "sort_order": order})

        made = skipped = 0
        branch = Branch.objects.using(db).first()
        staff = StaffUser.objects.using(db).order_by("pk").first()
        patients = list(HospitalPatient.objects.using(db).order_by("pk")[:len(INVOICES)])
        if branch and patients and not Invoice.objects.using(db).filter(notes=DEMO_NOTE).exists():
            for number, (patient, (lines, paid, mode)) in enumerate(zip(patients, INVOICES), start=1):
                # a bill is only ever for a visit: the demo bill goes on a visit the patient already has, and a patient with no visit gets none
                visit = Appointment.objects.using(db).filter(patient=patient).exclude(status=Appointment.STATUS_CANCELLED).select_related("branch_department").order_by("pk").first()
                if visit is None:
                    skipped += 1
                    continue
                invoice_number, _ = NextNumber.next(visit.branch_department.branch_id, "invoice", db)
                invoice = Invoice.objects.using(db).create(
                    patient=patient, appointment=visit, branch_id=visit.branch_department.branch_id, invoice_number=invoice_number, notes=DEMO_NOTE,
                    created_by_id=staff.pk if staff else None)
                for code, quantity in lines:
                    service = BillingService.objects.using(db).get(code=code)
                    add_line(invoice, db, {"quantity": quantity}, service)
                if paid is None:
                    made += 1
                    continue                                    # left as a draft
                invoice.status = Invoice.STATUS_ISSUED
                invoice.issued_at = invoice.created_at
                invoice.save(using=db, update_fields=["status", "issued_at"])
                amount = invoice.total_amount if paid == "all" else Decimal(paid)
                add_payment(invoice, db, amount, mode, f"DEMO-{invoice.pk}", staff.pk if staff else None)
                made += 1
        self.stdout.write(f"{hospital.name} ({db}): {ServiceCategory.objects.using(db).count()} categories, "
                          f"{BillingService.objects.using(db).count()} services, {made} demo invoices added"
                          + (f", {skipped} skipped (the patient has no visit to bill)." if skipped else "."))
