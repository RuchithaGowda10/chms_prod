"""Hospital database: the service categories, the price list, invoices with their lines and payments.

One-line docstring and __str__ on every model; created_at / updated_at on records that change; UniqueConstraint, never unique_together; every foreign key has on_delete and related_name. Reverse names start with the first letters of the model they point at, as in the shared models: b_ Branch, u_ StaffUser, p_ HospitalPatient, a_ Appointment, sc_ ServiceCategory, cs_ CashierShift, pp_ PatientPackage, bs_ BillingService, i_ Invoice. Plural for a foreign key, singular for a one-to-one.

Deliberate exceptions: Invoice.status and Payment.payment_mode are plain text, because each hospital edits those lists (the status values are the constants below; payment modes come from the hospital's option list, which lives in hospital_setup); PROTECT on invoice links so billed records are never deleted; no created_at or updated_at on InvoiceItem (its invoice carries them) or Payment (paid_at is its time).
"""

from django.conf import settings
from django.db import models
from django.utils import timezone
from apps.hospital_setup.models import StaffUser
from apps.hospital_setup.models import Branch
from apps.hospital_patients.models import HospitalPatient
from apps.opd.models import Appointment

class ServiceCategory(models.Model):
    """A group the hospital sorts its services into."""
    name           = models.CharField(max_length=50, unique=True)
    description    = models.CharField(max_length=200, blank=True)
    is_active     = models.BooleanField(default=True)
    sort_order     = models.PositiveSmallIntegerField(default=0)
    created_at     = models.DateTimeField(auto_now_add=True)
    updated_at     = models.DateTimeField(auto_now=True)

    class Meta:
        db_table  = "service_category"
        ordering  = ["sort_order", "name"]

    def __str__(self):
        return self.name


class BillingService(models.Model):
    """Hospital-configured price list for services, procedures, etc."""
    name       = models.CharField(max_length=200)
    code       = models.CharField(max_length=50, blank=True)
    category   = models.ForeignKey(ServiceCategory, on_delete=models.PROTECT, null=True, blank=True, related_name="sc_services")
    unit_price = models.DecimalField(max_digits=10, decimal_places=2)
    tax_rate   = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    package_service    = models.ForeignKey("self", on_delete=models.SET_NULL, null=True, blank=True, related_name="bs_packages")    # a package: the service its uses are for
    package_uses       = models.PositiveSmallIntegerField(default=0)    # a package: how many uses it sells (0: not a package)
    package_valid_days = models.PositiveSmallIntegerField(default=0)    # a package: days it can be used for (0: no limit)
    is_registration_fee = models.BooleanField(default=False)    # the one service added automatically to a new patient's first bill
    is_active  = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table  = "billing_service"
        ordering  = ["name"]
        constraints = [
            models.UniqueConstraint(fields=["name"], name="uniq_billing_service_name"),
            models.UniqueConstraint(fields=["code"], condition=~models.Q(code=""), name="uniq_billing_service_code"),
            models.UniqueConstraint(fields=["is_registration_fee"], condition=models.Q(is_registration_fee=True), name="uniq_registration_fee_service"),
        ]

    def __str__(self):
        return f"{self.name} ({settings.CURRENCY_SYMBOL}{self.unit_price})"


