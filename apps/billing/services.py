"""apps/billing/services.py — the arithmetic of billing: an invoice's lines (InvoiceItem), the money moved against it (Payment: payments, refunds, advances),
packages, cashier shifts, and what happens to a visit's bills when the visit is cancelled."""

from datetime import timedelta
from decimal import ROUND_HALF_UP, Decimal

from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone

from apps.billing.models import BillingService, CashierShift, Invoice, InvoiceItem, PatientPackage, Payment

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
    return line


def recompute_invoice_totals(invoice, db):
    """Subtotal/tax/total are derived from the lines — never set directly."""
    lines = list(InvoiceItem.objects.using(db).filter(invoice=invoice))
    invoice.subtotal = sum((line.total for line in lines), ZERO)
    invoice.tax_amount = sum((line_tax(line) for line in lines), ZERO)
    invoice.total_amount = invoice.subtotal + invoice.tax_amount - invoice.discount_amount
    invoice.save(using=db, update_fields=["subtotal", "tax_amount", "total_amount", "updated_at"])
    recompute_paid(invoice, db)


# ── money moved: payments, refunds, advances ──────────────────────────────────

def recompute_paid(invoice, db):
    """What has been collected on the invoice (payments less refunds) and the status that follows from it."""
    rows = Payment.objects.using(db).filter(invoice=invoice)
    paid = (rows.filter(kind=Payment.KIND_PAYMENT).aggregate(t=Sum("amount"))["t"] or ZERO) - (rows.filter(kind=Payment.KIND_REFUND).aggregate(t=Sum("amount"))["t"] or ZERO)
    invoice.paid_amount = paid
    if invoice.status != Invoice.STATUS_CANCELLED:
        if invoice.total_amount > 0 and paid >= invoice.total_amount:
            invoice.status = Invoice.STATUS_PAID
        elif paid > 0:
            invoice.status = Invoice.STATUS_PARTIALLY_PAID
        elif invoice.status in (Invoice.STATUS_PAID, Invoice.STATUS_PARTIALLY_PAID):
            invoice.status = Invoice.STATUS_ISSUED
    invoice.save(using=db, update_fields=["paid_amount", "status", "updated_at"])


def patient_due(invoice, db):
    """What the patient still owes on the invoice: the total less the payer's share, less what the patient has paid."""
    rows = Payment.objects.using(db).filter(invoice=invoice, is_third_party=False)
    by_patient = (rows.filter(kind=Payment.KIND_PAYMENT).aggregate(t=Sum("amount"))["t"] or ZERO) - (rows.filter(kind=Payment.KIND_REFUND).aggregate(t=Sum("amount"))["t"] or ZERO)
    return max(invoice.total_amount - invoice.payer_amount - by_patient, ZERO)


def open_shift(staff_id, db):
    return CashierShift.objects.using(db).filter(cashier_id=staff_id, status=CashierShift.STATUS_OPEN).first()


def add_payment(invoice, db, amount, payment_mode, transaction_ref="", recorded_by_id=None, is_third_party=False):
    """Record a payment against the invoice and move its paid amount and status. The caller holds the invoice row locked. The payment belongs to the cashier's open
    shift, if they have one."""
    shift = open_shift(recorded_by_id, db) if recorded_by_id else None
    payment = Payment.objects.using(db).create(
        invoice=invoice, patient_id=invoice.patient_id, appointment_id=invoice.appointment_id, kind=Payment.KIND_PAYMENT, amount=amount, payment_mode=payment_mode,
        transaction_ref=transaction_ref or "", recorded_by_id=recorded_by_id, shift=shift, is_third_party=is_third_party)
    recompute_paid(invoice, db)
    return payment


def advance_balance(patient_id, db):
    """What the patient has paid in advance and not used or had back."""
    rows = Payment.objects.using(db).filter(patient_id=patient_id, invoice__isnull=True)
    return (rows.filter(kind=Payment.KIND_PAYMENT).aggregate(t=Sum("amount"))["t"] or ZERO) - (rows.filter(kind=Payment.KIND_REFUND).aggregate(t=Sum("amount"))["t"] or ZERO)


