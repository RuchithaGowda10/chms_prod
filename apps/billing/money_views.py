"""apps/billing/money_views.py — refunds, advances, a cancelled visit's money, the visit's consultation charge, cashier shifts and the day-end report, and packages."""
from datetime import date
from decimal import Decimal, InvalidOperation

from django.db import transaction
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from apps.billing.models import CashierShift, Invoice, PatientPackage, Payment
from apps.billing.services import (BillingError, advance_balance, apply_advance, close_shift, consultation_charge, day_end_report, money, open_shift, package_left, record_advance,
                                   refund_advance, refund_payment, refunded_of, settle_visit)
from apps.billing.views import _is_admin
from core.api.permissions import IsHospitalStaff
from core.api.response import created, error, not_found, success


def _log(request, db, action, invoice=None, patient_id=None, **metadata):
    from apps.hospital_setup.compliance_services import log_action

    log_action(request, db, action=action, resource_type="Invoice" if invoice is not None else "Payment", resource_id=invoice.pk if invoice is not None else "",
               patient_id=patient_id if patient_id is not None else getattr(invoice, "patient_id", None), metadata=metadata)


def _amount(value):
    try:
        amount = Decimal(str(value))
    except InvalidOperation:
        raise BillingError("Enter the amount as a number.")
    if not amount.is_finite() or amount <= 0 or amount != amount.quantize(Decimal("0.01")):
        raise BillingError("The amount must be more than zero, with at most 2 decimals.")
    return amount


# The hospital settings table still holds refund_approval_limit, discount_approval_percent, cancellation_policy and cashier_shift_required, but none of them is
# used in the billing flow yet: any staff member can refund, the desk chooses what happens to a cancelled visit's money each time (refund unless they pick otherwise),
# and cash can be taken without an open shift.
DEFAULT_CANCELLATION = "RF"


class RefundCreateView(APIView):
    """POST /api/v1/billing/refunds/ {payment_id, amount, payment_mode?, reason} — give back part or all of a payment."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def post(self, request):
        db = request.hospital_db
        try:
            amount = _amount(request.data.get("amount"))
            with transaction.atomic(using=db):
                payment = Payment.objects.using(db).select_for_update().filter(pk=request.data.get("payment_id"), kind=Payment.KIND_PAYMENT).first()
                if payment is None:
                    return not_found("Payment not found.")
                left = payment.amount - refunded_of(payment, db)
                if amount > left:
                    return error(f"That is more than is left of this payment (₹{left}).", errors={"amount": "Too much."})
                refund = refund_payment(payment, db, amount, request.data.get("payment_mode"), request.data.get("reason"), request.user.pk)
                _log(request, db, "payment.refund", payment.invoice, payment.patient_id, amount=str(amount), payment=payment.pk, reason=refund.reason)
        except BillingError as exc:
            return error(str(exc))
        return created(data={"payment_id": refund.pk, "amount": str(refund.amount), "invoice": refund.invoice_id, "refund_of": payment.pk}, message="Refunded.")


class AdvanceView(APIView):
    """GET /api/v1/billing/advances/?patient_id= — the patient's unused advance and the payments that make it up.
    POST {patient_id, amount, payment_mode, transaction_ref?, appointment_id?} — take an advance."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request):
        db = request.hospital_db
        patient_id = request.query_params.get("patient_id")
        if not patient_id:
            return error("patient_id is required.")
        rows = Payment.objects.using(db).filter(patient_id=patient_id, invoice__isnull=True).order_by("-paid_at")
        return success(data={"balance": str(advance_balance(patient_id, db)),
                             "payments": [{"payment_id": p.pk, "kind": p.kind, "amount": str(p.amount), "payment_mode": p.payment_mode, "paid_at": p.paid_at,
                                           "appointment_id": str(p.appointment_id) if p.appointment_id else None, "reason": p.reason} for p in rows[:50]]})

    def post(self, request):
        from apps.hospital_patients.models import HospitalPatient

        db = request.hospital_db
        try:
            amount = _amount(request.data.get("amount"))
        except BillingError as exc:
            return error(str(exc), errors={"amount": str(exc)})
        mode = (request.data.get("payment_mode") or "").strip()
        if not mode:
            return error("Choose how the patient paid.", errors={"payment_mode": "Required."})
        if not HospitalPatient.objects.using(db).filter(pk=request.data.get("patient_id")).exists():
            return not_found("Patient not found.")
        payment = record_advance(request.data["patient_id"], db, amount, mode, request.data.get("transaction_ref"), request.user.pk, request.data.get("appointment_id") or None)
        _log(request, db, "advance.taken", None, payment.patient_id, amount=str(amount), mode=mode)
        return created(data={"payment_id": payment.pk, "balance": str(advance_balance(payment.patient_id, db))}, message="Advance recorded.")


