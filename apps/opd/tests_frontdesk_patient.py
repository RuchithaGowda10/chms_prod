"""apps/opd/tests_frontdesk_patient.py — destructive / adversarial cases between the front desk and the patient portal, both writing the same appointments.

Every test states the behaviour a hospital would expect. A failing test is a real defect, not a flaky test. Runs in the throw-away test database only.
"""
import datetime as dt
from decimal import Decimal
from unittest import mock

from core.tests.testing import HospitalDBTestCase, make_branch, make_patient, make_staff, requires_hospital_db

TODAY = dt.date.today()
TOMORROW = TODAY + dt.timedelta(days=1)
YESTERDAY = TODAY - dt.timedelta(days=1)


class _Helpers:
    def setUp(self):
        super().setUp()
        from apps.hospital_master.models import Hospital
        from apps.opd.models import AppointmentType
        db = self.hospital_alias
        self.hospital = Hospital.objects.using("default").get_or_create(
            db_name=db, defaults={"name": "Test Hospital", "hospital_code": "TST-1", "is_active": True})[0]
        self.branch, self.place = make_branch(db)
        AppointmentType.objects.using(db).get_or_create(value="opd", defaults={"label": "OPD"})
        self.doctor = make_staff(db, "doctor", email="doc1@example.test", phone="9000000011", first_name="Asha", last_name="Rao", place=self.place)
        self.doctor2 = make_staff(db, "doctor", email="doc2@example.test", phone="9000000012", first_name="Ravi", last_name="Iyer", place=self.place)
        self.desk = make_staff(db, "front_desk", email="fd@example.test", phone="9000000013", place=self.place)
        self.acct, self.hp = self.account("AWPID-T-0001", "Ruchitha Test", "9100000001")
        self.other, self.other_hp = self.account("AWPID-T-0002", "Other Person", "9100000002")

    # ---------------------------------------------------------------- helpers
    def account(self, awpid, name, mobile):
        """A patient who can sign in to the portal (has a password) and is registered at this hospital."""
        from apps.patients.models import Patient
        hp = make_patient(self.hospital_alias, awpid, branch=self.branch, full_name=name, mobile=mobile)
        acct = Patient.objects.using("default").get(awpid=awpid)
        Patient.objects.using("default").filter(pk=acct.pk).update(password="pbkdf2_sha256$1$x$y", mobile=mobile)
        return Patient.objects.using("default").get(pk=acct.pk), hp

    def dependent(self, guardian, awpid="AWPID-T-DEP1", name="Little Child"):
        from apps.patients.models import Patient, PatientRelationship
        hp = make_patient(self.hospital_alias, awpid, branch=self.branch, full_name=name)
        dep = Patient.objects.using("default").get(awpid=awpid)
        PatientRelationship.objects.using("default").create(guardian=guardian, dependent=dep, relationship="child")
        return dep, hp

    def desk_call(self, view, method, path, data=None, **kw):
        return self.call_view(view, method, path, user_id=self.desk.pk, role="front_desk", data=data, **kw)

    def desk_book(self, hp, doctor=None, date=None, time=None, **extra):
        from apps.opd.views import AppointmentListCreateView
        data = {"patient_id": hp.pk, "doctor_id": (doctor or self.doctor).pk, "appointment_type": "opd",
                "scheduled_date": str(date or TODAY), **extra}
        if time:
            data["scheduled_time"] = time
        return self.desk_call(AppointmentListCreateView.as_view(), "post", "/api/v1/opd/appointments/", data)

    def patient_call(self, view, method, path, acct, data=None, **kw):
        from core.api.authentication import MockUser
        from rest_framework.test import APIRequestFactory, force_authenticate
        request = getattr(APIRequestFactory(), method)(path, data or {}, format="json")
        force_authenticate(request, user=MockUser({"user_id": acct.pk, "role": "patient", "awpid": acct.awpid}))
        return view(request, **kw)

    def my_bookings(self, acct):
        from apps.patients.views import PortalMyBookingsView
        resp = self.patient_call(PortalMyBookingsView.as_view(), "get", "/api/v1/portal/my-bookings/", acct)
        self.assertEqual(resp.status_code, 200, getattr(resp, "data", None))
        return resp.data["results"]

    def portal_book(self, acct, doctor=None, date=None, time=None, for_awpid=None, **extra):
        from apps.patients.views import PortalBookView
        data = {"hospital_id": self.hospital.pk, "doctor_id": (doctor or self.doctor).pk, "scheduled_date": str(date or TOMORROW), **extra}
        if time:
            data["scheduled_time"] = time
        if for_awpid:
            data["patient_awpid"] = for_awpid
        with mock.patch("apps.patients.views._patient_app_enabled", return_value=True):
            return self.patient_call(PortalBookView.as_view(), "post", "/api/v1/portal/book/", acct, data)

    def booking_of(self, appt_id):
        from apps.patients.models import PatientBooking
        return PatientBooking.objects.using("default").filter(appointment_id=appt_id).first()

    def desk_status(self, appt_id, status):
        from apps.opd.views import AppointmentStatusView
        return self.desk_call(AppointmentStatusView.as_view(), "post", f"/x/{appt_id}/status/", {"status": status}, view_kwargs={"pk": appt_id})

    def portal_cancel(self, acct, booking_id):
        from apps.patients.views import PortalCancelBookingView
        return self.patient_call(PortalCancelBookingView.as_view(), "post", "/x/cancel/", acct, view_kwargs={"pk": booking_id}) \
            if False else self._cancel(acct, booking_id)

    def _cancel(self, acct, booking_id):
        from apps.patients.views import PortalCancelBookingView
        from core.api.authentication import MockUser
        from rest_framework.test import APIRequestFactory, force_authenticate
        request = APIRequestFactory().post("/x/", {}, format="json")
        force_authenticate(request, user=MockUser({"user_id": acct.pk, "role": "patient", "awpid": acct.awpid}))
        return PortalCancelBookingView.as_view()(request, pk=booking_id)

    def portal_reschedule(self, acct, booking_id, date, time=None):
        from apps.patients.views import PortalRescheduleBookingView
        from core.api.authentication import MockUser
        from rest_framework.test import APIRequestFactory, force_authenticate
        data = {"scheduled_date": str(date)}
        if time:
            data["scheduled_time"] = time
        request = APIRequestFactory().post("/x/", data, format="json")
        force_authenticate(request, user=MockUser({"user_id": acct.pk, "role": "patient", "awpid": acct.awpid}))
        return PortalRescheduleBookingView.as_view()(request, pk=booking_id)



