"""apps/lab/tests_e2e.py — the whole lab journey through the real views, as the people at each desk would do it:

    patient arrives at the front desk  ->  an appointment is booked  ->  the visit is billed and the front desk adds a lab test  (or the doctor orders it)
    ->  the test reaches the lab technician  ->  the lab cannot attach a report while the bill is unpaid  ->  the patient pays at the desk
    ->  the lab attaches and delivers the report  ->  the report is in the patient's My Reports as a Lab report."""
import base64
from datetime import date
from decimal import Decimal
from unittest import mock

from apps.billing.models import BillingService, Invoice, ServiceCategory
from apps.billing.views import InvoiceItemCreateView, InvoiceListCreateView, PaymentCreateView
from apps.lab.models import LabRequest, LabTest
from apps.lab.views import LabCatalogView, LabReportUploadView, LabRequestListCreateView
from apps.opd.models import OPDEncounter
from apps.opd.views import AppointmentListCreateView, EncounterCreateView
from apps.patients.models import Patient
from apps.patients.views import PortalDocumentListCreateView
from core.tests.testing import HospitalDBTestCase, ensure_hospital, make_branch, make_patient, make_staff, requires_hospital_db

# a one-page PDF: enough for the file check (it looks at the real file signature) and for the PDF tools
_PDF = (b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
        b"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R/Size 4>>\n%%EOF\n")
PDF_DATA_URI = "data:application/pdf;base64," + base64.b64encode(_PDF).decode()


