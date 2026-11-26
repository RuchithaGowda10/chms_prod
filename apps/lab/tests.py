"""apps/lab/tests.py — the rules of the lab: a test is a price-list service, a report can be attached only once its bill is paid, and delivery needs a file."""
from datetime import date
from decimal import Decimal

from apps.billing.models import BillingService, Invoice
from apps.lab.models import LabRequest, LabTest
from apps.lab.views import LabCatalogView, LabReportUploadView, LabRequestStatusView
from apps.opd.models import Appointment, OPDEncounter
from core.tests.testing import HospitalDBTestCase, make_branch, make_patient, make_staff, requires_hospital_db


@requires_hospital_db
class LabRulesTests(HospitalDBTestCase):
    def setUp(self):
        super().setUp()
        db = self.hospital_alias
        self.branch, self.place = make_branch(db)
        self.tech = make_staff(db, "lab_tech", email="lab@example.test", phone="9000000011", place=self.place)
        self.doctor = make_staff(db, "doctor", email="doc@example.test", phone="9000000012", place=self.place)
        self.patient = make_patient(db, "AW-LAB-1", uhid="UHID-LAB-1", branch=self.branch)
        self.service = BillingService.objects.using(db).create(name="Complete Blood Count", unit_price=Decimal("350"))
        self.test = LabTest.objects.using(db).create(name="CBC", service=self.service, sample_type="blood")
        appt = Appointment.objects.using(db).create(patient=self.patient, doctor=self.doctor, branch_department=self.place, scheduled_date=date.today())
        enc = OPDEncounter.objects.using(db).create(appointment=appt)
        self.invoice = Invoice.objects.using(db).create(patient=self.patient, branch=self.branch, invoice_number="INV-LAB-1", status="issued",
                                                         subtotal=Decimal("350"), total_amount=Decimal("350"))
        self.req = LabRequest.objects.using(db).create(patient=self.patient, encounter=enc, appointment=appt, test=self.test, requested_by=self.doctor,
                                                        branch=self.branch, request_number="LR-000001", invoice=self.invoice)

    def post_report(self, **data):
        return self.call_view(LabReportUploadView.as_view(), "post", f"/api/v1/lab/requests/{self.req.pk}/report/", user_id=self.tech.pk, role="lab_tech",
                              data=data, view_kwargs={"pk": self.req.pk})

    def pay(self):
        Invoice.objects.using(self.hospital_alias).filter(pk=self.invoice.pk).update(status="paid", paid_amount=Decimal("350"))

    def test_a_report_is_refused_until_the_bill_is_paid(self):
        resp = self.post_report(result_summary="Hb low")
        self.assertEqual(resp.status_code, 409)

    def test_once_paid_a_draft_can_be_saved(self):
        self.pay()
        resp = self.post_report(result_summary="Hb low")
        self.assertEqual(resp.status_code, 201, resp.data)

    def test_delivering_needs_a_file(self):
        self.pay()
        resp = self.post_report(result_summary="Hb low", deliver=True)
        self.assertEqual(resp.status_code, 400)

    def test_a_request_is_completed_by_its_report_not_by_hand(self):
        resp = self.call_view(LabRequestStatusView.as_view(), "patch", f"/api/v1/lab/requests/{self.req.pk}/status/", user_id=self.tech.pk, role="lab_tech",
                              data={"status": "completed"}, view_kwargs={"pk": self.req.pk})
        self.assertEqual(resp.status_code, 400)

    def test_a_sample_can_be_marked_collected(self):
        resp = self.call_view(LabRequestStatusView.as_view(), "patch", f"/api/v1/lab/requests/{self.req.pk}/status/", user_id=self.tech.pk, role="lab_tech",
                              data={"status": "collected"}, view_kwargs={"pk": self.req.pk})
        self.assertEqual(resp.status_code, 200)
        self.req.refresh_from_db(using=self.hospital_alias)
        self.assertIsNotNone(self.req.collected_at)

    def test_the_same_service_cannot_be_two_lab_tests(self):
        resp = self.call_view(LabCatalogView.as_view(), "post", "/api/v1/lab/catalog/", user_id=self.tech.pk, role="lab_tech",
                              data={"service": self.service.pk, "sample_type": "blood", "turnaround_hours": 24})
        self.assertEqual(resp.status_code, 400)

    def test_a_request_knows_whether_its_bill_is_paid(self):
        self.assertFalse(self.req.is_paid)
        self.pay()
        self.req.refresh_from_db(using=self.hospital_alias)
        self.req = LabRequest.objects.using(self.hospital_alias).select_related("invoice").get(pk=self.req.pk)
        self.assertTrue(self.req.is_paid)