class AdvanceApplyView(APIView):
    """POST /api/v1/billing/advances/apply/ {invoice_id, amount?} — use the patient's advance on a bill."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def post(self, request):
        db = request.hospital_db
        with transaction.atomic(using=db):
            invoice = Invoice.objects.using(db).select_for_update().filter(pk=request.data.get("invoice_id")).first()
            if invoice is None:
                return not_found("Invoice not found.")
            if invoice.status == Invoice.STATUS_CANCELLED:
                return error("A cancelled invoice cannot take a payment.")
            used = apply_advance(invoice, db, request.data.get("amount"), request.user.pk)
        if used <= 0:
            return error("The patient has no advance to use, or the bill is already paid.")
        return success(data={"applied": str(used), "balance": str(advance_balance(invoice.patient_id, db)), "invoice_status": invoice.status}, message="Advance used.")


class AdvanceRefundView(APIView):
    """POST /api/v1/billing/advances/refund/ {patient_id, amount, payment_mode, reason} — give the patient back unused advance."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def post(self, request):
        db = request.hospital_db
        try:
            amount = _amount(request.data.get("amount"))
            refund = refund_advance(request.data.get("patient_id"), db, amount, request.data.get("payment_mode") or "Cash", request.data.get("reason"), request.user.pk)
        except BillingError as exc:
            return error(str(exc))
        _log(request, db, "advance.refund", None, refund.patient_id, amount=str(amount), reason=refund.reason)
        return created(data={"payment_id": refund.pk, "balance": str(advance_balance(refund.patient_id, db))}, message="Advance refunded.")


class VisitSettleView(APIView):
    """POST /api/v1/billing/visits/<appointment_id>/settle/ {action: RF|AD|RT, reason?} — the money paid for a visit that did not happen: refund it, move it to the
    patient's advance, or keep it. GET — what is paid on the visit and the hospital's usual choice."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def _visit(self, request, pk):
        from apps.opd.models import Appointment

        return Appointment.objects.using(request.hospital_db).filter(pk=pk).first()

    def get(self, request, pk):
        db = request.hospital_db
        appt = self._visit(request, pk)
        if appt is None:
            return not_found("Visit not found.")
        bills = Invoice.objects.using(db).filter(appointment_id=appt.pk).exclude(status=Invoice.STATUS_CANCELLED)
        return success(data={"policy": DEFAULT_CANCELLATION, "paid": str(sum((b.paid_amount for b in bills), Decimal("0"))),
                             "bills": [{"invoice_id": b.pk, "invoice_number": b.invoice_number, "paid": str(b.paid_amount), "total": str(b.total_amount)} for b in bills]})

    def post(self, request, pk):
        db = request.hospital_db
        appt = self._visit(request, pk)
        if appt is None:
            return not_found("Visit not found.")
        action = request.data.get("action") or DEFAULT_CANCELLATION
        paid = sum((b.paid_amount for b in Invoice.objects.using(db).filter(appointment_id=appt.pk).exclude(status=Invoice.STATUS_CANCELLED)), Decimal("0"))
        try:
            done = settle_visit(appt, db, action, request.user.pk, (request.data.get("reason") or "The visit was cancelled.")[:200])
        except BillingError as exc:
            return error(str(exc))
        _log(request, db, "visit.settle", None, appt.patient_id, appointment=str(appt.pk), choice=action, paid=str(paid))
        return success(data={"settled": done}, message="Done.")


class ConsultationChargeView(APIView):
    """GET /api/v1/billing/consultation-charge/?appointment_id= — the consultation line to put on this visit's bill: the doctor, the fee as booked, and whether the
    follow-up is free."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request):
        from apps.opd.models import Appointment

        db = request.hospital_db
        appt = Appointment.objects.using(db).select_related("doctor").filter(pk=request.query_params.get("appointment_id")).first()
        if appt is None:
            return not_found("Visit not found.")
        charge = consultation_charge(appt, db, request.hospital_id)
        return success(data={"description": charge["description"], "unit_price": str(Decimal(charge["unit_price"]).quantize(Decimal("0.01"))), "tax_rate": str(charge["tax_rate"]), "free": charge["free"],
                             "note": charge["note"], "doctor_name": appt.doctor.get_full_name()})


