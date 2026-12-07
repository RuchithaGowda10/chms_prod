"""Hospital database: the lab's tests, the orders a doctor raises in a consultation, and the reports and result lines that answer them.

A test has no price of its own: the hospital admin sets prices in Billing Setup, and each lab test points at one of those services. An order puts that
service on the visit's bill; the lab can attach a report once the bill is paid.

One-line docstring and __str__ on every model; created_at / updated_at on records that change; every foreign key has on_delete and related_name. Reverse names
start with the first letters of the model they point at, as in the other apps: p_ HospitalPatient, u_ StaffUser, e_ OPDEncounter, a_ Appointment, b_ Branch,
bs_ BillingService, i_ Invoice, lt_ LabTest, lr_ LabRequest. Deliberate exceptions: PROTECT on patient, encounter and test links so ordered tests and delivered
reports are never deleted; LabTest.sample_type is plain text checked against the hospital's sample-type list (OptionList); no created_at or updated_at on
LabReportItem (its report carries them)."""
from django.db import models

from apps.billing.models import BillingService, Invoice, InvoiceItem
from apps.hospital_patients.models import HospitalPatient
from apps.hospital_setup.models import Branch, StaffUser
from apps.opd.models import Appointment, OPDEncounter


class LabTest(models.Model):
    """A test the lab offers: what it is taken from, how long it takes, and the price-list service it is billed as."""
    name             = models.CharField(max_length=200)
    code             = models.CharField(max_length=50, blank=True)
    service          = models.OneToOneField(BillingService, on_delete=models.PROTECT, related_name="bs_lab_test")          # the price comes from here
    sample_type      = models.CharField(max_length=20, default="blood")
    turnaround_hours = models.PositiveSmallIntegerField(default=24)
    description      = models.TextField(blank=True)
    is_active        = models.BooleanField(default=True)
    created_at       = models.DateTimeField(auto_now_add=True)
    updated_at       = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "lab_test"
        ordering = ["name"]

    def __str__(self):
        return self.name


class LabRequest(models.Model):
    """A test on a patient's bill: ordered by a doctor in a consultation, or added by the front desk as a service. It is made the moment the line is put on the bill
    (see apps/lab/orders.py); the lab attaches the report once that bill is paid."""
    STATUS_ORDERED, STATUS_COLLECTED, STATUS_PROCESSING, STATUS_COMPLETED, STATUS_CANCELLED = "ordered", "collected", "processing", "completed", "cancelled"
    STATUS_CHOICES = [
        (STATUS_ORDERED, "Ordered"), (STATUS_COLLECTED, "Sample Collected"), (STATUS_PROCESSING, "Processing"),
        (STATUS_COMPLETED, "Completed"), (STATUS_CANCELLED, "Cancelled"),
    ]
    URGENCY_CHOICES = [("routine", "Routine"), ("urgent", "Urgent")]

    patient        = models.ForeignKey(HospitalPatient, on_delete=models.PROTECT, related_name="p_lab_requests")
    encounter      = models.ForeignKey(OPDEncounter, on_delete=models.PROTECT, null=True, blank=True, related_name="e_lab_requests")    # empty when the front desk added the test
    appointment    = models.ForeignKey(Appointment, on_delete=models.SET_NULL, null=True, blank=True, related_name="a_lab_requests")
    admission      = models.ForeignKey("ipd.Admission", on_delete=models.PROTECT, null=True, blank=True, related_name="ad_lab_requests")    # the stay it was ordered in (IPD)
    test           = models.ForeignKey(LabTest, on_delete=models.PROTECT, related_name="lt_requests")
    requested_by   = models.ForeignKey(StaffUser, on_delete=models.PROTECT, null=True, blank=True, related_name="u_lab_requests_made")    # the doctor, or the front desk member who added it
    branch         = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="b_lab_requests")
    status         = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_ORDERED, db_index=True)
    urgency        = models.CharField(max_length=10, choices=URGENCY_CHOICES, default="routine")
    clinical_notes = models.TextField(blank=True)
    request_number = models.CharField(max_length=30, unique=True, null=True, blank=True)      # quotable at the counter
    invoice        = models.ForeignKey(Invoice, on_delete=models.SET_NULL, null=True, blank=True, related_name="i_lab_requests")   # the bill this test is on
    invoice_item   = models.OneToOneField(InvoiceItem, on_delete=models.SET_NULL, null=True, blank=True, related_name="ii_lab_request")   # its line on that bill
    ordered_at     = models.DateTimeField(auto_now_add=True)
    collected_at   = models.DateTimeField(null=True, blank=True)
    updated_at     = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "lab_request"

    def __str__(self):
        return f"{self.patient.uhid}: {self.test.name} ({self.status})"

    @property
    def is_paid(self):
        """True once the bill this test is on is paid (a bill with nothing to pay, such as one a package covers, counts as paid)."""
        if not self.invoice_id or self.invoice.status == Invoice.STATUS_CANCELLED:
            return False
        return self.invoice.status == Invoice.STATUS_PAID or self.invoice.total_amount == 0

    @property
    def is_cleared(self):
        """True once the lab may report: the bill is paid, or the test is on an inpatient stay's running bill (settled at discharge)."""
        if self.is_paid:
            return True
        return bool(self.invoice_id and self.invoice.admission_id and self.invoice.status != Invoice.STATUS_CANCELLED)


class LabReport(models.Model):
    """The report that answers an order. report_number comes from the counter (entity "lab_report")."""
    STATUS_PENDING, STATUS_DELIVERED = "pending", "delivered"
    STATUS_CHOICES = [(STATUS_PENDING, "Pending"), (STATUS_DELIVERED, "Delivered")]

    request        = models.OneToOneField(LabRequest, on_delete=models.PROTECT, related_name="lr_report")
    patient        = models.ForeignKey(HospitalPatient, on_delete=models.PROTECT, related_name="p_lab_reports")
    report_number  = models.CharField(max_length=30, unique=True)
    status         = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_PENDING)
    result_summary = models.TextField(blank=True)
    file_url       = models.CharField(max_length=255, blank=True)        # storage key of the uploaded PDF or image
    file_name      = models.CharField(max_length=255, blank=True)
    mime_type      = models.CharField(max_length=100, blank=True)
    performed_by   = models.ForeignKey(StaffUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="u_lab_reports_performed")
    verified_by    = models.ForeignKey(StaffUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="u_lab_reports_verified")
    delivered_at   = models.DateTimeField(null=True, blank=True)
    created_at     = models.DateTimeField(auto_now_add=True)
    updated_at     = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "lab_report"

    def __str__(self):
        return f"{self.report_number} ({self.status})"


class LabReportItem(models.Model):
    """One parameter's result within a lab report."""
    report          = models.ForeignKey(LabReport, on_delete=models.CASCADE, related_name="lp_items")
    parameter_name  = models.CharField(max_length=100)
    result_value    = models.CharField(max_length=100)
    unit            = models.CharField(max_length=30, blank=True)
    reference_range = models.CharField(max_length=100, blank=True)
    is_abnormal     = models.BooleanField(default=False)

    class Meta:
        db_table = "lab_report_item"

    def __str__(self):
        return f"{self.parameter_name}: {self.result_value} {self.unit}"
