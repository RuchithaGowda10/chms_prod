"""apps/ipd/tests.py — Release 0: module grants, branch scoping, bill locking and rules, read-only reads, the audit log, changes sent twice,
ward work on closed stays, cancelling a stay in a bed, and the times a note may carry."""
import json
from datetime import timedelta
from unittest import mock

from django.core.serializers.json import DjangoJSONEncoder
from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.billing.models import Invoice, InvoiceItem
from apps.hospital_setup.models import AuditLog, Bed, Floor, Room, RoomType
from apps.ipd import charges, services
from apps.ipd import views as v
from apps.ipd.models import Admission, IPDNote, MedicationDose, MedicationOrder
from apps.ipd.services import IPDError
from core.api.permissions import in_module
from core.tests.testing import HospitalDBTestCase, ensure_hospital, make_branch, make_patient, make_staff, requires_hospital_db

IPD = ("ipd_enabled",)


def as_json(data):
    """An answer as the client receives it (a kept answer is replayed from JSON: ids and times are strings)."""
    return json.loads(json.dumps(data, cls=DjangoJSONEncoder))


class FakeRedis:
    """Enough of Redis for core/api/idempotency.py, kept per test."""

    def __init__(self):
        self.store = {}

    def set(self, key, value, nx=False, ex=None):
        if nx and key in self.store:
            return None
        self.store[key] = value
        return True

    def get(self, key):
        return self.store.get(key)

    def delete(self, key):
        self.store.pop(key, None)