# ── cashier shifts and the day-end report ─────────────────────────────────────

def _shift_data(shift, db):
    from apps.billing.services import cash_in_shift

    return {"shift_id": shift.pk, "status": shift.status, "opened_at": shift.opened_at, "closed_at": shift.closed_at, "opening_cash": str(shift.opening_cash),
            "cash_taken": str(cash_in_shift(shift, db)), "expected_cash": str(shift.expected_cash if shift.expected_cash is not None else shift.opening_cash + cash_in_shift(shift, db)),
            "counted_cash": str(shift.counted_cash) if shift.counted_cash is not None else None, "note": shift.note}


class ShiftCurrentView(APIView):
    """GET /api/v1/billing/shifts/current/ — the cashier's open shift, if any."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request):
        shift = open_shift(request.user.pk, request.hospital_db)
        return success(data=_shift_data(shift, request.hospital_db) if shift else None)


class ShiftOpenView(APIView):
    """POST /api/v1/billing/shifts/open/ {opening_cash} — start the cashier's shift."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def post(self, request):
        db = request.hospital_db
        if open_shift(request.user.pk, db) is not None:
            return error("You already have an open shift.")
        try:
            opening = money(request.data.get("opening_cash") or 0)
        except InvalidOperation:
            return error("Enter the opening cash as a number.")
        if opening < 0:
            return error("The opening cash cannot be negative.", errors={"opening_cash": "Not negative."})
        shift = CashierShift.objects.using(db).create(cashier_id=request.user.pk, branch_id=getattr(request.user, "branch_id", None), opening_cash=opening)
        return created(data=_shift_data(shift, db), message="Shift opened.")


class ShiftCloseView(APIView):
    """POST /api/v1/billing/shifts/close/ {counted_cash, note?} — close the cashier's shift; the cash it should hold is worked out and the difference is kept."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def post(self, request):
        db = request.hospital_db
        shift = open_shift(request.user.pk, db)
        if shift is None:
            return error("You have no open shift.")
        try:
            close_shift(shift, db, request.data.get("counted_cash"), request.data.get("note"))
        except (BillingError, InvalidOperation) as exc:
            return error(str(exc) if isinstance(exc, BillingError) else "Enter the counted cash as a number.")
        data = _shift_data(shift, db)
        data["difference"] = str(shift.counted_cash - shift.expected_cash)
        _log(request, db, "shift.close", None, None, shift=shift.pk, expected=str(shift.expected_cash), counted=str(shift.counted_cash))
        return success(data=data, message="Shift closed.")


class DayEndReportView(APIView):
    """GET /api/v1/billing/reports/day-end/?date=&cashier_id= — collections for the day per cashier and payment mode, refunds, advances, unpaid bills and the shifts.
    A cashier sees their own; a hospital admin sees everyone's."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request):
        try:
            day = date.fromisoformat(request.query_params.get("date") or date.today().isoformat())
        except ValueError:
            return error("Use the date format YYYY-MM-DD.")
        cashier_id = request.query_params.get("cashier_id") if _is_admin(request) else request.user.pk
        report = day_end_report(request.hospital_db, day, cashier_id or None)

        def text(value):
            return str(value) if isinstance(value, Decimal) else value

        for line in report["lines"]:
            for key in ("collected", "refunded", "advances", "net"):
                line[key] = text(line[key])
        report["totals"] = {k: text(v) for k, v in report["totals"].items()}
        report["unpaid_bills"]["amount"] = text(report["unpaid_bills"]["amount"])
        for shift in report["shifts"]:
            for key in ("opening_cash", "expected_cash", "counted_cash", "difference"):
                shift[key] = text(shift[key])
        return success(data=report)


class PackageListView(APIView):
    """GET /api/v1/billing/packages/?patient_id= — the patient's packages and the uses left on each."""
    permission_classes = [IsAuthenticated, IsHospitalStaff]

    def get(self, request):
        db = request.hospital_db
        patient_id = request.query_params.get("patient_id")
        if not patient_id:
            return error("patient_id is required.")
        rows = PatientPackage.objects.using(db).filter(patient_id=patient_id).select_related("package", "service")
        return success(data=[{"package_id": p.pk, "name": p.package.name, "covers": p.service.name, "total_uses": p.total_uses, "uses_left": package_left(p, db),
                              "valid_until": p.valid_until, "is_active": p.is_active} for p in rows])