def record_advance(patient_id, db, amount, payment_mode, transaction_ref="", recorded_by_id=None, appointment_id=None):
    """Money the patient pays before there is a bill: kept as an advance until it is used on a bill or given back."""
    shift = open_shift(recorded_by_id, db) if recorded_by_id else None
    return Payment.objects.using(db).create(
        invoice=None, patient_id=patient_id, appointment_id=appointment_id, kind=Payment.KIND_PAYMENT, amount=amount, payment_mode=payment_mode,
        transaction_ref=transaction_ref or "", recorded_by_id=recorded_by_id, shift=shift)


def apply_advance(invoice, db, amount=None, recorded_by_id=None):
    """Use the patient's advance on the invoice, oldest first, up to `amount` (default: all that is due). The part used moves onto the invoice; any unused part of a
    payment stays as advance. Returns the amount applied."""
    due = invoice.total_amount - invoice.paid_amount
    want = min(money(amount) if amount is not None else due, due, advance_balance(invoice.patient_id, db))
    applied = ZERO
    if want <= 0:
        return applied
    pool = Payment.objects.using(db).filter(patient_id=invoice.patient_id, invoice__isnull=True, kind=Payment.KIND_PAYMENT).order_by("paid_at", "pk")
    for row in pool:
        if applied >= want:
            break
        take = min(row.amount, want - applied)
        if take == row.amount:
            row.invoice = invoice
            row.save(using=db, update_fields=["invoice"])
        else:
            row.amount -= take
            row.save(using=db, update_fields=["amount"])
            Payment.objects.using(db).create(
                invoice=invoice, patient_id=row.patient_id, appointment_id=row.appointment_id, kind=Payment.KIND_PAYMENT, amount=take, payment_mode=row.payment_mode,
                transaction_ref="", recorded_by_id=recorded_by_id or row.recorded_by_id, shift=row.shift, paid_at=row.paid_at)
        applied += take
    recompute_paid(invoice, db)
    return applied


def refunded_of(payment, db):
    return Payment.objects.using(db).filter(refund_of=payment, kind=Payment.KIND_REFUND).aggregate(t=Sum("amount"))["t"] or ZERO


def refund_payment(payment, db, amount, payment_mode, reason, recorded_by_id=None):
    """Give back part or all of a payment. A refund is its own row pointing at the payment; it can never be more than what is left of that payment."""
    if payment.kind != Payment.KIND_PAYMENT:
        raise BillingError("Only a payment can be refunded.")
    amount = money(amount)
    left = payment.amount - refunded_of(payment, db)
    if amount <= 0:
        raise BillingError("Enter an amount to refund.")
    if amount > left:
        raise BillingError(f"That is more than is left of this payment (₹{left}).")
    if not (reason or "").strip():
        raise BillingError("Give a reason for the refund.")
    shift = open_shift(recorded_by_id, db) if recorded_by_id else None
    refund = Payment.objects.using(db).create(
        invoice=payment.invoice, patient_id=payment.patient_id, appointment_id=payment.appointment_id, kind=Payment.KIND_REFUND, refund_of=payment, amount=amount,
        payment_mode=payment_mode or payment.payment_mode, reason=reason.strip()[:200], recorded_by_id=recorded_by_id, shift=shift, is_third_party=payment.is_third_party)
    if payment.invoice_id:
        recompute_paid(payment.invoice, db)
    return refund


def refund_advance(patient_id, db, amount, payment_mode, reason, recorded_by_id=None):
    """Give the patient back part of their unused advance."""
    amount = money(amount)
    if amount <= 0:
        raise BillingError("Enter an amount to refund.")
    if amount > advance_balance(patient_id, db):
        raise BillingError(f"The patient's advance is only ₹{advance_balance(patient_id, db)}.")
    if not (reason or "").strip():
        raise BillingError("Give a reason for the refund.")
    shift = open_shift(recorded_by_id, db) if recorded_by_id else None
    return Payment.objects.using(db).create(
        invoice=None, patient_id=patient_id, kind=Payment.KIND_REFUND, amount=amount, payment_mode=payment_mode, reason=reason.strip()[:200], recorded_by_id=recorded_by_id, shift=shift)


