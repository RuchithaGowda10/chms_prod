"""apps/billing/services.py — the arithmetic of billing: an invoice's lines (InvoiceItem), the money paid against it (Payment), packages, and
what happens to a visit's bills when the visit is cancelled."""

from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.db.models import Q, Sum
from django.utils import timezone

from apps.billing.models import BillingService, Invoice, InvoiceItem, PatientPackage, Payment

CENT = Decimal("0.01")
ZERO = Decimal("0")
CONSULTATION_LINES = ("OPD Consultation", "Follow-up Consultation")     # the lines a doctor's fee goes on; they are re-priced when the visit's doctor changes


class BillingError(ValueError):
    """A billing rule was broken; the message is for the person at the desk."""


def money(value):
    return Decimal(str(value or 0))


# ── lines and totals ──────────────────────────────────────────────────────────

def line_tax(line):
    """The tax added on top of one invoice line (its `total` is the amount before tax)."""
    return (line.total * line.tax_rate / Decimal("100")).quantize(CENT, ROUND_HALF_UP)


def package_left(package, db):
    """Uses still left on a package."""
    used = InvoiceItem.objects.using(db).filter(package=package).exclude(invoice__status=Invoice.STATUS_CANCELLED).aggregate(t=Sum("quantity"))["t"] or 0
    return package.total_uses - used


def usable_package(patient_id, service_id, quantity, db, on=None):
    """The patient's oldest active package that covers `service_id`, is not out of date and has `quantity` uses left; else None."""
    on = on or timezone.localdate()
    for package in PatientPackage.objects.using(db).filter(patient_id=patient_id, service_id=service_id, is_active=True).order_by("created_at"):
        if package.valid_until and package.valid_until < on:
            continue
        if package_left(package, db) >= quantity:
            return package
    return None


def new_line(invoice, data, service=None, added_by_id=None, db=None):
    """An unsaved invoice line from a request: a price-list service decides the name, price and tax rate it was not given. A service the patient has a
    package for costs nothing and uses up one of the package."""
    quantity = int(data.get("quantity", 1))
    package = None
    if service is not None:
        price = money(data["unit_price"]) if data.get("unit_price") is not None else service.unit_price
        description = data.get("description") or service.name
        tax_rate = service.tax_rate
        db = db or invoice._state.db
        package = usable_package(invoice.patient_id, service.pk, quantity, db) if db else None
        if package is not None:
            price, description = ZERO, f"{description} (package)"
    else:
        price = money(data.get("unit_price"))
        description = data.get("description", "")
        tax_rate = money(data.get("tax_rate"))
    return InvoiceItem(invoice=invoice, service=service, description=description[:200], quantity=quantity, unit_price=price, tax_rate=tax_rate,
                       total=price * quantity, added_by_id=added_by_id, package=package)


def sell_package_if_any(line, db):
    """A line for a package service gives the patient that package: some uses of another service."""
    service = line.service
    if service is None or not service.package_uses or service.package_service_id is None:
        return None
    valid_until = timezone.localdate() + timedelta(days=service.package_valid_days) if service.package_valid_days else None
    return PatientPackage.objects.using(db).create(
        patient_id=line.invoice.patient_id, package=service, service_id=service.package_service_id, invoice=line.invoice,
        total_uses=service.package_uses * line.quantity, valid_until=valid_until)


def add_line(invoice, db, data, service=None, added_by_id=None):
    """Save a line on the invoice and bring its totals up to date."""
    line = new_line(invoice, data, service, added_by_id, db)
    line.save(using=db)
    sell_package_if_any(line, db)
    recompute_invoice_totals(invoice, db)
    from apps.lab.orders import on_line_added        # a lab test on the bill is a request for the lab
    on_line_added(line, db)
    return line


def recompute_invoice_totals(invoice, db):
    """Subtotal/tax/total are derived from the lines — never set directly."""
    lines = list(InvoiceItem.objects.using(db).filter(invoice=invoice))
    invoice.subtotal = sum((line.total for line in lines), ZERO)
    invoice.tax_amount = sum((line_tax(line) for line in lines), ZERO)
    invoice.total_amount = invoice.subtotal + invoice.tax_amount
    invoice.save(using=db, update_fields=["subtotal", "tax_amount", "total_amount", "updated_at"])
    recompute_paid(invoice, db)


# ── money paid ──────────────────────────────────

