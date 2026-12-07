"""apps/opd/tests_booking_branch.py — booking a doctor at a branch they do not work at is refused with 400, not a server error."""
import datetime as dt

from core.tests.testing import HospitalDBTestCase, ensure_hospital, make_branch, make_patient, make_staff, requires_hospital_db

TOMORROW = dt.date.today() + dt.timedelta(days=1)


@requires_hospital_db
class BookingAtTheWrongBranchTests(HospitalDBTestCase):

    def test_booking_a_doctor_at_a_branch_they_do_not_work_at_is_a_400(self):
        from apps.opd.models import Appointment, AppointmentType
        from apps.opd.views import AppointmentListCreateView
        db = self.hospital_alias
        ensure_hospital(1)
        AppointmentType.objects.using(db).get_or_create(value="opd", defaults={"label": "OPD"})
        _, place_a = make_branch(db, "A")
        branch_b, _ = make_branch(db, "B")
        doctor = make_staff(db, "doctor", place=place_a, email="wb-doc@example.test", phone="9000000031")
        desk = make_staff(db, "front_desk", place=place_a, email="wb-fd@example.test", phone="9000000032")
        patient = make_patient(db, "AWPID-WB-1")
        data = {"patient_id": patient.pk, "doctor_id": doctor.pk, "appointment_type": "opd", "scheduled_date": str(TOMORROW)}

        resp = self.call_view(AppointmentListCreateView.as_view(), "post", f"/x/?branch_id={branch_b.pk}", user_id=desk.pk, role="front_desk", data=data)

        self.assertEqual(resp.status_code, 400)
        self.assertIn("doctor", resp.data["errors"])
        self.assertFalse(Appointment.objects.using(db).filter(doctor=doctor).exists())

        ok = self.call_view(AppointmentListCreateView.as_view(), "post", "/x/", user_id=desk.pk, role="front_desk", data=data)
        self.assertEqual(ok.status_code, 201)