class Invoice(models.Model):
    """A bill for one patient at one branch, with its lines, payments and totals."""
    STATUS_DRAFT          = "draft"
    STATUS_ISSUED         = "issued"
    STATUS_PAID           = "paid"
    STATUS_PARTIALLY_PAID = "partially_paid"
    STATUS_CANCELLED      = "cancelled"
    STATUSES = (STATUS_DRAFT, STATUS_ISSUED, STATUS_PAID, STATUS_PARTIALLY_PAID, STATUS_CANCELLED)

    patient         = models.ForeignKey(HospitalPatient, on_delete=models.PROTECT,
                                        related_name="p_invoices")
    appointment     = models.ForeignKey(Appointment, on_delete=models.PROTECT, null=True, blank=True, related_name="a_invoices")    # the visit this bill is for (none for a bill made without one)
    branch          = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="b_invoices")
    invoice_number  = models.CharField(max_length=30, unique=True)
    status          = models.CharField(max_length=20, default=STATUS_DRAFT, db_index=True)
    subtotal        = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    tax_amount      = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    discount_amount = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    discount_reason = models.CharField(max_length=200, blank=True)    # why the discount was given (required with a discount)
    total_amount    = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    paid_amount     = models.DecimalField(max_digits=12, decimal_places=2, default=0)    # collected less refunded
    payer_name      = models.CharField(max_length=100, blank=True)    # a third party (insurer, company) that covers part of this bill
    payer_amount    = models.DecimalField(max_digits=12, decimal_places=2, default=0)    # the part the payer covers; the patient owes the rest
    replaces        = models.ForeignKey("self", on_delete=models.PROTECT, null=True, blank=True, related_name="i_replaced_by")    # the cancelled bill this one corrects
    cancel_reason   = models.CharField(max_length=200, blank=True)
    notes           = models.TextField(blank=True)
    created_by      = models.ForeignKey(StaffUser, on_delete=models.SET_NULL,
                                        null=True, blank=True, related_name="u_invoices_created")
    issued_at       = models.DateTimeField(null=True, blank=True)
    created_at      = models.DateTimeField(auto_now_add=True)
    updated_at      = models.DateTimeField(auto_now=True)

    class Meta:
        db_table  = "invoice"
        constraints = [
            models.CheckConstraint(
                check=models.Q(subtotal__gte=0, tax_amount__gte=0, discount_amount__gte=0, total_amount__gte=0, paid_amount__gte=0, payer_amount__gte=0),
                name="invoice_amounts_not_negative"),
        ]

    def __str__(self):
        return f"{self.invoice_number} — {self.patient.uhid} ({settings.CURRENCY_SYMBOL}{self.total_amount})"


class InvoiceItem(models.Model):
    """One line on an invoice, with its price and tax at billing time."""
    invoice     = models.ForeignKey(Invoice, on_delete=models.CASCADE,
                                    related_name="i_items")
    service     = models.ForeignKey(BillingService, on_delete=models.PROTECT,
                                    null=True, blank=True, related_name="bs_invoice_items")
    description = models.CharField(max_length=200)  # denormalized
    quantity    = models.PositiveSmallIntegerField(default=1)
    unit_price  = models.DecimalField(max_digits=10, decimal_places=2)
    tax_rate    = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    total       = models.DecimalField(max_digits=12, decimal_places=2)
    added_by    = models.ForeignKey(StaffUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="u_lines_added")    # who put it on the bill when it was not front desk (the doctor)
    package     = models.ForeignKey("PatientPackage", on_delete=models.PROTECT, null=True, blank=True, related_name="pp_lines")    # a line covered by a package: the use it consumes

    class Meta:
        db_table  = "invoice_item"
        constraints = [
            models.CheckConstraint(check=models.Q(quantity__gt=0, unit_price__gte=0, total__gte=0), name="invoice_item_values_valid"),
        ]

    def __str__(self):
        return f"{self.description} x{self.quantity}"


class CashierShift(models.Model):
    """One cashier's shift at the counter: what they started with, what they took, and what they counted at the end."""
    STATUS_OPEN, STATUS_CLOSED = "OP", "CL"
    STATUS_CHOICES = [(STATUS_OPEN, "Open"), (STATUS_CLOSED, "Closed")]

    cashier       = models.ForeignKey(StaffUser, on_delete=models.PROTECT, related_name="u_shifts")
    branch        = models.ForeignKey(Branch, on_delete=models.PROTECT, null=True, blank=True, related_name="b_shifts")
    status        = models.CharField(max_length=2, choices=STATUS_CHOICES, default=STATUS_OPEN)
    opened_at     = models.DateTimeField(default=timezone.now)
    closed_at     = models.DateTimeField(null=True, blank=True)
    opening_cash  = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    expected_cash = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)    # set when the shift closes: opening cash plus cash taken, less cash refunded
    counted_cash  = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)    # what the cashier counted when closing
    note          = models.CharField(max_length=200, blank=True)

    class Meta:
        db_table  = "cashier_shift"
        ordering  = ["-opened_at"]
        constraints = [
            models.UniqueConstraint(fields=["cashier"], condition=models.Q(status="OP"), name="uniq_open_shift_per_cashier"),
            models.CheckConstraint(check=models.Q(opening_cash__gte=0), name="shift_opening_cash_not_negative"),
        ]

    def __str__(self):
        return f"Shift of {self.cashier_id} from {self.opened_at:%Y-%m-%d %H:%M} ({self.status})"


