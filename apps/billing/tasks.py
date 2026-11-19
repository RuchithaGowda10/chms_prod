"""apps/billing/tasks.py — emailing an invoice is a real SMTP round trip (the hospital's own mailbox), so it
runs off the request/response cycle, same reasoning as apps.opd.tasks.email_visit_documents_task.

A Celery worker is a separate process with no access to the request's live objects, so this task re-fetches
the invoice itself, regenerates its PDF fresh (cheap, and guarantees the emailed copy reflects whatever is
true *right now*, not whatever was true when the request that queued this task was made), and hands off to
the same off/on_demand/automatic decision in apps.billing.invoice_email.maybe_email_invoice."""

import logging

from celery import shared_task

logger = logging.getLogger(__name__)


@shared_task(
    bind=True, autoretry_for=(Exception,), retry_backoff=True, retry_backoff_max=300,
    retry_jitter=True, max_retries=3, acks_late=True, reject_on_worker_lost=True, ignore_result=True,
)
def email_invoice_task(self, invoice_id, db, hospital_id, requested=False):
    from apps.billing.invoice_email import maybe_email_invoice
    from apps.billing.models import Invoice
    from apps.billing.views import InvoicePDFView

    inv = Invoice.objects.using(db).filter(pk=invoice_id).first()
    if inv is None or inv.status == Invoice.STATUS_DRAFT:
        return
    key = InvoicePDFView.build_and_keep(db, hospital_id, inv)
    maybe_email_invoice(inv, db, hospital_id, key, requested=requested)