@requires_hospital_db
class LabJourneyTests(HospitalDBTestCase):
    def setUp(self):
        super().setUp()
        patches = [mock.patch("apps.billing.views.keep_patient_copy"),                     # the bill's PDF copy needs a real hospital row
                   mock.patch("apps.documents.lib_documents._queue_processing")]            # reading the report's values is a background job
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        db = self.hospital_alias
        ensure_hospital(1)                                                                  # the hospital whose reports these are (call_view uses hospital 1)
        self.branch, self.place = make_branch(db)
        self.front = make_staff(db, "front_desk", email="fd@example.test", phone="9000000021", place=self.place)
        self.doctor = make_staff(db, "doctor", email="doc@example.test", phone="9000000022", place=self.place)
        self.tech = make_staff(db, "lab_tech", email="lab@example.test", phone="9000000023", place=self.place)
        self.patient = make_patient(db, "AW-LAB-E2E", uhid="UHID-E2E", branch=self.branch, full_name="Arohi Sharma", mobile="9000012345")
        Patient.objects.using("default").filter(awpid="AW-LAB-E2E").update(password="x")          # a patient who can sign in to the app
        category = ServiceCategory.objects.using(db).create(name="Laboratory")
        self.service = BillingService.objects.using(db).create(name="Complete Blood Count", unit_price=Decimal("350"), category=category)

    # ── helpers: each one is one person doing one thing ──────────────────────────────────────────
    def as_(self, who, role, view, method, path, data=None, **kw):
        return self.call_view(view.as_view(), method, path, user_id=who.pk, role=role, data=data, **kw)

    def lab_tech_adds_the_test_to_the_catalogue(self):
        resp = self.as_(self.tech, "lab_tech", LabCatalogView, "post", "/api/v1/lab/catalog/", {"service": self.service.pk, "sample_type": "blood", "turnaround_hours": 6})
        self.assertEqual(resp.status_code, 201, resp.data)

    def front_desk_books_and_bills_the_visit(self):
        resp = self.as_(self.front, "front_desk", AppointmentListCreateView, "post", "/api/v1/opd/appointments/",
                        {"patient_id": self.patient.pk, "doctor_id": self.doctor.pk, "scheduled_date": date.today().isoformat(), "chief_complaint": "Fever"})
        self.assertEqual(resp.status_code, 201, resp.data)
        self.appointment_id = resp.data["appointment_id"] if "appointment_id" in resp.data else resp.data["id"]
        resp = self.as_(self.front, "front_desk", InvoiceListCreateView, "post", "/api/v1/billing/invoices/", {"appointment_id": self.appointment_id, "items": []})
        self.assertEqual(resp.status_code, 201, resp.data)
        self.invoice = Invoice.objects.using(self.hospital_alias).get(appointment_id=self.appointment_id)

    def front_desk_adds_the_lab_test_as_a_service(self):
        resp = self.as_(self.front, "front_desk", InvoiceItemCreateView, "post", f"/api/v1/billing/invoices/{self.invoice.pk}/items/",
                        {"service": self.service.pk, "quantity": 1}, view_kwargs={"pk": self.invoice.pk})
        self.assertEqual(resp.status_code, 201, resp.data)

    def lab_requests(self, **params):
        resp = self.as_(self.tech, "lab_tech", LabRequestListCreateView, "get", "/api/v1/lab/requests/")
        self.assertEqual(resp.status_code, 200, resp.data)
        return resp.data["data"]["results"]

    def attach_report(self, request_id, **extra):
        return self.as_(self.tech, "lab_tech", LabReportUploadView, "post", f"/api/v1/lab/requests/{request_id}/report/",
                        {"result_summary": "Haemoglobin 9.1 g/dL, low", "file_data": PDF_DATA_URI, **extra}, view_kwargs={"pk": request_id})

    def patient_pays_at_the_desk(self):
        self.invoice.refresh_from_db(using=self.hospital_alias)
        resp = self.as_(self.front, "front_desk", PaymentCreateView, "post", "/api/v1/billing/payments/",
                        {"invoice": self.invoice.pk, "amount": str(self.invoice.total_amount), "payment_mode": "cash"})
        self.assertEqual(resp.status_code, 201, resp.data)
        self.invoice.refresh_from_db(using=self.hospital_alias)
        self.assertEqual(self.invoice.status, "paid")

    def patients_my_reports(self, **query):
        patient = Patient.objects.using("default").get(awpid="AW-LAB-E2E")
        resp = self.call_view(PortalDocumentListCreateView.as_view(), "get", "/api/v1/portal/documents/", user_id=patient.pk, role="patient", data=query)
        self.assertEqual(resp.status_code, 200, getattr(resp, "data", None))
        body = resp.data.get("data", resp.data)
        return body.get("results", body) if isinstance(body, dict) else body

    # ── the journey ─────────────────────────────────────────────────────────────────────────────
    def test_front_desk_adds_the_test_and_the_report_reaches_my_reports_only_after_payment(self):
        self.lab_tech_adds_the_test_to_the_catalogue()
        self.front_desk_books_and_bills_the_visit()
        self.assertEqual(self.lab_requests(), [], "nothing is for the lab until a test is on a bill")

        self.front_desk_adds_the_lab_test_as_a_service()
        rows = self.lab_requests()
        self.assertEqual(len(rows), 1, "the test reaches the lab as soon as it is on the bill")
        row = rows[0]
        self.assertEqual((row["test_name"], row["patient_name"], row["payment_status"], row["status"]), ("Complete Blood Count", "Arohi Sharma", "pending", "ordered"))
        self.assertTrue(row["request_number"])

        # unpaid: the lab cannot attach or deliver a report
        resp = self.attach_report(row["id"], deliver=True)
        self.assertEqual(resp.status_code, 409, resp.data)
        self.assertEqual(self.patients_my_reports(), [], "nothing reaches the patient")

        # the patient pays at the desk; now the lab can deliver
        self.patient_pays_at_the_desk()
        self.assertEqual(self.lab_requests()[0]["payment_status"], "paid")
        resp = self.attach_report(row["id"], deliver=True)
        self.assertEqual(resp.status_code, 201, resp.data)
        self.assertEqual(LabRequest.objects.using(self.hospital_alias).get(pk=row["id"]).status, "completed")

        # the report is in the patient's My Reports, as a Lab report
        docs = self.patients_my_reports()
        self.assertEqual(len(docs), 1, docs)
        self.assertEqual(docs[0]["doc_type"], "lab_report")
        self.assertEqual(self.patients_my_reports(doc_type="lab_report")[0]["medical_document_id"], docs[0]["medical_document_id"])

    def test_a_doctor_can_order_the_test_in_the_consultation_and_it_reaches_the_lab_the_same_way(self):
        self.lab_tech_adds_the_test_to_the_catalogue()
        self.front_desk_books_and_bills_the_visit()
        enc = OPDEncounter.objects.using(self.hospital_alias).create(appointment_id=self.appointment_id)
        test = LabTest.objects.using(self.hospital_alias).get(service=self.service)
        resp = self.as_(self.doctor, "doctor", LabRequestListCreateView, "post", "/api/v1/lab/requests/",
                        {"encounter_id": enc.pk, "tests": [test.pk], "urgency": "urgent", "clinical_notes": "Pallor"})
        self.assertEqual(resp.status_code, 201, resp.data)
        rows = self.lab_requests()
        self.assertEqual(len(rows), 1)
        self.assertEqual((rows[0]["urgency"], rows[0]["clinical_notes"], rows[0]["payment_status"]), ("urgent", "Pallor", "pending"))
        self.assertEqual(self.attach_report(rows[0]["id"]).status_code, 409)
        self.patient_pays_at_the_desk()
        self.assertEqual(self.attach_report(rows[0]["id"], deliver=True).status_code, 201)
        self.assertEqual(self.patients_my_reports(doc_type="lab_report")[0]["doc_type"], "lab_report")

    def test_taking_the_test_off_the_bill_cancels_the_request(self):
        self.lab_tech_adds_the_test_to_the_catalogue()
        self.front_desk_books_and_bills_the_visit()
        self.front_desk_adds_the_lab_test_as_a_service()
        row = self.lab_requests()[0]
        item = self.invoice.i_items.using(self.hospital_alias).get()
        from apps.billing.views import InvoiceItemDetailView
        resp = self.as_(self.front, "front_desk", InvoiceItemDetailView, "delete", f"/api/v1/billing/invoices/{self.invoice.pk}/items/{item.pk}/", {"reason": "Not needed"},
                        view_kwargs={"pk": self.invoice.pk, "item_id": item.pk})
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(LabRequest.objects.using(self.hospital_alias).get(pk=row["id"]).status, "cancelled")

    def test_a_test_set_up_after_the_patient_was_billed_still_reaches_the_lab(self):
        self.front_desk_books_and_bills_the_visit()
        self.front_desk_adds_the_lab_test_as_a_service()           # the service is not a lab test yet: nothing for the lab
        self.assertEqual(self.lab_requests(), [])
        self.lab_tech_adds_the_test_to_the_catalogue()              # now it is: the billed line becomes a request
        rows = self.lab_requests()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["test_name"], "Complete Blood Count")
