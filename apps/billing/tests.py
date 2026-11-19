"""apps/billing/tests.py — the money rules of billing: payments, an invoice's totals, cancelling, and the rule that a bill is only ever made for a visit."""

import threading
from decimal import Decimal
from unittest import mock

from django.db import IntegrityError, connections, transaction

from core.db_router import set_hospital_db
from core.tests.testing import HospitalDBTestCase, HospitalDBTransactionTestCase, make_branch, make_patient, make_staff, requires_hospital_db

from apps.billing.models import Invoice, Payment
from apps.billing.views import InvoiceListCreateView, PaymentCreateView


def make_invoice(db, branch, patient, number="INV-1", total="100", **fields):
    return Invoice.objects.using(db).create(patient=patient, branch=branch, invoice_number=number, status="issued", subtotal=Decimal(total), total_amount=Decimal(total), **fields)


@requires_hospital_db
class PaymentCreateTests(HospitalDBTestCase):
    def setUp(self):
        super().setUp()
        self.kept = mock.patch("apps.billing.views.keep_patient_copy").start()      # the PDF copy for the patient needs a real hospital row and storage
        self.addCleanup(mock.patch.stopall)
        db = self.hospital_alias
        self.branch, place = make_branch(db)
        self.staff = make_staff(db, "front_desk", email="fd@example.test", phone="9000000002", place=place)
        self.patient = make_patient(db, "AW-TEST-2", uhid="UHID-2", branch=self.branch)
        self.invoice = make_invoice(db, self.branch, self.patient)

    def pay(self, amount, **extra):
        return self.call_view(
            PaymentCreateView.as_view(), "post", "/api/v1/billing/payments/", user_id=self.staff.pk, role="front_desk",
            data={"invoice": self.invoice.pk, "amount": str(amount), "payment_mode": "cash", **extra},
        )

    def test_a_zero_or_negative_payment_is_refused_not_a_crash(self):
        for amount in ("0", "-5"):
            self.assertEqual(self.pay(amount).status_code, 400)

    def test_paying_more_than_is_owed_is_refused(self):
        self.assertEqual(self.pay("101").status_code, 400)
        self.assertEqual(self.pay("100").status_code, 201)

    def test_a_payment_is_its_own_row_with_the_staff_member_and_the_invoice_follows(self):
        resp = self.pay("40.00")
        self.assertEqual(resp.status_code, 201, resp.data)
        self.invoice.refresh_from_db(using=self.hospital_alias)
        payment = Payment.objects.using(self.hospital_alias).get(invoice=self.invoice)
        self.assertEqual((payment.recorded_by_id, payment.amount, payment.patient_id), (self.staff.pk, Decimal("40.00"), self.patient.pk))
        self.assertEqual((self.invoice.paid_amount, self.invoice.status), (Decimal("40.00"), "partially_paid"))

    def test_a_payment_puts_the_invoice_among_the_patients_bills(self):
        self.assertEqual(self.pay("10").status_code, 201)
        self.kept.assert_called_once()

    def test_full_payment_marks_the_invoice_paid(self):
        self.assertEqual(self.pay("100.00").status_code, 201)
        self.invoice.refresh_from_db(using=self.hospital_alias)
        self.assertEqual(self.invoice.status, "paid")

    def test_the_same_reference_cannot_be_used_twice_on_one_invoice(self):
        codes = [self.pay("10", payment_mode="upi", transaction_ref="UPI-1").status_code for _ in range(2)]
        self.assertEqual(codes, [201, 400])

    def test_an_invoice_cannot_hold_a_negative_amount(self):
        with self.assertRaises(IntegrityError), transaction.atomic(using=self.hospital_alias):
            Invoice.objects.using(self.hospital_alias).filter(pk=self.invoice.pk).update(paid_amount=Decimal("-1"))

    def test_a_bill_with_a_payment_on_it_cannot_be_cancelled(self):
        from apps.billing.services import BillingError, cancel_invoice
        self.assertEqual(self.pay("10").status_code, 201)
        self.invoice.refresh_from_db(using=self.hospital_alias)
        with self.assertRaises(BillingError):
            cancel_invoice(self.invoice, self.hospital_alias, "a mistake")

    def test_a_bill_with_nothing_paid_can_be_cancelled(self):
        from apps.billing.services import cancel_invoice
        cancel_invoice(self.invoice, self.hospital_alias, "made by mistake")
        self.invoice.refresh_from_db(using=self.hospital_alias)
        self.assertEqual(self.invoice.status, "cancelled")