# ── cancelling a bill, and a visit that does not happen ───────────────────────

def cancel_invoice(invoice, db, reason):
    """Cancel a bill. It must have nothing collected on it (refund first); a package sold on it is switched off."""
    if invoice.status == Invoice.STATUS_CANCELLED:
        return invoice
    if not (reason or "").strip():
        raise BillingError("Give a reason for cancelling the bill.")
    if invoice.paid_amount > 0:
        raise BillingError("This bill still has money collected on it. Refund it first.")
    invoice.status = Invoice.STATUS_CANCELLED
    invoice.cancel_reason = reason.strip()[:200]
    invoice.save(using=db, update_fields=["status", "cancel_reason", "updated_at"])
    PatientPackage.objects.using(db).filter(invoice=invoice).update(is_active=False)
    return invoice


def on_visit_closed(appointment, db):
    """A visit was cancelled or the patient did not come: its bills with no money on them are cancelled. Returns the bills that have money collected, which the
    desk has to settle (refund, move to advance, or keep)."""
    needs_decision = []
    for invoice in Invoice.objects.using(db).filter(appointment_id=appointment.pk).exclude(status=Invoice.STATUS_CANCELLED):
        if invoice.paid_amount > 0:
            needs_decision.append({"invoice_id": invoice.pk, "invoice_number": invoice.invoice_number, "paid": str(invoice.paid_amount)})
        else:
            cancel_invoice(invoice, db, "The visit was cancelled.")
    return needs_decision