@requires_hospital_db
class FrontDeskPatientTests(_Helpers, HospitalDBTestCase):
    # ================================================================ 1. does the patient see what the front desk booked?
    def test_01_desk_booking_for_a_portal_patient_shows_in_their_login(self):
        resp = self.desk_book(self.hp)
        self.assertEqual(resp.status_code, 201, resp.data)
        rows = self.my_bookings(self.acct)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["patient_awpid"], self.acct.awpid)
        self.assertEqual(rows[0]["date"], str(TODAY))

    def test_02_desk_booking_for_a_dependent_shows_in_the_guardian_login(self):
        dep, dep_hp = self.dependent(self.acct)
        self.assertEqual(self.desk_book(dep_hp).status_code, 201)
        rows = self.my_bookings(self.acct)
        self.assertEqual([r["patient_awpid"] for r in rows], [dep.awpid])

    def test_03_desk_booking_for_a_patient_without_an_account_does_not_crash_and_leaks_to_nobody(self):
        walkin = make_patient(self.hospital_alias, "AWPID-T-WALKIN", branch=self.branch, full_name="Walk In")
        self.assertEqual(self.desk_book(walkin).status_code, 201)
        self.assertEqual(self.my_bookings(self.acct), [])
        self.assertEqual(self.my_bookings(self.other), [])

    def test_04_one_patients_booking_never_shows_in_another_login(self):
        self.desk_book(self.hp)
        self.assertEqual(self.my_bookings(self.other), [])

    def test_05_a_desk_booking_is_not_listed_twice_if_the_sync_runs_again(self):
        from apps.patients.models import PatientBooking
        from apps.patients.services import sync_patient_booking
        from apps.opd.models import Appointment
        resp = self.desk_book(self.hp)
        appt = Appointment.objects.using(self.hospital_alias).get(pk=resp.data["appointment_id"])
        sync_patient_booking(appt, self.hospital_alias)
        sync_patient_booking(appt, self.hospital_alias)
        self.assertEqual(PatientBooking.objects.using("default").filter(appointment_id=appt.pk).count(), 1)

    def test_06_a_failing_sync_never_blocks_the_desk_booking(self):
        with mock.patch("apps.patients.services.accounts", side_effect=RuntimeError("ledger down")):
            resp = self.desk_book(self.hp)
        # the appointment is the source of truth: if the ledger write fails the desk must still get its appointment ...
        self.assertEqual(resp.status_code, 201, getattr(resp, "data", None))

    def test_07_an_appointment_whose_ledger_row_is_missing_is_repaired_when_the_patient_looks(self):
        """The ledger row is what the patient list reads. If it was lost (sync failed once), opening My Bookings must not stay empty forever."""
        from apps.patients.models import PatientBooking
        resp = self.desk_book(self.hp)
        PatientBooking.objects.using("default").filter(appointment_id=resp.data["appointment_id"]).delete()
        self.assertEqual(self.my_bookings(self.acct), [])           # until it is repaired the patient cannot see it
        from django.core.management import call_command
        from io import StringIO
        call_command("repair_patient_bookings", stdout=StringIO())
        self.assertEqual(len(self.my_bookings(self.acct)), 1, "the repair command did not bring the desk booking back")
        call_command("repair_patient_bookings", stdout=StringIO())   # and running it again adds nothing
        self.assertEqual(PatientBooking.objects.using("default").filter(appointment_id=resp.data["appointment_id"]).count(), 1)

    # ================================================================ 2. desk actions after booking -> patient view
    def test_10_desk_reschedule_moves_the_booking_the_patient_sees(self):
        from apps.opd.views import AppointmentRescheduleView
        appt_id = self.desk_book(self.hp, date=TOMORROW).data["appointment_id"]
        later = TODAY + dt.timedelta(days=9)
        resp = self.desk_call(AppointmentRescheduleView.as_view(), "post", "/x/", {"scheduled_date": str(later)}, view_kwargs={"pk": appt_id})
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(self.my_bookings(self.acct)[0]["date"], str(later))

    def test_11_desk_change_of_doctor_shows_the_new_doctor_to_the_patient(self):
        from apps.opd.views import AppointmentChangeDoctorView
        appt_id = self.desk_book(self.hp, date=TOMORROW).data["appointment_id"]
        resp = self.desk_call(AppointmentChangeDoctorView.as_view(), "post", "/x/", {"doctor_id": self.doctor2.pk}, view_kwargs={"pk": appt_id})
        self.assertEqual(resp.status_code, 200, getattr(resp, "data", None))
        self.assertIn("Iyer", self.my_bookings(self.acct)[0]["doctor"])

    def test_12_desk_cancel_shows_as_cancelled_to_the_patient(self):
        appt_id = self.desk_book(self.hp, date=TOMORROW).data["appointment_id"]
        self.assertEqual(self.desk_status(appt_id, "cancelled").status_code, 200)
        self.assertEqual(self.my_bookings(self.acct)[0]["status"], "cancelled")

    def test_13_desk_no_show_and_done_flow_reach_the_patient(self):
        appt_id = self.desk_book(self.hp).data["appointment_id"]        # booked for today: the patient is already waiting
        for status in ("in_progress", "done"):
            self.assertEqual(self.desk_status(appt_id, status).status_code, 200, status)
        self.assertEqual(self.my_bookings(self.acct)[0]["status"], "done")

    def test_14_the_patient_list_is_in_date_order_after_a_desk_reschedule(self):
        """Ordered by the ledger date: a booking the desk moved to an earlier day must not stay at its old place."""
        from apps.opd.views import AppointmentRescheduleView
        first = self.desk_book(self.hp, date=TODAY + dt.timedelta(days=2)).data["appointment_id"]
        self.desk_book(self.hp, doctor=self.doctor2, date=TODAY + dt.timedelta(days=5))
        self.desk_call(AppointmentRescheduleView.as_view(), "post", "/x/", {"scheduled_date": str(TODAY + dt.timedelta(days=8))}, view_kwargs={"pk": first})
        dates = [r["date"] for r in self.my_bookings(self.acct)]
        self.assertEqual(dates, sorted(dates, reverse=True))

    # ================================================================ 3. patient actions against the desk's state
    def test_20_patient_cannot_cancel_a_visit_already_in_progress(self):
        appt_id = self.desk_book(self.hp).data["appointment_id"]
        self.desk_status(appt_id, "waiting"); self.desk_status(appt_id, "in_progress")
        resp = self._cancel(self.acct, self.booking_of(appt_id).pk)
        self.assertEqual(resp.status_code, 400)

    def test_21_patient_cannot_reschedule_a_visit_the_desk_cancelled(self):
        appt_id = self.desk_book(self.hp, date=TOMORROW).data["appointment_id"]
        self.desk_status(appt_id, "cancelled")
        resp = self.portal_reschedule(self.acct, self.booking_of(appt_id).pk, TODAY + dt.timedelta(days=3))
        self.assertEqual(resp.status_code, 400)

    def test_22_patient_cannot_cancel_it_twice(self):
        appt_id = self.desk_book(self.hp, date=TOMORROW).data["appointment_id"]
        bid = self.booking_of(appt_id).pk
        self.assertEqual(self._cancel(self.acct, bid).status_code, 200)
        self.assertEqual(self._cancel(self.acct, bid).status_code, 400)

    def test_23_one_patient_cannot_cancel_or_reschedule_anothers_booking(self):
        appt_id = self.desk_book(self.hp, date=TOMORROW).data["appointment_id"]
        bid = self.booking_of(appt_id).pk
        self.assertEqual(self._cancel(self.other, bid).status_code, 404)
        self.assertEqual(self.portal_reschedule(self.other, bid, TODAY + dt.timedelta(days=3)).status_code, 404)

    def test_24_patient_cannot_book_for_someone_not_in_their_family(self):
        resp = self.portal_book(self.acct, for_awpid=self.other.awpid)
        self.assertEqual(resp.status_code, 403)

    def test_25_a_cancelled_slot_can_be_booked_again_by_the_other_side(self):
        appt_id = self.desk_book(self.hp, date=TOMORROW, time="10:00").data["appointment_id"]
        self.assertEqual(self._cancel(self.acct, self.booking_of(appt_id).pk).status_code, 200)
        resp = self.desk_book(self.other_hp, date=TOMORROW, time="10:00")
        self.assertEqual(resp.status_code, 201, getattr(resp, "data", None))

    # ================================================================ 4. both sides racing for the same thing
    def test_30_desk_and_patient_cannot_both_take_the_same_slot(self):
        self.assertEqual(self.desk_book(self.other_hp, date=TOMORROW, time="11:00").status_code, 201)
        resp = self.portal_book(self.acct, date=TOMORROW, time="11:00")
        self.assertEqual(resp.status_code, 409)

    def test_31_the_patient_cannot_take_a_slot_the_desk_took_first_by_rescheduling(self):
        self.desk_book(self.other_hp, date=TOMORROW, time="12:00")
        mine = self.desk_book(self.hp, date=TOMORROW, time="09:00").data["appointment_id"]
        resp = self.portal_reschedule(self.acct, self.booking_of(mine).pk, TOMORROW, "12:00")
        self.assertEqual(resp.status_code, 409)

    def test_32_a_patient_booking_the_same_doctor_and_day_twice_is_stopped_even_if_the_desk_made_the_first(self):
        self.desk_book(self.hp, date=TOMORROW)
        resp = self.portal_book(self.acct, date=TOMORROW)
        self.assertEqual(resp.status_code, 409)

    def test_33_the_desk_cannot_double_book_a_patient_the_portal_already_booked(self):
        self.assertEqual(self.portal_book(self.acct, date=TOMORROW).status_code, 201)
        self.assertEqual(self.desk_book(self.hp, date=TOMORROW).status_code, 409)

    def test_34_tokens_are_unique_for_a_doctor_and_day_across_both_sides(self):
        from apps.opd.models import Appointment
        self.desk_book(self.hp, date=TOMORROW)
        self.portal_book(self.other, date=TOMORROW)
        third, third_hp = self.account("AWPID-T-0003", "Third", "9100000003")
        self.desk_book(third_hp, date=TOMORROW)
        tokens = list(Appointment.objects.using(self.hospital_alias).filter(doctor_id=self.doctor.pk, scheduled_date=TOMORROW).values_list("token_number", flat=True))
        self.assertEqual(len(tokens), len(set(tokens)), tokens)

    # ================================================================ 5. invalid and hostile input
    def test_40_desk_cannot_book_in_the_past(self):
        self.assertEqual(self.desk_book(self.hp, date=YESTERDAY).status_code, 400)

    def test_41_desk_booking_with_unknown_patient_or_doctor_is_a_clean_404(self):
        from apps.opd.views import AppointmentListCreateView
        for bad in ({"patient_id": 999999, "doctor_id": self.doctor.pk}, {"patient_id": self.hp.pk, "doctor_id": 999999}):
            resp = self.desk_call(AppointmentListCreateView.as_view(), "post", "/x/", {**bad, "appointment_type": "opd", "scheduled_date": str(TOMORROW)})
            self.assertEqual(resp.status_code, 404, (bad, getattr(resp, "data", None)))

    def test_42_desk_cannot_book_with_an_inactive_doctor(self):
        from apps.hospital_setup.models import StaffUser
        StaffUser.objects.using(self.hospital_alias).filter(pk=self.doctor.pk).update(is_active=False)
        self.assertEqual(self.desk_book(self.hp).status_code, 404)

    def test_43_patient_cannot_book_far_in_the_future_or_in_the_past(self):
        self.assertEqual(self.portal_book(self.acct, date=YESTERDAY).status_code, 400)
        self.assertEqual(self.portal_book(self.acct, date=TODAY + dt.timedelta(days=4000)).status_code, 400)

    def test_44_garbage_ids_and_dates_are_400_not_500(self):
        from apps.patients.views import PortalBookView
        for body in ({"hospital_id": "abc", "doctor_id": "x"}, {"hospital_id": self.hospital.pk, "doctor_id": self.doctor.pk, "scheduled_date": "31-02-2026"}, {}):
            with mock.patch("apps.patients.views._patient_app_enabled", return_value=True):
                resp = self.patient_call(PortalBookView.as_view(), "post", "/x/", self.acct, body)
            self.assertEqual(resp.status_code, 400, body)

    def test_45_status_cannot_jump_from_done_back_to_waiting(self):
        appt_id = self.desk_book(self.hp).data["appointment_id"]
        for status in ("waiting", "in_progress", "done"):
            self.desk_status(appt_id, status)
        self.assertEqual(self.desk_status(appt_id, "waiting").status_code, 400)
        self.assertEqual(self.desk_status(appt_id, "cancelled").status_code, 400)

    def test_46_reschedule_by_the_desk_to_the_past_is_refused(self):
        from apps.opd.views import AppointmentRescheduleView
        appt_id = self.desk_book(self.hp, date=TOMORROW).data["appointment_id"]
        resp = self.desk_call(AppointmentRescheduleView.as_view(), "post", "/x/", {"scheduled_date": str(YESTERDAY)}, view_kwargs={"pk": appt_id})
        self.assertEqual(resp.status_code, 400)

    # ================================================================ 6. money and the patient's own cancel
    def _invoice_for(self, appt_id):
        from apps.billing.models import Invoice
        from apps.opd.models import Appointment
        appt = Appointment.objects.using(self.hospital_alias).get(pk=appt_id)
        return Invoice.objects.using(self.hospital_alias).create(
            patient=appt.patient, branch=self.branch, appointment=appt, invoice_number=f"INV-{appt_id}"[:20], status="issued",
            subtotal=Decimal("500"), total_amount=Decimal("500"))

    def test_50_desk_cancel_closes_the_unpaid_bill_of_the_visit(self):
        appt_id = self.desk_book(self.hp, date=TOMORROW).data["appointment_id"]
        inv = self._invoice_for(appt_id)
        self.desk_status(appt_id, "cancelled")
        inv.refresh_from_db(using=self.hospital_alias)
        self.assertEqual(inv.status, "cancelled")

    def test_51_patient_cancel_closes_the_unpaid_bill_of_the_visit_too(self):
        """The desk's cancel cancels the unpaid bill; the patient's own cancel must not leave it open."""
        appt_id = self.desk_book(self.hp, date=TOMORROW).data["appointment_id"]
        inv = self._invoice_for(appt_id)
        self.assertEqual(self._cancel(self.acct, self.booking_of(appt_id).pk).status_code, 200)
        inv.refresh_from_db(using=self.hospital_alias)
        self.assertEqual(inv.status, "cancelled", "a patient who cancels leaves an unpaid bill open at the desk")

    def test_52_patient_cancel_of_a_paid_visit_keeps_the_payment_on_the_visit(self):
        """Money already taken: the bill and its payment stay on the visit, and the response lists the bill so the desk can see it."""
        from apps.billing.models import Invoice
        appt_id = self.desk_book(self.hp, date=TOMORROW).data["appointment_id"]
        inv = self._invoice_for(appt_id)
        Invoice.objects.using(self.hospital_alias).filter(pk=inv.pk).update(paid_amount=Decimal("500"), status="paid")
        resp = self._cancel(self.acct, self.booking_of(appt_id).pk)
        self.assertIn(resp.status_code, (200, 400))
        inv.refresh_from_db(using=self.hospital_alias)
        if resp.status_code == 200:
            self.assertEqual(len(resp.data.get("bills_kept", [])), 1, "the paid bill is not reported back")
            self.assertEqual(inv.status, "paid", "a paid bill is not cancelled")