@requires_hospital_db
class ConcurrentPaymentTests(HospitalDBTransactionTestCase):
    def test_simultaneous_payments_are_all_counted(self):
        """paid_amount was read, incremented in Python and saved, so racing payments lost updates."""
        mock.patch("apps.billing.views.keep_patient_copy").start()
        self.addCleanup(mock.patch.stopall)
        db = self.hospital_alias
        branch, place = make_branch(db)
        staff = make_staff(db, "front_desk", email="fd2@example.test", phone="9000000003", place=place)
        patient = make_patient(db, "AW-TEST-3", uhid="UHID-3", branch=branch, full_name="P")
        invoice = make_invoice(db, branch, patient, number="INV-2")
        barrier = threading.Barrier(4)
        codes = []

        def worker():
            set_hospital_db(db)
            try:
                barrier.wait(timeout=10)
                resp = self.call_view(PaymentCreateView.as_view(), "post", "/api/v1/billing/payments/", user_id=staff.pk, role="front_desk",
                                      data={"invoice": invoice.pk, "amount": "10.00", "payment_mode": "cash"})
                codes.append(resp.status_code)
            finally:
                connections.close_all()

        threads = [threading.Thread(target=worker) for _ in range(4)]
        [t.start() for t in threads]
        [t.join(timeout=30) for t in threads]

        self.assertEqual(codes, [201] * 4)
        invoice.refresh_from_db(using=db)
        self.assertEqual(invoice.paid_amount, Decimal("40.00"))
        self.assertEqual(Payment.objects.using(db).filter(invoice=invoice).count(), 4)


@requires_hospital_db
class RecomputeInvoiceTotalsTests(HospitalDBTestCase):
    """Golden numbers for the shared totals helper: a line's total is before tax; tax is worked out per line; """

    def make(self):
        db = self.hospital_alias
        branch, _place = make_branch(db)
        patient = make_patient(db, "AW-T-4", uhid="UHID-4", branch=branch, full_name="P")
        return Invoice.objects.using(db).create(patient=patient, branch=branch, invoice_number="INV-9")

    def line(self, invoice, unit_price, quantity, tax_rate):
        from apps.billing.services import add_line
        add_line(invoice, self.hospital_alias, {"description": "x", "quantity": quantity, "unit_price": unit_price, "tax_rate": tax_rate})

    def test_subtotal_tax_and_total_are_derived_from_the_lines(self):
        inv = self.make()
        self.line(inv, "100.00", 2, "18")   # 200 + 36
        self.line(inv, "50.00", 1, "0")     # 50
        inv.refresh_from_db(using=self.hospital_alias)
        self.assertEqual((inv.subtotal, inv.tax_amount, inv.total_amount), (Decimal("250.00"), Decimal("36.00"), Decimal("286.00")))

    def test_an_invoice_with_no_lines_totals_zero(self):
        from apps.billing.services import recompute_invoice_totals
        inv = self.make()
        recompute_invoice_totals(inv, self.hospital_alias)
        inv.refresh_from_db(using=self.hospital_alias)
        self.assertEqual((inv.subtotal, inv.tax_amount, inv.total_amount), (Decimal("0"),) * 3)