class PatientPackage(models.Model):
    """A package a patient bought: some uses of one service, valid for a time. Each use is a bill line that points here."""
    patient     = models.ForeignKey(HospitalPatient, on_delete=models.PROTECT, related_name="p_packages")
    package     = models.ForeignKey(BillingService, on_delete=models.PROTECT, related_name="bs_sold_packages")    # the package that was sold
    service     = models.ForeignKey(BillingService, on_delete=models.PROTECT, related_name="bs_covered_packages")    # the service its uses are for
    invoice     = models.ForeignKey(Invoice, on_delete=models.PROTECT, null=True, blank=True, related_name="i_packages")    # the bill it was sold on
    total_uses  = models.PositiveSmallIntegerField()
    valid_until = models.DateField(null=True, blank=True)
    is_active   = models.BooleanField(default=True)
    created_at  = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "patient_package"
        ordering = ["created_at"]

    def __str__(self):
        return f"{self.package_id} for {self.patient_id}"


class Payment(models.Model):
    """Money moved against a patient's bills: a payment taken (PA) or a refund given (RF). A payment with no invoice is an advance the patient has not used yet."""
    KIND_PAYMENT, KIND_REFUND = "PA", "RF"
    KIND_CHOICES = [(KIND_PAYMENT, "Payment"), (KIND_REFUND, "Refund")]

    invoice         = models.ForeignKey(Invoice, on_delete=models.PROTECT, null=True, blank=True,
                                        related_name="i_payments")
    patient         = models.ForeignKey(HospitalPatient, on_delete=models.PROTECT, related_name="p_payments")
    appointment     = models.ForeignKey("opd.Appointment", on_delete=models.PROTECT, null=True, blank=True, related_name="a_payments")    # the visit an advance was taken for
    kind            = models.CharField(max_length=2, choices=KIND_CHOICES, default=KIND_PAYMENT)
    refund_of       = models.ForeignKey("self", on_delete=models.PROTECT, null=True, blank=True, related_name="pa_refunds")    # a refund: the payment it gives back
    reason          = models.CharField(max_length=200, blank=True)    # a refund: why
    is_third_party  = models.BooleanField(default=False)    # taken from the payer (insurer, company) instead of the patient
    shift           = models.ForeignKey(CashierShift, on_delete=models.PROTECT, null=True, blank=True, related_name="cs_payments")    # the cashier's shift it was taken in
    amount          = models.DecimalField(max_digits=12, decimal_places=2)
    payment_mode    = models.CharField(max_length=50)
    transaction_ref = models.CharField(max_length=100, blank=True)
    recorded_by     = models.ForeignKey(StaffUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="u_payments_recorded")
    paid_at         = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table  = "payment"
        constraints = [
            models.CheckConstraint(check=models.Q(amount__gt=0), name="payment_amount_positive"),
            models.CheckConstraint(check=models.Q(kind__in=["PA", "RF"]), name="payment_kind_valid"),
            models.UniqueConstraint(fields=["invoice", "transaction_ref"], condition=~models.Q(transaction_ref=""),
                                    name="uniq_payment_reference_per_invoice"),
        ]

    def __str__(self):
        what = "refund" if self.kind == self.KIND_REFUND else "payment"
        return f"{settings.CURRENCY_SYMBOL}{self.amount} {what} via {self.payment_mode}" + (f" for {self.invoice.invoice_number}" if self.invoice_id else " (advance)")