@requires_hospital_db
class FrontDeskPatientHarderTests(_Helpers, HospitalDBTestCase):
    """The second batch: privacy between family members, a patient with two hospitals, and moves that the desk and the patient can each make that undo the other's."""

    def test_60_an_unlinked_guardian_no_longer_sees_the_dependents_bookings(self):
        """Privacy: if the family link is removed the ex-guardian must lose sight of the child's visits."""
        from apps.patients.models import PatientRelationship
        dep, dep_hp = self.dependent(self.acct)
        self.desk_book(dep_hp, date=TOMORROW)
        self.assertEqual(len(self.my_bookings(self.acct)), 1)
        PatientRelationship.objects.using("default").filter(guardian=self.acct, dependent=dep).delete()
        self.assertEqual(self.my_bookings(self.acct), [], "an ex-guardian still sees the dependent's appointments")

    def test_61_a_desk_cancel_after_the_patient_cancelled_is_refused_not_double_processed(self):
        appt_id = self.desk_book(self.hp, date=TOMORROW).data["appointment_id"]
        self._cancel(self.acct, self.booking_of(appt_id).pk)
        self.assertEqual(self.desk_status(appt_id, "cancelled").status_code, 400)
        self.assertEqual(self.desk_status(appt_id, "waiting").status_code, 400)

    def test_62_the_patient_cannot_reschedule_a_visit_the_desk_marked_no_show(self):
        appt_id = self.desk_book(self.hp, date=TOMORROW).data["appointment_id"]
        self.desk_status(appt_id, "no_show")
        self.assertEqual(self.portal_reschedule(self.acct, self.booking_of(appt_id).pk, TODAY + dt.timedelta(days=4)).status_code, 400)

    def test_63_the_patient_cannot_reschedule_onto_a_day_that_already_has_a_visit_with_the_same_doctor(self):
        self.desk_book(self.hp, date=TODAY + dt.timedelta(days=2))
        second = self.desk_book(self.hp, date=TODAY + dt.timedelta(days=5)).data["appointment_id"]
        resp = self.portal_reschedule(self.acct, self.booking_of(second).pk, TODAY + dt.timedelta(days=2))
        self.assertEqual(resp.status_code, 409, "the patient now has two visits with one doctor on one day, which booking forbids")

    def test_64_a_desk_reschedule_onto_a_day_that_already_has_a_visit_with_the_same_doctor_is_refused(self):
        from apps.opd.views import AppointmentRescheduleView
        self.desk_book(self.hp, date=TODAY + dt.timedelta(days=2))
        second = self.desk_book(self.hp, date=TODAY + dt.timedelta(days=5)).data["appointment_id"]
        resp = self.desk_call(AppointmentRescheduleView.as_view(), "post", "/x/", {"scheduled_date": str(TODAY + dt.timedelta(days=2))}, view_kwargs={"pk": second})
        self.assertEqual(resp.status_code, 409, "the desk can create the double visit that booking forbids")

    def test_65_a_patient_with_two_visits_sees_both_and_a_cancel_touches_only_one(self):
        from apps.opd.models import Appointment
        first = self.desk_book(self.hp, doctor=self.doctor, date=TOMORROW).data["appointment_id"]
        second = self.desk_book(self.hp, doctor=self.doctor2, date=TOMORROW).data["appointment_id"]
        self.assertEqual(len(self.my_bookings(self.acct)), 2)
        self.assertEqual(self._cancel(self.acct, self.booking_of(first).pk).status_code, 200)
        self.assertEqual(Appointment.objects.using(self.hospital_alias).get(pk=first).status, "cancelled")
        self.assertEqual(Appointment.objects.using(self.hospital_alias).get(pk=second).status, "scheduled")
        self.assertEqual(self.booking_of(second).status, "scheduled")

    def test_66_a_booking_whose_hospital_appointment_was_removed_does_not_break_the_patients_list(self):
        from apps.opd.models import Appointment
        appt_id = self.desk_book(self.hp, date=TOMORROW).data["appointment_id"]
        self.desk_book(self.hp, doctor=self.doctor2, date=TOMORROW)
        Appointment.objects.using(self.hospital_alias).filter(pk=appt_id).delete()
        self.assertEqual(len(self.my_bookings(self.acct)), 2)           # the list still loads

    def test_67_long_and_markup_filled_complaints_are_kept_as_text_and_do_not_break_the_list(self):
        text = "<script>alert(1)</script> " + "x" * 5000
        self.assertEqual(self.desk_book(self.hp, date=TOMORROW, chief_complaint=text).status_code, 201)
        rows = self.my_bookings(self.acct)
        self.assertEqual(len(rows), 1)
        self.assertIn("<script>", rows[0]["chief_complaint"])     # stored as text; the page must escape it (React does)

    def test_68_booking_for_a_hospital_that_is_closed_to_online_booking_is_refused(self):
        from apps.patients.views import PortalBookView
        with mock.patch("apps.patients.views._patient_app_enabled", return_value=False):
            resp = self.patient_call(PortalBookView.as_view(), "post", "/x/", self.acct,
                                     {"hospital_id": self.hospital.pk, "doctor_id": self.doctor.pk, "scheduled_date": str(TOMORROW)})
        self.assertEqual(resp.status_code, 403)

    def test_69_changing_the_doctor_to_one_already_booked_at_that_time_does_not_create_a_clash(self):
        from apps.opd.views import AppointmentChangeDoctorView
        self.desk_book(self.other_hp, doctor=self.doctor2, date=TOMORROW, time="10:30")
        mine = self.desk_book(self.hp, date=TOMORROW, time="10:30").data["appointment_id"]
        resp = self.desk_call(AppointmentChangeDoctorView.as_view(), "post", "/x/", {"doctor_id": self.doctor2.pk}, view_kwargs={"pk": mine})
        self.assertEqual(resp.status_code, 409, "two patients now hold one doctor's 10:30 slot")