@requires_hospital_db
class BillNeedsAVisitTests(HospitalDBTestCase):
    def test_a_bill_for_a_patient_with_no_visit_is_refused(self):
        db = self.hospital_alias
        branch, place = make_branch(db)
        staff = make_staff(db, "front_desk", email="fd3@example.test", phone="9000000004", place=place)
        patient = make_patient(db, "AW-TEST-5", uhid="UHID-5", branch=branch)
        resp = self.call_view(InvoiceListCreateView.as_view(), "post", "/api/v1/billing/invoices/", user_id=staff.pk, role="front_desk",
                              data={"patient": patient.pk, "items": [{"description": "Consultation", "quantity": 1, "unit_price": "100"}]})
        self.assertEqual(resp.status_code, 400)
        self.assertIn("visit", str(resp.data).lower())
        self.assertEqual(Invoice.objects.using(db).count(), 0)


@requires_hospital_db
class HospitalDefaultTaxRateTests(HospitalDBTestCase):
    def test_reads_the_hospitals_configured_rate(self):
        from apps.billing.services import hospital_default_tax_rate
        from apps.hospital_master.models import Hospital, HospitalParameters
        t = Hospital.objects.using("default").create(name="H", hospital_code="h-tax", db_name="h_tax")
        HospitalParameters.objects.using("default").create(hospital=t, default_tax_rate=Decimal("5.00"))
        self.assertEqual(hospital_default_tax_rate(t.pk), Decimal("5.00"))

    def test_unknown_or_missing_hospital_is_zero(self):
        from apps.billing.services import hospital_default_tax_rate
        self.assertEqual(hospital_default_tax_rate(None), Decimal("0"))
        self.assertEqual(hospital_default_tax_rate(999999), Decimal("0"))


@requires_hospital_db
class InvoicePdfTests(HospitalDBTestCase):
    def test_the_invoice_pdf_renders_its_lines_and_payments(self):
        from apps.billing.pdf import generate_invoice_pdf
        from apps.billing.services import add_line, lines_of, payments_of
        db = self.hospital_alias
        branch, place = make_branch(db)
        staff = make_staff(db, "front_desk", email="fd4@example.test", phone="9000000005", place=place)
        patient = make_patient(db, "AWP-PDF", uhid="U-PDF", branch=branch, full_name="Pdf Patient")
        inv = Invoice.objects.using(db).create(patient=patient, branch=branch, invoice_number="INV-PDF")
        add_line(inv, db, {"description": "Consultation", "quantity": 2, "unit_price": "500.00", "tax_rate": "5.00"})
        inv.refresh_from_db(using=db)
        Payment.objects.using(db).create(invoice=inv, patient=patient, amount=Decimal("100"), payment_mode="cash", recorded_by_id=staff.pk)
        pdf = generate_invoice_pdf(invoice=inv, items=lines_of(inv), payments=payments_of(inv), patient=patient, branch=branch, hospital_name="H")
        self.assertTrue(bytes(pdf).startswith(b"%PDF"))


@requires_hospital_db
class OneBillPerVisitTests(HospitalDBTestCase):
    def test_a_visit_that_already_has_a_bill_is_refused_a_second_one(self):
        from apps.opd.models import Appointment
        db = self.hospital_alias
        branch, place = make_branch(db)
        staff = make_staff(db, "front_desk", email="fd4@example.test", phone="9000000005", place=place)
        patient = make_patient(db, "AW-TEST-6", uhid="UHID-6", branch=branch)
        appt = Appointment.objects.using(db).filter(patient=patient).first()
        if appt is None:
            self.skipTest("the test helpers make no visit")
        make_invoice(db, branch, patient, number="INV-7", appointment=appt)
        resp = self.call_view(InvoiceListCreateView.as_view(), "post", "/api/v1/billing/invoices/", user_id=staff.pk, role="front_desk",
                              data={"appointment_id": str(appt.pk), "items": [{"description": "x", "quantity": 1, "unit_price": "10"}]})
        self.assertEqual(resp.status_code, 400)
        self.assertIn("already has a bill", str(resp.data))
