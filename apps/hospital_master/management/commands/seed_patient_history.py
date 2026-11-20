"""seed_patient_history — a full, realistic history for one patient and their family, at one hospital.

    python manage.py seed_patient_history --mobile 9000030000 --hospital prashants-hospital
    python manage.py seed_patient_history --mobile 9000030000 --hospital prashants-hospital --reset      (remove what this command made, then stop)

For the person with that mobile number and every family member linked to it, this registers them at the hospital (if they are not yet) and gives each:
past visits (vitals, SOAP note, diagnoses, signed prescription, bill with payments), a visit today, upcoming visits, and a cancelled and a no-show visit.
Everything goes through the app's own services and models, so screens, reports and the patient portal read it like real data. The visits carry a marker in
their notes, so running it twice does nothing and --reset removes exactly what it made."""
from datetime import date, datetime, time, timedelta
from decimal import Decimal

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

SEED_TAG = "seed:patient-history"

# One entry per visit. d = days ago (negative: in the future). st = how it ends: done | waiting | vitals_done | scheduled | cancelled | no_show.
# pay = how much of the bill was paid: "full" | "part" | "none" with the mode. Vitals/BP etc. are what the nurse would have taken.
SCRIPTS = {
    "Arohi Sharma": [
        dict(d=330, t="10:00", st="done", cc="Headache and dizziness for a week", v=dict(systolic_bp=152, diastolic_bp=96, pulse_rate=82, temperature="98.4", spo2=98, weight_kg="68.5", height_cm="158", blood_sugar_rbs=104),
             s="Headache mostly in the mornings, occasional dizziness, no vomiting. Mother is hypertensive.", o="BP 152/96 on two readings. Heart sounds normal, no focal deficit.",
             a="Essential hypertension, stage 1", p="Start amlodipine, low salt diet, repeat BP in two weeks.", dx=[("I10", "Essential (primary) hypertension")],
             rx=[("Amlodipine", "5 mg", "od", 30, 30, "After breakfast")], adv="Reduce salt, walk 30 minutes daily, check BP at home.", fu=14, inv="Lipid profile, fasting sugar, serum creatinine", pay=("full", "upi")),
        dict(d=316, t="11:15", st="done", typ="followup", cc="BP review", v=dict(systolic_bp=138, diastolic_bp=88, pulse_rate=76, temperature="98.2", spo2=99, weight_kg="68.0", height_cm="158", blood_sugar_rbs=98),
             s="Headaches settled. Taking tablets daily. Home BP around 135/85.", o="BP 138/88. Reports reviewed: lipid profile borderline, creatinine normal.",
             a="Hypertension, improving", p="Continue amlodipine. Diet advice repeated. Review in three months.", dx=[("I10", "Essential (primary) hypertension")],
             rx=[("Amlodipine", "5 mg", "od", 90, 90, "After breakfast")], adv="Continue the same dose; do not stop without advice.", fu=90, pay=("full", "cash")),
        dict(d=170, t="09:45", st="done", cc="Fever with body ache for three days", v=dict(systolic_bp=126, diastolic_bp=82, pulse_rate=96, temperature="101.4", spo2=97, weight_kg="67.0", height_cm="158", respiratory_rate=18, blood_sugar_rbs=110),
             s="Fever, body ache, sore throat, mild cough.", o="Throat congested, chest clear, no rash.", a="Viral fever with pharyngitis", p="Symptomatic treatment, fluids, rest.",
             dx=[("J02.9", "Acute pharyngitis, unspecified")], rx=[("Paracetamol", "650 mg", "td", 3, 9, "After food"), ("Cetirizine", "10 mg", "nocte", 5, 5, "At bedtime")],
             adv="Plenty of fluids. Return if fever lasts beyond three days.", pay=("full", "upi")),
        dict(d=34, t="10:30", st="done", typ="followup", cc="Three-monthly BP check", v=dict(systolic_bp=130, diastolic_bp=84, pulse_rate=74, temperature="98.3", spo2=99, weight_kg="66.5", height_cm="158", blood_sugar_rbs=96),
             s="No symptoms. Takes amlodipine daily. Walks regularly.", o="BP 130/84. Weight down 2 kg since the first visit.", a="Hypertension, controlled", p="Continue the same treatment. Repeat blood tests before next review.",
             dx=[("I10", "Essential (primary) hypertension")], rx=[("Amlodipine", "5 mg", "od", 90, 90, "After breakfast")], adv="Keep up the walking and the low-salt diet.", fu=90,
             inv="Lipid profile, HbA1c", pay=("full", "card")),
        dict(d=0, t="11:00", st="waiting", cc="Knee pain for two weeks"),
        dict(d=-12, t="10:15", st="scheduled", typ="followup", cc="Review of blood test reports"),
    ],
    "Aarav": [
        dict(d=200, t="16:00", st="done", cc="Sore throat and fever since yesterday", v=dict(systolic_bp=108, diastolic_bp=68, pulse_rate=92, temperature="101.8", spo2=98, weight_kg="46.0", height_cm="160", respiratory_rate=20),
             s="Sore throat, pain on swallowing, fever.", o="Tonsils enlarged with exudate. No neck stiffness.", a="Acute tonsillitis", p="Antibiotic course, warm saline gargles.",
             dx=[("J03.9", "Acute tonsillitis, unspecified")], rx=[("Amoxicillin", "500 mg", "td", 5, 15, "After food"), ("Paracetamol", "500 mg", "sos", 3, 6, "If fever above 100 F")],
             adv="Finish the full antibiotic course. Soft diet.", pay=("full", "cash")),
        dict(d=95, t="17:15", st="done", cc="Ankle pain after football", v=dict(systolic_bp=110, diastolic_bp=70, pulse_rate=80, temperature="98.6", spo2=99, weight_kg="48.5", height_cm="163"),
             s="Twisted the right ankle during a match two days ago, swelling and pain on walking.", o="Mild swelling over the lateral malleolus, tender, no bony tenderness, movement possible.",
             a="Grade 1 ankle sprain", p="Rest, ice, compression, elevation. Pain relief for a few days.", dx=[("S93.4", "Sprain of ankle")],
             rx=[("Ibuprofen", "400 mg", "bd", 3, 6, "After food"), ("Diclofenac gel", "1%", "td", 7, 1, "Apply gently")], adv="No sports for ten days. Use a crepe bandage.", fu=10, pay=("full", "upi")),
        dict(d=60, t="16:30", st="cancelled", cc="Follow-up for ankle", typ="followup"),
        dict(d=-7, t="17:00", st="scheduled", cc="Annual check-up"),
    ],
    "Aarush": [
        dict(d=140, t="15:30", st="done", cc="Cough and cold, mild fever", v=dict(systolic_bp=98, diastolic_bp=62, pulse_rate=100, temperature="100.2", spo2=98, weight_kg="33.0", height_cm="142", respiratory_rate=22, blood_sugar_rbs=None),
             s="Runny nose, dry cough for three days, mild fever at night.", o="Chest clear, throat mildly red.", a="Upper respiratory tract infection", p="Symptomatic care and steam inhalation.",
             dx=[("J06.9", "Acute upper respiratory infection, unspecified")], rx=[("Paracetamol", "250 mg", "sos", 3, 6, "If fever"), ("Levocetirizine", "5 mg", "nocte", 5, 5, "At bedtime")],
             adv="Warm fluids, steam, rest.", pay=("full", "cash")),
        dict(d=20, t="15:45", st="done", cc="Growth and vaccination check", v=dict(systolic_bp=100, diastolic_bp=64, pulse_rate=88, temperature="98.4", spo2=99, weight_kg="34.5", height_cm="145", head_circumference_cm="52"),
             s="No complaints. Parents want a general check-up and vaccination review.", o="Growth on track for age. Systems normal. Vaccination card reviewed.", a="Healthy child, growth normal",
             p="Continue balanced diet. Typhoid booster advised.", dx=[("Z00.121", "Routine child health examination with abnormal findings")], rx=[], adv="Balanced diet, two hours of play daily, limit screen time.", fu=None, pay=("full", "upi")),
        dict(d=0, t="12:00", st="vitals_done", cc="Stomach ache since morning", v=dict(systolic_bp=102, diastolic_bp=64, pulse_rate=96, temperature="99.0", spo2=98, weight_kg="34.5", height_cm="145")),
    ],
    "Leelavathy Kantan": [
        dict(d=300, t="09:15", st="done", cc="Increased thirst and tiredness", v=dict(systolic_bp=148, diastolic_bp=92, pulse_rate=84, temperature="98.2", spo2=96, weight_kg="72.0", height_cm="152", blood_sugar_rbs=268),
             s="Excess thirst, frequent urination and tiredness for about a month. No chest pain.", o="BP 148/92. Random blood sugar 268 mg/dL. Feet normal, pulses present.",
             a="Type 2 diabetes mellitus, newly diagnosed; hypertension", p="Start metformin and amlodipine. Diet counselling. Blood tests.",
             dx=[("E11.9", "Type 2 diabetes mellitus without complications"), ("I10", "Essential (primary) hypertension")],
             rx=[("Metformin", "500 mg", "bd", 30, 60, "With meals"), ("Amlodipine", "5 mg", "od", 30, 30, "After breakfast")], adv="Cut sugar and refined carbohydrates. Walk daily. Check feet every day.", fu=15,
             inv="HbA1c, fasting and post-meal sugar, lipid profile, kidney function, urine routine", pay=("full", "cash")),
        dict(d=285, t="09:30", st="done", typ="followup", cc="Review with reports", v=dict(systolic_bp=140, diastolic_bp=86, pulse_rate=80, temperature="98.2", spo2=97, weight_kg="71.0", height_cm="152", blood_sugar_rbs=182),
             s="Feels better, thirst reduced. Taking medicines regularly.", o="HbA1c 8.6 percent, kidney function normal, LDL slightly high.", a="Type 2 diabetes, improving; hypertension",
             p="Continue metformin, add atorvastatin. Review every two months.", dx=[("E11.9", "Type 2 diabetes mellitus without complications"), ("I10", "Essential (primary) hypertension")],
             rx=[("Metformin", "500 mg", "bd", 60, 120, "With meals"), ("Amlodipine", "5 mg", "od", 60, 60, "After breakfast"), ("Atorvastatin", "10 mg", "nocte", 60, 60, "At bedtime")],
             adv="Continue diet control. Bring a sugar diary next time.", fu=60, pay=("full", "upi")),
        dict(d=120, t="09:45", st="done", typ="followup", cc="Two-monthly diabetes review", v=dict(systolic_bp=136, diastolic_bp=84, pulse_rate=78, temperature="98.1", spo2=97, weight_kg="69.5", height_cm="152", blood_sugar_rbs=156),
             s="No new complaints. Occasional tingling in the feet in the evening.", o="BP 136/84. Foot sensation mildly reduced. Weight down 2.5 kg.", a="Type 2 diabetes, fair control; early neuropathy symptoms",
             p="Continue treatment. Add vitamin B12. Eye check-up advised.", dx=[("E11.9", "Type 2 diabetes mellitus without complications")],
             rx=[("Metformin", "500 mg", "bd", 60, 120, "With meals"), ("Amlodipine", "5 mg", "od", 60, 60, "After breakfast"), ("Atorvastatin", "10 mg", "nocte", 60, 60, "At bedtime"), ("Methylcobalamin", "1500 mcg", "od", 60, 60, "After lunch")],
             adv="Check feet daily, wear soft footwear. Eye check-up this month.", fu=60, pay=("full", "cash")),
        dict(d=9, t="10:00", st="done", typ="followup", cc="Routine diabetes review", v=dict(systolic_bp=132, diastolic_bp=82, pulse_rate=76, temperature="98.0", spo2=97, weight_kg="69.0", height_cm="152", blood_sugar_rbs=148),
             s="Feels well. Sugar readings at home between 130 and 160.", o="BP 132/82. Foot examination stable. Reports: HbA1c 7.2 percent.", a="Type 2 diabetes, controlled",
             p="Continue the same medicines. Repeat HbA1c in three months.", dx=[("E11.9", "Type 2 diabetes mellitus without complications"), ("I10", "Essential (primary) hypertension")],
             rx=[("Metformin", "500 mg", "bd", 60, 120, "With meals"), ("Amlodipine", "5 mg", "od", 60, 60, "After breakfast"), ("Atorvastatin", "10 mg", "nocte", 60, 60, "At bedtime"), ("Methylcobalamin", "1500 mcg", "od", 60, 60, "After lunch")],
             adv="Good control. Continue diet and walking.", fu=90, pay=("part", "cash")),
        dict(d=-50, t="10:00", st="scheduled", typ="followup", cc="Quarterly review with HbA1c"),
    ],
    "Sunitha Sharma": [
        dict(d=75, t="14:00", st="done", cc="Recurring headache with nausea", v=dict(systolic_bp=118, diastolic_bp=76, pulse_rate=72, temperature="98.4", spo2=99, weight_kg="60.0", height_cm="160"),
             s="One-sided throbbing headache with nausea and light sensitivity, three episodes this month, each lasting several hours.", o="Neurological examination normal. BP 118/76.",
             a="Migraine without aura", p="Treat the attack early. Avoid triggers. Keep a headache diary.", dx=[("G43.0", "Migraine without aura")],
             rx=[("Sumatriptan", "50 mg", "sos", 10, 6, "At the start of a headache"), ("Domperidone", "10 mg", "sos", 10, 6, "For nausea")], adv="Regular meals and sleep. Note triggers in a diary.", fu=30, pay=("full", "upi")),
        dict(d=21, t="14:30", st="no_show", cc="Migraine review", typ="followup"),
    ],
}