@requires_hospital_db
class VisitsForTheAppTests(_Helpers, HospitalDBTestCase):
    """What the mobile app's Visits screens ask the portal for: the Past list's order, the filter's counts, and one completed visit's
    details with its bills."""

    def setUp(self):
        super().setUp()
        self._booked = 0

    def make_visit(self, status, days_ago):
        """A visit of the patient that is `status` and `days_ago` days past (the booking and its hospital appointment agree)."""
        from django.utils import timezone
        from apps.opd.models import Appointment
        from apps.patients.models import PatientBooking
        self._booked += 1
        resp = self.portal_book(self.acct, date=TOMORROW + dt.timedelta(days=self._booked))
        self.assertEqual(resp.status_code, 201, resp.data)
        booking = PatientBooking.objects.using("default").get(pk=resp.data["booking_id"])
        day = TODAY - dt.timedelta(days=days_ago)
        changes = {"completed_at": timezone.now()} if status == "done" else {}          # a completed visit is dated
        Appointment.objects.using(self.hospital_alias).filter(pk=booking.appointment_id).update(status=status, scheduled_date=day, token_number=100 + self._booked, **changes)
        PatientBooking.objects.using("default").filter(pk=booking.pk).update(status=status, scheduled_date=day)
        return booking

    def listing(self, **params):
        from apps.patients.views import PortalMyBookingsView
        resp = self.patient_call(PortalMyBookingsView.as_view(), "get", "/x/", self.acct, params)
        self.assertEqual(resp.status_code, 200, getattr(resp, "data", None))
        return [r["patient_booking_id"] for r in resp.data["results"]]

    def details(self, booking):
        from apps.patients.views import PortalBookingDetailView
        return self.patient_call(PortalBookingDetailView.as_view(), "get", "/x/", self.acct, pk=booking.pk)

    def bill(self, booking, number, status, paid="0"):
        from apps.billing.models import Invoice
        from apps.opd.models import Appointment
        appt = Appointment.objects.using(self.hospital_alias).get(pk=booking.appointment_id)
        return Invoice.objects.using(self.hospital_alias).create(
            patient=self.hp, branch=self.branch, invoice_number=number, status=status, appointment=appt,
            subtotal=Decimal("500"), total_amount=Decimal("500"), paid_amount=Decimal(paid))

    # ------------------------------------------------------------------------------------------------ the Past list
    def test_past_visits_come_completed_then_cancelled_then_not_attended_each_newest_first(self):
        not_attended_old = self.make_visit("no_show", 9)
        done_old = self.make_visit("done", 8)
        cancelled = self.make_visit("cancelled", 3)
        not_attended_new = self.make_visit("no_show", 2)
        done_new = self.make_visit("done", 4)
        never_attended = self.make_visit("scheduled", 6)        # still stored as scheduled long after its day: shown as Not Attended
        self.assertEqual(self.listing(segment="past"),
                         [b.pk for b in (done_new, done_old, cancelled, not_attended_new, never_attended, not_attended_old)])

    def test_choosing_a_status_keeps_the_plain_newest_first_order(self):
        old_done, new_done = self.make_visit("done", 8), self.make_visit("done", 2)
        self.make_visit("cancelled", 5)
        self.assertEqual(self.listing(segment="past", status="done,cancelled"), [new_done.pk, *self.listing(segment="past", status="cancelled"), old_done.pk])

    def test_upcoming_visits_stay_soonest_first(self):
        later, sooner = self.portal_book(self.acct, date=TOMORROW + dt.timedelta(days=5)), self.portal_book(self.acct, date=TOMORROW)
        self.assertEqual(self.listing(segment="upcoming"), [sooner.data["booking_id"], later.data["booking_id"]])

    # ------------------------------------------------------------------------------------------------ the filter's counts
    def test_the_filter_counts_every_visit_even_when_two_are_alike(self):
        from apps.patients.views import PortalBookingFacetsView
        self.make_visit("done", 3)
        self.make_visit("done", 3)                              # the same day, hospital and status as the first
        resp = self.patient_call(PortalBookingFacetsView.as_view(), "get", "/x/", self.acct, {"segment": "past"})
        self.assertEqual(resp.data["statuses"], [{"value": "done", "count": 2}])
        self.assertEqual(resp.data["hospitals"][0]["count"], 2)

    # ------------------------------------------------------------------------------------------------ a visit's bills
    def test_a_completed_visit_shows_its_bills_that_are_out_of_draft_whatever_the_amount(self):
        booking = self.make_visit("done", 2)
        self.bill(booking, "INV-DRAFT", "draft")
        self.bill(booking, "INV-ISSUED", "issued")
        self.bill(booking, "INV-PAID", "paid", paid="500")
        self.bill(booking, "INV-CANCELLED", "cancelled")
        bills = [d for d in self.details(booking).data["documents"] if d["doc_type"] == "medical_bill"]
        self.assertEqual([(d["bill"]["invoice_number"], d["bill"]["status"]) for d in bills],
                         [("INV-ISSUED", "issued"), ("INV-PAID", "paid"), ("INV-CANCELLED", "cancelled")])
        self.assertEqual(bills[0]["bill"]["paid_amount"], "0.00")
        self.assertTrue(all(d["medical_document_id"] is None for d in bills))          # no file yet: the receipt makes it when the patient taps

    def test_a_bill_that_already_has_its_file_carries_that_documents_id(self):
        from apps.documents.lib_documents import source_uuid
        from apps.documents.models import MedicalDocument
        booking = self.make_visit("done", 2)
        inv = self.bill(booking, "INV-1", "issued")
        doc = MedicalDocument(patient=self.acct, document_ref_name="INV-1.pdf", status="completed", doc_classification="medical_bill",
                              source_type=MedicalDocument.Source.INVOICE, source_id=source_uuid(f"{self.hospital_alias}:invoice:{inv.pk}"))
        doc.file_name = "patients/x/invoices/INV-1.pdf"
        doc.save()
        (bill,) = [d for d in self.details(booking).data["documents"] if d["doc_type"] == "medical_bill"]
        self.assertEqual((bill["medical_document_id"], bill["title"]), (doc.pk, "INV-1.pdf"))

    def test_a_visit_that_is_not_completed_shows_no_bills(self):
        for status in ("cancelled", "in_progress", "no_show"):
            booking = self.make_visit(status, 2)
            self.bill(booking, f"INV-{status}", "issued")
            self.assertEqual(self.details(booking).data["documents"], [], status)

    def test_a_completed_visit_with_only_a_draft_bill_has_nothing_attached_yet(self):
        booking = self.make_visit("done", 2)
        self.bill(booking, "INV-DRAFT-ONLY", "draft")
        self.assertEqual(self.details(booking).data["documents"], [])