@requires_hospital_db
class IPDReleaseZeroTests(HospitalDBTestCase):

    def setUp(self):
        super().setUp()
        db = self.db = self.hospital_alias
        ensure_hospital(1)
        self.redis = FakeRedis()
        patcher = mock.patch("core.api.idempotency._redis", return_value=self.redis)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.branch_a, self.place_a = make_branch(db, "A")
        self.branch_b, self.place_b = make_branch(db, "B")
        self.doctor = make_staff(db, "doctor", place=self.place_a, email="doc@x.test", phone="9000000001")
        self.nurse = make_staff(db, "nurse", place=self.place_a, email="nurse@x.test", phone="9000000002")
        self.patient = make_patient(db, "AW-IPD-1")
        self.stay = self._stay(self.place_a)

    def _stay(self, place, status=Admission.STATUS_ADMITTED, patient=None):
        return Admission.objects.using(self.db).create(
            patient=patient or self.patient, branch_department=place, requested_by=self.doctor, attending_doctor=self.doctor, admission_type="planned",
            admission_source="emergency", reason="Fever", status=status, admitted_at=timezone.now() - timedelta(hours=2) if status != "RQ" else None)

    def call(self, view, method, path, *, user=None, role="doctor", branch=None, data=None, pk=None, headers=None, **kw):
        user = user or self.doctor
        return self.call_view(in_module(view, "ipd").as_view(), method, path, user_id=user.pk, role=role, data=data, features=IPD,
                              branch_id=branch, view_kwargs={"pk": pk} if pk else kw.get("view_kwargs"), headers=headers)

    def _note_path(self, stay=None):
        return f"/api/v1/ipd/admissions/{(stay or self.stay).pk}/notes/"

    # G01 — a module grant opens reading, not writing
    def test_a_module_grant_lets_a_user_read_but_not_write(self):
        with mock.patch("core.api.permissions.granted_modules", return_value=frozenset({"ipd"})):
            read = self.call(v.NotesView, "get", self._note_path(), role="front_desk", pk=self.stay.pk)
            write = self.call(v.NotesView, "post", self._note_path(), role="front_desk", pk=self.stay.pk, data={"note_type": "DR", "text": "x"})
        self.assertEqual(read.status_code, 200)
        self.assertEqual(write.status_code, 403)

    # G02 — another branch's stay reads as not found
    def test_a_stay_of_another_branch_is_not_found(self):
        other = self._stay(self.place_b, patient=make_patient(self.db, "AW-IPD-2"))
        path = f"/api/v1/ipd/admissions/{other.pk}/"
        self.assertEqual(self.call(v.AdmissionDetailView, "get", path, branch=self.branch_a.pk, pk=other.pk).status_code, 404)
        self.assertEqual(self.call(v.AdmissionDetailView, "get", path, branch=self.branch_b.pk, pk=other.pk).status_code, 200)
        admin = self.call(v.AdmissionDetailView, "get", path, role="hospital_admin", branch=self.branch_a.pk, pk=other.pk)
        self.assertEqual(admin.status_code, 200)
        notes = self.call(v.NotesView, "post", self._note_path(other), branch=self.branch_a.pk, pk=other.pk, data={"note_type": "DR", "text": "x"})
        self.assertEqual(notes.status_code, 400)
        self.assertFalse(IPDNote.objects.using(self.db).filter(admission=other).exists())

    # G03 — one open bill per stay, one line per source
    def test_the_database_refuses_a_second_open_bill_or_a_repeated_source(self):
        invoice = charges.stay_invoice(self.db, self.stay, self.doctor.pk)
        with self.assertRaises(IntegrityError), transaction.atomic(using=self.db):
            Invoice.objects.using(self.db).create(patient=self.patient, admission=self.stay, branch=self.branch_a, invoice_number="DUP-1")
        line = InvoiceItem.objects.using(self.db).create(invoice=invoice, description="Bed", quantity=1, unit_price=100, total=100, source="bed:1")
        with self.assertRaises(IntegrityError), transaction.atomic(using=self.db):
            InvoiceItem.objects.using(self.db).create(invoice=invoice, description="Bed", quantity=1, unit_price=100, total=100, source=line.source)
        InvoiceItem.objects.using(self.db).create(invoice=invoice, description="By hand", quantity=1, unit_price=5, total=5)
        InvoiceItem.objects.using(self.db).create(invoice=invoice, description="By hand", quantity=1, unit_price=5, total=5)

    # G04 — reading the bill changes nothing; POST brings it up to date
    def test_reading_the_bill_makes_no_bill(self):
        path = f"/api/v1/ipd/admissions/{self.stay.pk}/bill/"
        self.assertEqual(self.call(v.BillView, "get", path, pk=self.stay.pk).status_code, 200)
        self.assertFalse(Invoice.objects.using(self.db).filter(admission=self.stay).exists())
        self.assertEqual(self.call(v.BillView, "post", path, pk=self.stay.pk).status_code, 200)
        self.assertEqual(Invoice.objects.using(self.db).filter(admission=self.stay).count(), 1)

    # G07 and G09 — a change is audited once, and the same change sent twice is made once
    def test_a_change_sent_twice_is_made_and_audited_once(self):
        data = {"note_type": "DR", "text": "Better today"}
        first = self.call(v.NotesView, "post", self._note_path(), pk=self.stay.pk, data=data)
        again = self.call(v.NotesView, "post", self._note_path(), pk=self.stay.pk, data=data)
        self.assertEqual(first.status_code, 201)
        self.assertEqual(again.status_code, 201)
        self.assertEqual(as_json(again.data), as_json(first.data))
        self.assertEqual(IPDNote.objects.using(self.db).filter(admission=self.stay).count(), 1)
        logs = AuditLog.objects.using(self.db).filter(action="ipd.notes.post")
        self.assertEqual(logs.count(), 1)
        self.assertEqual(logs.first().patient_id, self.patient.pk)
        self.assertEqual(logs.first().metadata["fields"], ["note_type", "text"])

    def test_a_refused_change_is_not_kept_and_can_be_sent_again(self):
        empty = {"note_type": "DR", "text": ""}
        self.assertEqual(self.call(v.NotesView, "post", self._note_path(), pk=self.stay.pk, data=empty).status_code, 400)
        self.assertEqual(self.redis.store, {})
        self.assertFalse(AuditLog.objects.using(self.db).filter(action="ipd.notes.post").exists())

    def test_the_same_idempotency_key_returns_the_first_answer(self):
        key = {"HTTP_IDEMPOTENCY_KEY": "k-1"}
        first = self.call(v.NotesView, "post", self._note_path(), pk=self.stay.pk, data={"note_type": "DR", "text": "One"}, headers=key)
        second = self.call(v.NotesView, "post", self._note_path(), pk=self.stay.pk, data={"note_type": "DR", "text": "Two"}, headers=key)
        self.assertEqual(as_json(second.data), as_json(first.data))
        self.assertEqual(IPDNote.objects.using(self.db).filter(admission=self.stay).count(), 1)

    # G10 — no charting on a closed stay; past-due doses are missed at discharge
    def _order_with_dose(self, due_at):
        order = MedicationOrder.objects.using(self.db).create(admission=self.stay, drug_name="Paracetamol", dosage="500 mg", frequency="tds",
                                                              route="oral", ordered_by=self.doctor, start_at=timezone.now() - timedelta(hours=1))
        return order, MedicationDose.objects.using(self.db).create(order=order, due_at=due_at)

    def test_a_dose_is_not_charted_on_a_closed_stay(self):
        _, dose = self._order_with_dose(timezone.now())
        Admission.objects.using(self.db).filter(pk=self.stay.pk).update(status=Admission.STATUS_DISCHARGED, discharged_at=timezone.now(),
                                                                         discharge_type=Admission.DISCHARGE_LAMA)
        with self.assertRaisesMessage(IPDError, "only on a stay that is in"):
            services.record_dose(self.db, dose, MedicationDose.STATUS_GIVEN, self.nurse.pk)

    def test_discharge_marks_past_due_doses_missed_and_later_ones_held(self):
        _, past = self._order_with_dose(timezone.now() - timedelta(minutes=30))
        _, later = self._order_with_dose(timezone.now() + timedelta(hours=3))
        with transaction.atomic(using=self.db):
            services.complete_discharge(self.db, 1, self.stay, self.doctor.pk, Admission.DISCHARGE_LAMA)
        past.refresh_from_db(using=self.db)
        later.refresh_from_db(using=self.db)
        self.assertEqual(past.status, MedicationDose.STATUS_MISSED)
        self.assertEqual(later.status, MedicationDose.STATUS_HELD)

    # G11 — a patient in a bed is discharged, not cancelled
    def test_a_stay_in_a_bed_cannot_be_cancelled(self):
        floor = Floor.objects.using(self.db).create(branch=self.branch_a, name="Test floor R0")      # a branch already has its "Ground" floor
        room = Room.objects.using(self.db).create(floor=floor, name="Ward 1", room_type=RoomType.objects.using(self.db).create(name="Ward R0"))
        bed = Bed.objects.using(self.db).create(room=room, bed_number="1")
        Admission.objects.using(self.db).filter(pk=self.stay.pk).update(bed=bed)
        self.stay.refresh_from_db(using=self.db)
        with self.assertRaisesMessage(IPDError, "discharge it instead"):
            services.cancel(self.db, self.stay, self.doctor.pk, "other")

    # G12 — when a note says it was written
    def test_a_note_time_cannot_be_in_the_future_or_before_admission(self):
        for when, words in ((timezone.now() + timedelta(hours=1), "in the future"), (timezone.now() - timedelta(hours=3), "before the patient was admitted")):
            with self.subTest(words), self.assertRaisesMessage(IPDError, words):
                services.add_note(self.db, self.stay, IPDNote.TYPE_DOCTOR, "x", self.doctor.pk, written_at=when)
        note = services.add_note(self.db, self.stay, IPDNote.TYPE_DOCTOR, "x", self.doctor.pk, written_at=timezone.now() - timedelta(hours=1))
        self.assertLess(note.written_at, timezone.now())


