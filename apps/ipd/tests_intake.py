"""apps/ipd/tests_intake.py — the desk asking a doctor to admit (AQ), what else is known of a stay (details), held beds, beds that suit the
stay, consent notes; and on the OPD side, a visit's intake (triage order, MLC number, follow-up) and someone brought in dead."""
from datetime import timedelta
from unittest import mock

from django.utils import timezone

from apps.hospital_setup.models import Bed, Floor, Room, RoomType
from apps.ipd import services
from apps.ipd import views as v
from apps.ipd.models import Admission, IPDNote
from apps.ipd.services import IPDError
from core.tests.testing import HospitalDBTestCase, ensure_hospital, make_branch, make_patient, make_staff, requires_hospital_db


@requires_hospital_db
class AskDoctorTests(HospitalDBTestCase):

    def setUp(self):
        super().setUp()
        db = self.db = self.hospital_alias
        ensure_hospital(1)
        self.branch, self.place = make_branch(db, "Q")
        self.doctor = make_staff(db, "doctor", place=self.place, email="q-doc@x.test", phone="9000000031")
        self.desk = make_staff(db, "front_desk", place=self.place, email="q-desk@x.test", phone="9000000032")
        services.ensure_lists(db)
        floor = Floor.objects.using(db).create(branch=self.branch, name="Q floor")
        self.ward_type = RoomType.objects.using(db).create(name="Ward Q")
        self.icu_type = RoomType.objects.using(db).create(name="ICU Q")
        self.ward_bed = Bed.objects.using(db).create(room=Room.objects.using(db).create(floor=floor, name="W", room_type=self.ward_type), bed_number="1")
        self.icu_bed = Bed.objects.using(db).create(room=Room.objects.using(db).create(floor=floor, name="I", room_type=self.icu_type), bed_number="1")

    def _ask(self, patient=None, **data):
        return services.ask_doctor(self.db, 1, patient=patient, new_patient=None if patient else {"full_name": "Unknown female", "gender": "F"},
                                   branch_department=self.place, doctor_id=self.doctor.pk, asked_by=self.desk,
                                   data={"note": "Fell from a bike, came by ambulance", "triage": "R", **data})

    def test_the_desk_asks_and_the_doctor_confirms(self):
        stay = self._ask()
        self.assertEqual(stay.status, Admission.STATUS_ASKED)
        self.assertEqual(stay.details["triage"], "R")
        self.assertEqual(stay.details["ask"]["asked_by_id"], self.desk.pk)
        with self.assertRaisesMessage(IPDError, "has not asked"):
            services.admit(self.db, 1, stay, self.desk.pk, register={"full_name": "Unknown female", "gender": "F"})
        with self.assertRaisesMessage(IPDError, "reason"):
            services.confirm_ask(self.db, 1, stay, self.doctor.pk, {})
        stay = services.confirm_ask(self.db, 1, stay, self.doctor.pk, {"reason": "Head injury, observe"})
        self.assertEqual(stay.status, Admission.STATUS_REQUESTED)
        self.assertEqual(stay.requested_by_id, self.doctor.pk)

    def test_the_ask_needs_a_note_and_one_open_stay_per_patient(self):
        stay = self._ask(note="", arrival={"mode": "ambulance"})
        self.assertEqual(stay.reason, "Emergency attendance: Red, Ambulance")
        self.assertEqual(stay.details["ask"]["note"], "")
        patient = make_patient(self.db, "AW-Q-1")
        services.cancel(self.db, stay, self.desk.pk, services.OptionList.objects.using(self.db).filter(
            list_type=services.OptionList.LIST_CANCEL_REASON).values_list("value", flat=True).first())
        self._ask(patient=patient)
        with self.assertRaisesMessage(IPDError, "already has an open stay"):
            self._ask(patient=patient)

    def test_the_ask_is_cancelled_by_the_doctor(self):
        stay = self._ask()
        services.cancel(self.db, stay, self.doctor.pk, services.OptionList.objects.using(self.db).filter(
            list_type=services.OptionList.LIST_CANCEL_REASON).values_list("value", flat=True).first())
        self.assertEqual(Admission.objects.using(self.db).get(pk=stay.pk).status, Admission.STATUS_CANCELLED)

    def test_asked_stays_come_first_then_by_triage(self):
        a = self._ask(patient=make_patient(self.db, "AW-Q-2"), triage="G")
        b = self._ask(patient=make_patient(self.db, "AW-Q-3"), triage="R")
        services.confirm_ask(self.db, 1, a, self.doctor.pk, {"reason": "x"})
        self.assertEqual(v.admission_row(Admission.objects.using(self.db).get(pk=b.pk))["triage"], "R")

    def test_an_mlc_gets_its_number_once(self):
        stay = self._ask(is_mlc=True)
        number = stay.details["mlc"]["number"]
        self.assertTrue(number.startswith("MLC-"))
        stay = services.update_details(self.db, stay, {"mlc": {"police_station": "Jayanagar"}}, self.desk)
        self.assertEqual(stay.details["mlc"]["number"], number)
        self.assertEqual(stay.details["mlc"]["police_station"], "Jayanagar")
        self.assertTrue(stay.is_mlc)

    def test_details_are_checked(self):
        stay = self._ask()
        with self.assertRaisesMessage(IPDError, "cannot be changed here"):
            services.update_details(self.db, stay, {"ask": {}}, self.desk)
        with self.assertRaisesMessage(IPDError, "police station"):
            services.update_details(self.db, stay, {"custody": {"in_custody": True}}, self.desk)
        stay = services.update_details(self.db, stay, {"consent_exception": {"reason": "Unconscious, no relative"}, "attendants": [{"name": "Ravi"}]}, self.desk)
        first = stay.details["consent_exception"]
        stay = services.update_details(self.db, stay, {"consent_exception": {"reason": "rewritten"}}, self.desk)
        self.assertEqual(stay.details["consent_exception"], first)
        self.assertEqual(stay.details["attendants"], [{"name": "Ravi"}])

    def _requested(self, **details):
        stay = services.confirm_ask(self.db, 1, self._ask(patient=make_patient(self.db, f"AW-Q-R{Admission.objects.using(self.db).count()}")),
                                    self.doctor.pk, {"reason": "x"})
        if details:
            stay = services.update_details(self.db, stay, details, self.desk)
        return stay

    def test_a_bed_is_held_for_a_requested_stay_and_let_go_when_it_expires(self):
        stay = self._requested()
        stay = services.reserve_bed(self.db, 1, stay, self.ward_bed, self.desk.pk)
        self.assertEqual(stay.bed_id, self.ward_bed.pk)
        other = self._requested()
        with self.assertRaisesMessage(IPDError, "not free"):
            services.reserve_bed(self.db, 1, other, self.ward_bed, self.desk.pk)
        Admission.objects.using(self.db).filter(pk=stay.pk).update(details={**stay.details, "bed_held_until": (timezone.now() - timedelta(minutes=1)).isoformat()})
        services.release_expired_holds(self.db)
        stay = Admission.objects.using(self.db).get(pk=stay.pk)
        self.assertIsNone(stay.bed_id)
        self.assertNotIn("bed_held_until", stay.details)

    def test_an_icu_stay_needs_an_icu_bed(self):
        stay = self._requested(care_level="IC")
        with mock.patch("apps.ipd.services.ipd_settings", return_value={"icu_room_types": [self.icu_type.pk]}):
            with self.assertRaisesMessage(IPDError, "needs ICU care"):
                services.reserve_bed(self.db, 1, stay, self.ward_bed, self.desk.pk)
            services.reserve_bed(self.db, 1, stay, self.icu_bed, self.desk.pk)

    def test_consent_notes(self):
        patient = make_patient(self.db, "AW-Q-CN")
        stay = Admission.objects.using(self.db).create(patient=patient, branch_department=self.place, requested_by=self.doctor, attending_doctor=self.doctor,
                                                       admission_type="emergency", admission_source="emergency", reason="x",
                                                       status=Admission.STATUS_ADMITTED, admitted_at=timezone.now() - timedelta(hours=1))
        with self.assertRaisesMessage(IPDError, "who signed"):
            services.add_note(self.db, stay, IPDNote.TYPE_CONSENT, "", self.doctor.pk, sections={"kind": "GN"})
        with self.assertRaisesMessage(IPDError, "doctor who decided"):
            services.add_note(self.db, stay, IPDNote.TYPE_CONSENT, "", self.doctor.pk, sections={"kind": "EX"})
        note = services.add_note(self.db, stay, IPDNote.TYPE_CONSENT, "Explained in Kannada", self.doctor.pk,
                                 sections={"kind": "GN", "given_by": "Lakshmi", "relation": "Wife", "witness": "Nurse Asha"})
        self.assertEqual(note.sections["given_by"], "Lakshmi")