def recompute_paid(invoice, db):
    """What has been paid on the invoice and the status that follows from it."""
    paid = Payment.objects.using(db).filter(invoice=invoice).aggregate(t=Sum("amount"))["t"] or ZERO
    invoice.paid_amount = paid
    if invoice.status != Invoice.STATUS_CANCELLED:
        if invoice.total_amount > 0 and paid >= invoice.total_amount:
            invoice.status = Invoice.STATUS_PAID
        elif paid > 0:
            invoice.status = Invoice.STATUS_PARTIALLY_PAID
        elif invoice.status in (Invoice.STATUS_PAID, Invoice.STATUS_PARTIALLY_PAID):
            invoice.status = Invoice.STATUS_ISSUED
    if invoice.status != Invoice.STATUS_DRAFT and not invoice.issued_at:      # money on a saved bill makes it the final invoice
        invoice.issued_at = timezone.now()
    invoice.save(using=db, update_fields=["paid_amount", "status", "issued_at", "updated_at"])


def patient_due(invoice, db):
    """What the patient still owes on the invoice: the total less the payer's share, less what the patient has paid."""
    by_patient = Payment.objects.using(db).filter(invoice=invoice, is_third_party=False).aggregate(t=Sum("amount"))["t"] or ZERO
    return max(invoice.total_amount - invoice.payer_amount - by_patient, ZERO)


def add_payment(invoice, db, amount, payment_mode, transaction_ref="", recorded_by_id=None, is_third_party=False, refund=False):
    """Record a payment against the invoice and move its paid amount and status. The caller holds the invoice row locked. A refund is a
    payment of a negative amount (refund_payment); anything else must be above zero."""
    if refund != (money(amount) < 0) or money(amount) == 0:
        raise BillingError("Enter an amount above zero.")
    payment = Payment.objects.using(db).create(
        invoice=invoice, patient_id=invoice.patient_id, amount=amount, payment_mode=payment_mode,
        transaction_ref=transaction_ref or "", recorded_by_id=recorded_by_id, is_third_party=is_third_party)
    recompute_paid(invoice, db)
    return payment


# ── cancelling a bill, and a visit that does not happen ───────────────────────

def cancel_invoice(invoice, db, reason):
    """Cancel a bill. A bill with a payment on it cannot be cancelled; a package sold on it is switched off."""
    if invoice.status == Invoice.STATUS_CANCELLED:
        return invoice
    if not (reason or "").strip():
        raise BillingError("Give a reason for cancelling the bill.")
    if invoice.paid_amount > 0:
        raise BillingError("This bill has a payment on it, so it cannot be cancelled.")
    invoice.status = Invoice.STATUS_CANCELLED
    invoice.cancel_reason = reason.strip()[:200]
    invoice.save(using=db, update_fields=["status", "cancel_reason", "updated_at"])
    from apps.lab.orders import on_invoice_cancelled
    on_invoice_cancelled(invoice, db)
    PatientPackage.objects.using(db).filter(invoice=invoice).update(is_active=False)
    return invoice


def on_visit_closed(appointment, db):
    """A visit was cancelled or the patient did not come: its bills with nothing paid on them are cancelled. A bill with a payment on it is left as it is, with its
    money, so the visit can be rescheduled and the same payment counts for it. Returns those bills."""
    kept = []
    for invoice in Invoice.objects.using(db).filter(appointment_id=appointment.pk).exclude(status=Invoice.STATUS_CANCELLED):
        if invoice.paid_amount > 0:
            kept.append({"invoice_id": invoice.pk, "invoice_number": invoice.invoice_number, "paid": str(invoice.paid_amount)})
        else:
            cancel_invoice(invoice, db, "The visit was cancelled.")
    return kept


# ── a visit's consultation charge ─────────────────────────────────────────────

def consultation_charge(appointment, db, hospital_id=None):
    """The consultation line for a visit: the doctor's fee as it was when the visit was booked, the follow-up fee for a follow-up, and nothing for a follow-up inside the
    doctor's free follow-up days. {description, unit_price, tax_rate, free, note}."""
    from apps.opd.models import Appointment

    followup = appointment.appointment_type == Appointment.TYPE_FOLLOWUP
    description = "Follow-up Consultation" if followup else "OPD Consultation"
    fee = appointment.consultation_fee
    doctor = appointment.doctor
    if fee is None:
        fee = (doctor.followup_fee if followup and doctor.followup_fee is not None else doctor.consultation_fee) or ZERO
    free, note = False, ""
    if followup and doctor.followup_free_days:
        last = (Appointment.objects.using(db).filter(patient_id=appointment.patient_id, doctor_id=appointment.doctor_id, status=Appointment.STATUS_DONE,
                                                     scheduled_date__lt=appointment.scheduled_date).exclude(pk=appointment.pk).order_by("-scheduled_date").first())
        if last is not None and (appointment.scheduled_date - last.scheduled_date).days <= doctor.followup_free_days:
            free, fee, note = True, ZERO, f"Free follow-up: within {doctor.followup_free_days} days of the visit on {last.scheduled_date:%d %b %Y}."
    return {"description": description, "unit_price": fee, "tax_rate": hospital_default_tax_rate(hospital_id), "free": free, "note": note}


