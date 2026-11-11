"""apps/opd/tests_frontdesk_race.py — the desk and the portal pressing Book at the same moment. Real threads and real commits, so it is kept apart from the rolled-back cases of tests_frontdesk_patient.py."""
import datetime as dt

from core.tests.testing import HospitalDBTransactionTestCase, make_branch, make_patient, make_staff, requires_hospital_db

TOMORROW = dt.date.today() + dt.timedelta(days=1)


@requires_hospital_db
class FrontDeskPatientRaceTests(HospitalDBTransactionTestCase):
    """The desk and the portal pressing Book at the same moment for the same doctor slot: only one may win."""

    def test_70_simultaneous_bookings_for_one_slot_give_one_appointment(self):
        import threading
        from django.db import connections
        from apps.hospital_master.models import Hospital
        from apps.opd.models import Appointment, AppointmentType
        from apps.opd.views import AppointmentListCreateView
        db = self.hospital_alias
        Hospital.objects.using("default").get_or_create(db_name=db, defaults={"name": "Test Hospital", "hospital_code": "TST-1", "is_active": True})
        branch, place = make_branch(db)
        AppointmentType.objects.using(db).get_or_create(value="opd", defaults={"label": "OPD"})
        doctor = make_staff(db, "doctor", email="race-doc@example.test", phone="9000000021", place=place)
        desk = make_staff(db, "front_desk", email="race-fd@example.test", phone="9000000022", place=place)
        patients = [make_patient(db, f"AWPID-RACE-{i}", branch=branch, full_name=f"Racer {i}") for i in range(4)]
        results, barrier = [], threading.Barrier(len(patients))

        def book(hp):
            try:
                barrier.wait(timeout=10)
                resp = self.call_view(AppointmentListCreateView.as_view(), "post", "/x/", user_id=desk.pk, role="front_desk",
                                      data={"patient_id": hp.pk, "doctor_id": doctor.pk, "appointment_type": "opd",
                                            "scheduled_date": str(TOMORROW), "scheduled_time": "09:00"})
                results.append(resp.status_code)
            except Exception as exc:       # an exception is a failed booking too
                results.append(type(exc).__name__)
            finally:
                connections.close_all()

        threads = [threading.Thread(target=book, args=(hp,)) for hp in patients]
        [t.start() for t in threads]
        [t.join(timeout=60) for t in threads]
        held = Appointment.objects.using(db).filter(doctor_id=doctor.pk, scheduled_date=TOMORROW, scheduled_time="09:00").exclude(status="cancelled").count()
        self.assertEqual(held, 1, f"{held} appointments hold the same slot (results {results})")