@requires_hospital_db
class VisitIntakeTests(HospitalDBTestCase):

    def setUp(self):
        super().setUp()
        db = self.db = self.hospital_alias
        ensure_hospital(1)
        from apps.opd.models import AppointmentType
        AppointmentType.objects.using(db).get_or_create(value="opd", defaults={"label": "OPD"})
        self.branch, self.place = make_branch(db, "V")
        self.doctor = make_staff(db, "doctor", place=self.place, email="v-doc@x.test", phone="9000000041")
        self.desk = make_staff(db, "front_desk", place=self.place, email="v-desk@x.test", phone="9000000042")

    def _visit(self, patient, **extra):
        from apps.opd.models import Appointment
        return Appointment.objects.using(self.db).create(patient=patient, doctor=self.doctor, branch_department=self.place, appointment_type="opd",
                                                         status="waiting", scheduled_date=timezone.localdate(),
                                                         token_number=Appointment.next_token(self.place.pk, timezone.localdate(), self.db), **extra)

    def _intake(self, appt, data):
        from apps.opd.views import AppointmentIntakeView
        return self.call_view(AppointmentIntakeView.as_view(), "post", "/x/", user_id=self.desk.pk, role="front_desk", data=data,
                              view_kwargs={"pk": appt.pk})

    def test_triage_mlc_and_follow_up(self):
        p = make_patient(self.db, "AW-V-1")
        earlier, appt = self._visit(p), self._visit(p)
        r = self._intake(appt, {"triage": "A", "mlc": {"police_station": "Koramangala"}, "follows_visit": str(earlier.pk)})
        self.assertEqual(r.status_code, 200, r.data)
        appt.refresh_from_db(using=self.db)
        self.assertEqual(appt.intake["triage"], "A")
        self.assertTrue(appt.intake["mlc"]["number"].startswith("MLC-"))
        other = self._visit(make_patient(self.db, "AW-V-2"))
        self.assertEqual(self._intake(appt, {"follows_visit": str(other.pk)}).status_code, 400)
        self.assertEqual(self._intake(appt, {"triage": "X"}).status_code, 400)

    def test_the_queue_puts_red_first(self):
        from apps.opd.views import AppointmentListCreateView
        green = self._visit(make_patient(self.db, "AW-V-G"), intake={"triage": "G"})
        red = self._visit(make_patient(self.db, "AW-V-R"), intake={"triage": "R"})
        r = self.call_view(AppointmentListCreateView.as_view(), "get", "/x/", user_id=self.doctor.pk, role="doctor")
        ids = [str(x.get("pk") or x.get("appointment_id")) for x in r.data["results"]]
        self.assertLess(ids.index(str(red.pk)), ids.index(str(green.pk)))

    def test_brought_dead_is_a_finished_mlc_visit(self):
        from apps.opd.views import BroughtDeadView
        r = self.call_view(BroughtDeadView.as_view(), "post", "/x/", user_id=self.desk.pk, role="front_desk",
                           data={"doctor": self.doctor.pk, "register": {"full_name": "Unknown male", "gender": "M"},
                                 "death": {"declared_at": timezone.now().isoformat(), "declared_by": "Dr Rao"}})
        self.assertEqual(r.status_code, 201, r.data)
        self.assertEqual(r.data["status"], "done")
        self.assertTrue(r.data["intake"]["mlc"]["number"].startswith("MLC-"))
        bad = self.call_view(BroughtDeadView.as_view(), "post", "/x/", user_id=self.desk.pk, role="front_desk",
                             data={"doctor": self.doctor.pk, "register": {"full_name": "Unknown"}, "death": {"declared_by": "Dr Rao"}})
        self.assertEqual(bad.status_code, 400)