def reprice_consultation(appointment, db, hospital_id=None):
    """The visit's doctor changed: the booked fee becomes the new doctor's, and the consultation line on each bill that has no money on it follows. Returns the bills
    that have money paid (the desk settles the difference by hand)."""
    appointment.consultation_fee = None
    doctor = appointment.doctor
    appointment.consultation_fee = (doctor.followup_fee if appointment.appointment_type == "followup" and doctor.followup_fee is not None else doctor.consultation_fee)
    appointment.save(using=db, update_fields=["consultation_fee"])
    charge = consultation_charge(appointment, db, hospital_id)
    paid_bills = []
    for invoice in Invoice.objects.using(db).filter(appointment_id=appointment.pk).exclude(status=Invoice.STATUS_CANCELLED):
        lines = InvoiceItem.objects.using(db).filter(invoice=invoice, description__in=CONSULTATION_LINES)
        if not lines.exists():
            continue
        if invoice.paid_amount > 0:
            paid_bills.append({"invoice_id": invoice.pk, "invoice_number": invoice.invoice_number, "new_fee": str(charge["unit_price"])})
            continue
        for line in lines:
            line.description, line.unit_price, line.total = charge["description"], charge["unit_price"], charge["unit_price"] * line.quantity
            line.save(using=db)
        recompute_invoice_totals(invoice, db)
    return paid_bills


def add_visit_charges(appointment, db, items, added_by_id, created_by_id):
    """Charges a doctor adds during a consultation (services from the price list): they go on the visit's open bill, or on a new bill when the visit's bills already
    have money on them. Returns the bill."""
    from apps.hospital_setup.models import NextNumber

    target = (Invoice.objects.using(db).filter(appointment_id=appointment.pk, status__in=[Invoice.STATUS_DRAFT, Invoice.STATUS_ISSUED], paid_amount=0)
              .order_by("-pk").first())
    if target is None:
        branch = appointment.branch_department.branch
        number, _ = NextNumber.next(branch.pk, "invoice", db)
        target = Invoice.objects.using(db).create(patient_id=appointment.patient_id, appointment_id=appointment.pk, branch=branch, invoice_number=number,
                                                  notes="Charges added by the doctor", created_by_id=created_by_id)
    for item in items:
        service = BillingService.objects.using(db).filter(pk=item.get("service"), is_active=True).first()
        if service is None:
            raise BillingError("One of the services is not in the price list.")
        add_line(target, db, {"quantity": int(item.get("quantity") or 1)}, service, added_by_id)
    return target


# ── what the API and the PDF show ─────────────────────────────────────────────

def registration_fee_service(db):
    """The price-list service that is added to a new patient's first bill, or None when the hospital does not charge a registration fee."""
    return BillingService.objects.using(db).filter(is_registration_fee=True, is_active=True).first()


def registration_fee_charged(patient_id, db, fee=None):
    """True when this patient already has the registration fee on a bill that was not cancelled."""
    from django.db.models import Q
    fee = fee or registration_fee_service(db)
    if fee is None:
        return False
    return InvoiceItem.objects.using(db).filter(invoice__patient_id=patient_id).filter(
        Q(service=fee) | Q(description=fee.name) | Q(description="Registration Fee")).exclude(invoice__status=Invoice.STATUS_CANCELLED).exists()


def lines_of(invoice):
    """The invoice's lines as the dicts the API and the PDF show: item_id is the price-list service the line came from."""
    return [{"line_id": line.pk, "item_id": line.service_id, "description": line.description, "quantity": line.quantity, "unit_price": str(line.unit_price),
             "tax_rate": str(line.tax_rate), "total": str(line.total), "added_by": line.added_by.get_full_name() if line.added_by_id else "", "package": bool(line.package_id)}
            for line in invoice.i_items.using(invoice._state.db).select_related("added_by").order_by("pk")]


def payments_of(invoice):
    """The invoice's payments as the dicts the API and the PDF show, oldest first."""
    return [{"payment_id": p.pk, "amount": str(p.amount), "payment_mode": p.payment_mode, "transaction_ref": p.transaction_ref,
             "recorded_by_id": p.recorded_by_id, "paid_at": p.paid_at.isoformat(), "is_third_party": p.is_third_party}
            for p in invoice.i_payments.using(invoice._state.db).order_by("paid_at", "pk")]


def hospital_default_tax_rate(hospital_id):
    """The hospital's configured default tax rate (percent); 0 when unknown."""
    from apps.hospital_master.models import HospitalParameters

    if not hospital_id:
        return Decimal("0")
    params = HospitalParameters.objects.using("default").filter(hospital_id=hospital_id).first()
    return params.default_tax_rate if params else Decimal("0")