# Used for anyone in the family who has no script above
GENERIC = [
    dict(d=45, t="12:30", st="done", cc="General check-up", v=dict(systolic_bp=120, diastolic_bp=78, pulse_rate=74, temperature="98.4", spo2=99, weight_kg="62.0", height_cm="160"),
         s="No complaints. Routine check-up.", o="Examination normal.", a="Healthy", p="Continue healthy lifestyle.", dx=[("Z00.0", "General medical examination")], rx=[], adv="Balanced diet and regular exercise.", pay=("full", "cash")),
]


class Command(BaseCommand):
    help = "Seed a full visit history for one patient and their family at one hospital."

    def add_arguments(self, p):
        p.add_argument("--mobile", required=True, help="the patient's mobile number, e.g. 9000030000")
        p.add_argument("--hospital", required=True, help="hospital code, e.g. prashants-hospital")
        p.add_argument("--reset", action="store_true", help="remove what this command made at that hospital (nothing else) and stop")

    def handle(self, *a, **o):
        import logging
        logging.disable(logging.CRITICAL)
        from apps.hospital_master.models import Hospital
        from apps.hospital_master.services import ensure_hospital_db
        from apps.hospital_setup.models import Branch, StaffUser
        from apps.hospital_setup.branch_utils import primary_place
        from apps.patients.models import Patient

        try:
            hospital = Hospital.objects.using("default").get(hospital_code=o["hospital"], is_active=True)
        except Hospital.DoesNotExist:
            raise CommandError(f"No active hospital with code '{o['hospital']}'.")
        db = hospital.db_name
        ensure_hospital_db(db)

        if o["reset"]:
            self.reset(db, hospital)
            return

        identity = Patient.objects.using("default").filter(mobile=o["mobile"]).first()
        if identity is None:
            raise CommandError(f"No patient with mobile {o['mobile']}.")
        family = list(Patient.objects.using("default").filter(guardian_mobile=o["mobile"]).order_by("date_of_birth"))
        people = [identity] + [f for f in family if f.pk != identity.pk]

        from apps.opd.models import Appointment
        if Appointment.objects.using(db).filter(notes=SEED_TAG).exists():
            self.stdout.write("Already seeded at this hospital. Run with --reset first to make it again.")
            return

        from apps.hospital_setup.rbac import acts_as_q
        doctor = StaffUser.objects.using(db).filter(acts_as_q("doctor"), is_active=True).order_by("pk").first()
        if doctor is None:
            raise CommandError("This hospital has no active doctor.")
        branch = Branch.objects.using(db).filter(is_active=True).order_by("pk").first()
        if branch is None:
            raise CommandError("This hospital has no active branch.")
        place = primary_place(doctor, db)
        if place is None:
            raise CommandError("The doctor has no branch or department set up.")

        made = {"patients": 0, "visits": 0, "signed": 0, "bills": 0, "payments": 0}
        with transaction.atomic(using=db):
            for person in people:
                hp, new = self.hospital_patient(person, branch, db, hospital.pk)
                made["patients"] += int(new)
                script = SCRIPTS.get(person.full_name) or GENERIC
                for item in script:
                    self.visit(item, hp, doctor, place, branch, db, hospital, made)
        self.stdout.write(f"Seeded {hospital.hospital_code}: {made['patients']} patients registered, {made['visits']} visits, {made['signed']} signed consultations, "
                          f"{made['bills']} bills, {made['payments']} payments.")

    # ── patients ─────────────────────────────────────────────────────────────
    def hospital_patient(self, identity, branch, db, hospital_id):
        from apps.hospital_patients.models import HospitalPatient
        from apps.hospital_setup.models import NextNumber
        from apps.patients.patient_lifecycle import link_hospital
        existing = HospitalPatient.objects.using(db).filter(awpid=identity.awpid).first()
        if existing:
            return existing, False
        uhid, _ = NextNumber.next(branch.pk, "uhid", db)
        hp = HospitalPatient.objects.using(db).create(awpid=identity.awpid, uhid=uhid)
        link_hospital(identity.awpid, hospital_id)
        return hp, True

    # ── one visit ────────────────────────────────────────────────────────────
    def visit(self, item, hp, doctor, place, branch, db, hospital, made):
        from apps.billing.models import Invoice
        from apps.billing.services import add_line, add_payment, hospital_default_tax_rate
        from apps.hospital_patients.vitals_service import record_vitals
        from apps.hospital_setup.models import NextNumber
        from apps.opd.models import Appointment, OPDEncounter, Prescription, PrescriptionItem
        from apps.opd.views import _next_rx_number
        from apps.patients.services import sync_patient_booking

        day = timezone.localdate() - timedelta(days=item["d"])
        hh, mm = (int(x) for x in item["t"].split(":"))
        at = timezone.make_aware(datetime.combine(day, time(hh, mm)))
        typ = item.get("typ", Appointment.TYPE_OPD)
        st = item["st"]
        fee = (doctor.followup_fee if typ == Appointment.TYPE_FOLLOWUP and doctor.followup_fee is not None else doctor.consultation_fee) or Decimal("500" if typ != Appointment.TYPE_FOLLOWUP else "300")

        appt = Appointment.objects.using(db).create(
            patient=hp, doctor=doctor, branch_department=place, appointment_type=typ, scheduled_date=day, scheduled_time=time(hh, mm),
            token_number=Appointment.next_token(place.pk, day, db), status=Appointment.STATUS_WAITING if st in ("done", "waiting", "vitals_done") else st,
            chief_complaint=item["cc"], consultation_fee=fee, notes=SEED_TAG)
        made["visits"] += 1
        stamp = {"created_at": at - timedelta(days=min(2, max(0, item["d"]))) if item["d"] > 0 else timezone.now(), "updated_at": at}

        if item.get("v"):
            data = {k: (Decimal(v) if isinstance(v, str) else v) for k, v in item["v"].items() if v is not None}
            vit, _ = record_vitals(appt, db, hospital.pk, doctor.pk, data)
            vit.__class__.objects.using(db).filter(pk=vit.pk).update(recorded_at=at - timedelta(minutes=25))
            from apps.documents.models import GrowthMeasurement
            GrowthMeasurement.objects.using("default").filter(source_id=appt.pk).update(measured_on=day)
            if st in ("waiting",):
                st = "vitals_done"

        if st in ("done",):
            enc = OPDEncounter.objects.using(db).create(
                appointment=appt, subjective=item["s"], objective=item["o"], assessment=item["a"], plan=item["p"],
                diagnoses=[{"code": c, "description": d} for c, d in item["dx"]], investigations=item.get("inv", ""),
                advice_to_patient=item.get("adv", ""), follow_up_in_days=item.get("fu"))
            appt.status = Appointment.STATUS_IN_PROGRESS
            appt.started_at = at
            appt.save(using=db, update_fields=["status", "started_at"])
            if item.get("rx"):
                rx = Prescription.objects.using(db).create(encounter=enc, rx_number=_next_rx_number(appt, db))
                for drug, dose, freq, days, qty, ins in item["rx"]:
                    PrescriptionItem.objects.using(db).create(prescription=rx, drug_name=drug, dosage=dose, frequency=freq, route="oral" if "gel" not in drug.lower() else "topical",
                                                              duration_days=days, quantity=qty, instructions=ins)
                Prescription.objects.using(db).filter(pk=rx.pk).update(created_at=at + timedelta(minutes=12), updated_at=at + timedelta(minutes=12))
            enc.sign(using=db)
            made["signed"] += 1
            done_at = at + timedelta(minutes=15)
            OPDEncounter.objects.using(db).filter(pk=enc.pk).update(created_at=at, updated_at=done_at, signed_at=done_at)
            Appointment.objects.using(db).filter(pk=appt.pk).update(started_at=at, completed_at=done_at, **stamp)

            # the bill: the consultation (the fee the visit was booked at), and whatever else the doctor charged
            number, _ = NextNumber.next(branch.pk, "invoice", db)
            inv = Invoice.objects.using(db).create(patient=hp, appointment=appt, branch=branch, invoice_number=number, created_by_id=doctor.pk)
            add_line(inv, db, {"description": "Follow-up Consultation" if typ == Appointment.TYPE_FOLLOWUP else "OPD Consultation", "unit_price": fee,
                               "tax_rate": hospital_default_tax_rate(hospital.pk), "quantity": 1})
            made["bills"] += 1
            inv.refresh_from_db(using=db)
            how, mode = item["pay"]
            amount = inv.total_amount if how == "full" else (inv.total_amount / 2).quantize(Decimal("0.01")) if how == "part" else Decimal("0")
            if amount > 0:
                pay = add_payment(inv, db, amount, mode, transaction_ref=f"SEED-{str(appt.pk)[:6].upper()}" if mode != "cash" else "", recorded_by_id=doctor.pk)
                from apps.billing.models import Payment
                Payment.objects.using(db).filter(pk=pay.pk).update(paid_at=done_at + timedelta(minutes=5))
                made["payments"] += 1
            inv.refresh_from_db(using=db)
            Invoice.objects.using(db).filter(pk=inv.pk).update(created_at=done_at, issued_at=done_at, updated_at=done_at)
        else:
            if st == "vitals_done":
                appt.status = Appointment.STATUS_VITALS_DONE
                appt.save(using=db, update_fields=["status"])
            elif st == "waiting":
                appt.status = Appointment.STATUS_WAITING
                appt.save(using=db, update_fields=["status"])
            Appointment.objects.using(db).filter(pk=appt.pk).update(**stamp)
        appt.refresh_from_db(using=db)
        sync_patient_booking(appt, db)

    # ── undo ─────────────────────────────────────────────────────────────────
    def reset(self, db, hospital):
        from apps.billing.models import Invoice, InvoiceItem, Payment
        from apps.documents.models import GrowthMeasurement
        from apps.hospital_patients.models import Vitals
        from apps.opd.models import Appointment, OPDEncounter, Prescription, PrescriptionItem
        from apps.patients.models import PatientBooking
        ids = list(Appointment.objects.using(db).filter(notes=SEED_TAG).values_list("pk", flat=True))
        if not ids:
            self.stdout.write("Nothing seeded at this hospital.")
            return
        with transaction.atomic(using=db):
            inv = Invoice.objects.using(db).filter(appointment_id__in=ids)
            Payment.objects.using(db).filter(invoice__in=inv).delete()
            InvoiceItem.objects.using(db).filter(invoice__in=inv).delete()
            inv.delete()
            enc = OPDEncounter.objects.using(db).filter(appointment_id__in=ids)
            PrescriptionItem.objects.using(db).filter(prescription__encounter__in=enc).delete()
            Prescription.objects.using(db).filter(encounter__in=enc).delete()
            enc.delete()
            Vitals.objects.using(db).filter(appointment_id__in=ids).delete()
            Appointment.objects.using(db).filter(pk__in=ids).delete()
        GrowthMeasurement.objects.using("default").filter(source_id__in=ids).delete()
        PatientBooking.objects.using("default").filter(appointment_id__in=ids).delete()
        self.stdout.write(f"Removed {len(ids)} seeded visits and what hung on them. The patients stay registered.")
