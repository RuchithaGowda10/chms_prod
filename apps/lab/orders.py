"""apps/lab/orders.py — a lab test reaches the lab the moment it is put on a bill.

Billing calls these three functions when a line is added, removed or its bill is cancelled, so it makes no difference who put the test on the bill: the doctor ordering
it in a consultation, or the front desk adding it as a service. A billing change never fails because of the lab: a problem here is logged and the bill goes on."""
import logging
from datetime import timedelta

from django.db import DatabaseError, transaction
from django.utils import timezone

logger = logging.getLogger(__name__)


def on_line_added(line, db):
    """A bill line for a service that is a lab test becomes a lab request (once). Returns the request, or None."""
    try:
        with transaction.atomic(using=db):
            return _make_request(line, db)
    except DatabaseError:
        logger.exception("lab: could not make a request for bill line %s", getattr(line, "pk", None))
        return None


def _make_request(line, db):
    from apps.hospital_setup.models import NextNumber
    from apps.lab.models import LabRequest, LabTest
    from apps.opd.models import OPDEncounter

    if line.service_id is None:
        return None
    test = LabTest.objects.using(db).filter(service_id=line.service_id, is_active=True).first()
    if test is None or LabRequest.objects.using(db).filter(invoice_item=line).exists():
        return None
    invoice = line.invoice
    appointment = invoice.appointment if invoice.appointment_id else None
    encounter = OPDEncounter.objects.using(db).filter(appointment_id=invoice.appointment_id).first() if invoice.appointment_id else None
    number = NextNumber.next(invoice.branch_id, "lab_request", db)[0]
    return LabRequest.objects.using(db).create(
        patient_id=invoice.patient_id, encounter=encounter, appointment=appointment, test=test, requested_by_id=line.added_by_id, branch_id=invoice.branch_id,
        request_number=number, invoice=invoice, invoice_item=line, admission_id=invoice.admission_id)


def backfill_for_test(test, db, days=14):
    """A service becomes a lab test after it was already billed: the lines of the last `days` days for it (on bills that are not cancelled) become lab requests too,
    so the lab does not miss a patient who was billed before the test was set up. Returns how many requests were made."""
    from apps.billing.models import InvoiceItem
    since = timezone.now() - timedelta(days=days)
    lines = (InvoiceItem.objects.using(db).filter(service_id=test.service_id, invoice__created_at__gte=since).exclude(invoice__status="cancelled")
             .select_related("invoice", "invoice__appointment"))
    return sum(1 for line in lines if on_line_added(line, db) is not None)


def on_line_removed(line, db):
    """A line taken off the bill cancels its lab request, unless the report was already delivered."""
    try:
        with transaction.atomic(using=db):
            from apps.lab.models import LabRequest
            LabRequest.objects.using(db).filter(invoice_item=line).exclude(status=LabRequest.STATUS_COMPLETED).update(status=LabRequest.STATUS_CANCELLED)
    except DatabaseError:
        logger.exception("lab: could not cancel the request for bill line %s", getattr(line, "pk", None))


def on_invoice_cancelled(invoice, db):
    """A cancelled bill cancels the lab requests on it that are not completed."""
    try:
        with transaction.atomic(using=db):
            from apps.lab.models import LabRequest
            LabRequest.objects.using(db).filter(invoice=invoice).exclude(status=LabRequest.STATUS_COMPLETED).update(status=LabRequest.STATUS_CANCELLED)
    except DatabaseError:
        logger.exception("lab: could not cancel the requests of bill %s", getattr(invoice, "pk", None))