def settle_visit(appointment, db, action, recorded_by_id=None, reason="The visit was cancelled."):
    """What to do with the money paid for a visit that did not happen: RF refund it, AD move it to the patient's advance, RT keep it. A bill is cancelled once its
    money has been refunded or moved."""
    if action not in ("RF", "AD", "RT"):
        raise BillingError("Choose refund, move to advance, or keep.")
    done = []
    with transaction.atomic(using=db):
        for invoice in Invoice.objects.using(db).select_for_update().filter(appointment_id=appointment.pk).exclude(status=Invoice.STATUS_CANCELLED):
            if invoice.paid_amount > 0 and action == "RT":
                done.append({"invoice": invoice.invoice_number, "kept": str(invoice.paid_amount)})
                continue
            if invoice.paid_amount > 0:
                for payment in Payment.objects.using(db).filter(invoice=invoice, kind=Payment.KIND_PAYMENT):
                    left = payment.amount - refunded_of(payment, db)
                    if left <= 0:
                        continue
                    if action == "RF":
                        refund_payment(payment, db, left, payment.payment_mode, reason, recorded_by_id)
                    else:
                        if left < payment.amount:                      # part already refunded: only what is left moves
                            payment.amount = left
                        payment.invoice = None
                        payment.save(using=db, update_fields=["invoice", "amount"])
                recompute_paid(invoice, db)
            cancel_invoice(invoice, db, reason)
            done.append({"invoice": invoice.invoice_number, "settled": action})
    return done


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
    that have money collected (the desk settles the difference by hand)."""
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


# ── cashier shifts and the day-end report ─────────────────────────────────────

def cash_in_shift(shift, db):
    """Cash taken less cash refunded in the shift (cash is the payment mode named Cash, in any case)."""
    rows = Payment.objects.using(db).filter(shift=shift, payment_mode__iexact="cash")
    return (rows.filter(kind=Payment.KIND_PAYMENT).aggregate(t=Sum("amount"))["t"] or ZERO) - (rows.filter(kind=Payment.KIND_REFUND).aggregate(t=Sum("amount"))["t"] or ZERO)


def close_shift(shift, db, counted_cash, note=""):
    """Close the shift: the cash it should hold is the opening cash plus the cash it took less the cash it gave back; the difference to what was counted is kept."""
    if shift.status == CashierShift.STATUS_CLOSED:
        raise BillingError("This shift is already closed.")
    counted = money(counted_cash)
    if counted < 0:
        raise BillingError("The counted cash cannot be negative.")
    shift.expected_cash = shift.opening_cash + cash_in_shift(shift, db)
    shift.counted_cash = counted
    shift.closed_at = timezone.now()
    shift.status = CashierShift.STATUS_CLOSED
    shift.note = (note or "")[:200]
    shift.save(using=db)
    return shift


def day_end_report(db, day, cashier_id=None):
    """What was collected on `day` (a date): per cashier and payment mode, the payments, refunds and advances; the bills still unpaid; and the day's shifts with what each
    should hold against what was counted."""
    rows = Payment.objects.using(db).filter(paid_at__date=day)
    if cashier_id:
        rows = rows.filter(recorded_by_id=cashier_id)
    table = {}
    for p in rows.select_related("recorded_by"):
        key = (p.recorded_by_id, p.payment_mode)
        cell = table.setdefault(key, {"cashier_id": p.recorded_by_id, "cashier": p.recorded_by.get_full_name() if p.recorded_by else "", "payment_mode": p.payment_mode,
                                      "collected": ZERO, "refunded": ZERO, "advances": ZERO, "count": 0})
        cell["count"] += 1
        if p.kind == Payment.KIND_REFUND:
            cell["refunded"] += p.amount
        else:
            cell["collected"] += p.amount
            if p.invoice_id is None:
                cell["advances"] += p.amount
    for cell in table.values():
        cell["net"] = cell["collected"] - cell["refunded"]
    unpaid = Invoice.objects.using(db).exclude(status__in=[Invoice.STATUS_CANCELLED, Invoice.STATUS_PAID]).filter(created_at__date=day)
    shifts = CashierShift.objects.using(db).filter(opened_at__date=day).select_related("cashier")
    if cashier_id:
        shifts = shifts.filter(cashier_id=cashier_id)
    return {
        "date": str(day), "lines": sorted(table.values(), key=lambda c: (c["cashier"], c["payment_mode"])),
        "totals": {"collected": sum((c["collected"] for c in table.values()), ZERO), "refunded": sum((c["refunded"] for c in table.values()), ZERO),
                   "advances": sum((c["advances"] for c in table.values()), ZERO), "net": sum((c["net"] for c in table.values()), ZERO)},
        "unpaid_bills": {"count": unpaid.count(), "amount": sum((i.total_amount - i.paid_amount for i in unpaid), ZERO)},
        "shifts": [{"shift_id": s.pk, "cashier": s.cashier.get_full_name(), "status": s.status, "opened_at": s.opened_at, "closed_at": s.closed_at, "opening_cash": s.opening_cash,
                    "expected_cash": s.expected_cash if s.status == CashierShift.STATUS_CLOSED else s.opening_cash + cash_in_shift(s, db), "counted_cash": s.counted_cash,
                    "difference": (s.counted_cash - s.expected_cash) if s.status == CashierShift.STATUS_CLOSED and s.counted_cash is not None else None, "note": s.note} for s in shifts],
    }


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
    """The invoice's payments and refunds as the dicts the API and the PDF show, oldest first."""
    return [{"payment_id": p.pk, "kind": p.kind, "amount": str(p.amount), "payment_mode": p.payment_mode, "transaction_ref": p.transaction_ref, "reason": p.reason,
             "recorded_by_id": p.recorded_by_id, "paid_at": p.paid_at.isoformat(), "refund_of": p.refund_of_id, "is_third_party": p.is_third_party,
             "refundable": str(p.amount - refunded_of(p, invoice._state.db)) if p.kind == Payment.KIND_PAYMENT else "0.00"}
            for p in invoice.i_payments.using(invoice._state.db).order_by("paid_at", "pk")]


def hospital_default_tax_rate(hospital_id):
    """The hospital's configured default tax rate (percent); 0 when unknown."""
    from apps.hospital_master.models import HospitalParameters

    if not hospital_id:
        return Decimal("0")
    params = HospitalParameters.objects.using("default").filter(hospital_id=hospital_id).first()
    return params.default_tax_rate if params else Decimal("0")