@requires_hospital_db
class EmergencyAdmissionTests(HospitalDBTestCase):
    """An emergency request for someone not registered yet: the doctor gives what is known, the front desk registers (or finds) them and admits."""

    def setUp(self):
        super().setUp()
        db = self.db = self.hospital_alias
        ensure_hospital(1)
        self.branch, self.place = make_branch(db, "E")
        self.doctor = make_staff(db, "doctor", place=self.place, email="er-doc@x.test", phone="9000000011")
        self.desk = make_staff(db, "front_desk", place=self.place, email="er-desk@x.test", phone="9000000012")
        services.ensure_lists(db)

    def _request(self, **extra):
        data = {"admission_type": "emergency", "admission_source": "emergency", "reason": "Chest pain, collapsed",
                "new_patient": {"full_name": "Unknown male", "gender": "M", "age_years": 55}, **extra}
        return services.request_admission(self.db, 1, patient=None, branch_department=self.place, requested_by_id=self.doctor.pk, data=data)

    def test_only_an_emergency_request_may_come_without_a_patient(self):
        with self.assertRaisesMessage(IPDError, "Only an emergency admission"):
            self._request(admission_type="planned")
        stay = self._request()
        self.assertIsNone(stay.patient_id)
        self.assertEqual(stay.status, Admission.STATUS_REQUESTED)
        self.assertEqual(stay.new_patient, {"full_name": "Unknown male", "gender": "M", "age_years": 55})
        row = v.admission_row(Admission.objects.using(self.db).get(pk=stay.pk))
        self.assertTrue(row["patient"]["not_registered"])
        self.assertEqual(row["patient"]["name"], "Unknown male")

    def test_the_database_refuses_an_admitted_stay_without_a_patient(self):
        stay = self._request()
        with self.assertRaises(IntegrityError), transaction.atomic(using=self.db):
            Admission.objects.using(self.db).filter(pk=stay.pk).update(status=Admission.STATUS_ADMITTED, admitted_at=timezone.now())

    def test_a_failed_admission_leaves_no_shared_record_behind(self):
        from apps.patients.models import Patient
        stay = self._request()
        before = Patient.objects.using("default").count()
        # a deposit with no payment mode fails after the patient was registered: everything is undone, in both databases
        with self.assertRaisesMessage(IPDError, "Choose how the deposit was paid"), transaction.atomic(using=self.db):
            services.admit(self.db, 1, stay, self.desk.pk, register={"full_name": "Unknown female", "gender": "F"}, deposit={"amount": "100"})
        self.assertEqual(Patient.objects.using("default").count(), before)
        self.assertIsNone(Admission.objects.using(self.db).get(pk=stay.pk).patient_id)

    def test_the_desk_registers_a_patient_with_no_mobile_and_admits_without_the_deposit(self):
        from decimal import Decimal
        from apps.patients.models import Patient
        stay = self._request()
        with self.assertRaisesMessage(IPDError, "Find the patient, or register them"):
            services.admit(self.db, 1, stay, self.desk.pk)
        with mock.patch("apps.ipd.services.charges.deposit_asked", return_value=Decimal("5000")):
            stay = services.admit(self.db, 1, stay, self.desk.pk, register={"full_name": "Unknown male", "gender": "M"})
        self.assertEqual(stay.status, Admission.STATUS_ADMITTED)
        self.assertIsNotNone(stay.patient_id)
        self.assertTrue(stay.admission_number)
        identity = Patient.objects.using("default").get(awpid=stay.patient.awpid)
        self.assertIsNone(identity.mobile)
        row = v.admission_row(Admission.objects.using(self.db).get(pk=stay.pk))
        self.assertEqual(row["to_complete"], ["mobile number", "date of birth"])

    def test_the_desk_links_a_registered_patient_who_has_no_open_stay(self):
        busy = make_patient(self.db, "AW-ER-BUSY")
        Admission.objects.using(self.db).create(patient=busy, branch_department=self.place, requested_by=self.doctor, attending_doctor=self.doctor,
                                                admission_type="planned", admission_source="emergency", reason="x", status=Admission.STATUS_ADMITTED,
                                                admitted_at=timezone.now())
        stay = self._request()
        with self.assertRaisesMessage(IPDError, "already has an open stay"):
            services.admit(self.db, 1, stay, self.desk.pk, patient=busy)
        known = make_patient(self.db, "AW-ER-KNOWN")
        stay = services.admit(self.db, 1, Admission.objects.using(self.db).get(pk=stay.pk), self.desk.pk, patient=known)
        self.assertEqual(stay.patient_id, known.pk)

    def test_a_deposit_is_still_asked_for_a_planned_stay(self):
        from decimal import Decimal
        patient = make_patient(self.db, "AW-ER-PLANNED")
        stay = services.request_admission(self.db, 1, patient=patient, branch_department=self.place, requested_by_id=self.doctor.pk,
                                          data={"admission_type": "planned", "admission_source": "emergency", "reason": "Knee replacement"})
        with mock.patch("apps.ipd.services.charges.deposit_asked", return_value=Decimal("5000")), self.assertRaisesMessage(IPDError, "deposit"):
            services.admit(self.db, 1, stay, self.desk.pk)
