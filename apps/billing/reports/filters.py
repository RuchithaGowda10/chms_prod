"""apps/billing/reports/filters.py — the filters of the payment ledger, read from a request's query string and checked.

A list filter (doctor, branch, ...) is given as repeated parameters (?doctor=1&doctor=2) or one comma-separated parameter (?doctor=1,2). A filter that is
not given means "all"."""
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from django.conf import settings
from django.utils import timezone

PATIENT_TYPES = ("all", "new", "returning")
PAYERS = ("all", "self", "insurer")
BILL_STATUSES = ("issued", "partially_paid", "paid", "cancelled", "draft")
VISIT_TYPES = ("opd", "followup", "emergency")
REFERENCES = ("all", "with", "without")
VISIT_STATUSES = ("scheduled", "waiting", "vitals_done", "in_progress", "done", "cancelled", "no_show")


class ReportProblem(ValueError):
    """The filters cannot be used; the message says what to change."""


@dataclass
class Filters:
    date_from: date
    date_to: date
    branch: list = field(default_factory=list)
    department: list = field(default_factory=list)
    doctor: list = field(default_factory=list)
    service: list = field(default_factory=list)       # payments on bills that contain one of these services
    category: list = field(default_factory=list)      # ... or one of these service categories
    payment_mode: list = field(default_factory=list)
    status: list = field(default_factory=list)        # the status of the bill the payment is on
    visit_type: list = field(default_factory=list)
    visit_status: list = field(default_factory=list)  # the state of the visit the payment is for (done, cancelled, no show, ...)
    patient_type: str = "all"                         # patients registered on the day they paid (new), or earlier (returning)
    payer: str = "all"                              # who paid: the patient, or an insurer or company
    amount_min: Decimal = None                      # only payments of at least this amount
    amount_max: Decimal = None                      # ... and at most this amount
    reference: str = "all"                          # payments with a transaction reference, or without one
    q: str = ""                                     # a bill number, a UHID, a patient's name, or a payment reference

    def as_dict(self):
        """The filters as plain values, for the audit log."""
        out = {"date_from": str(self.date_from), "date_to": str(self.date_to), "payer": self.payer, "patient_type": self.patient_type, "reference": self.reference}
        out.update({k: getattr(self, k) for k in ("branch", "department", "doctor", "service", "category", "payment_mode", "status", "visit_type", "visit_status", "q") if getattr(self, k)})
        for k in ("amount_min", "amount_max"):
            if getattr(self, k) is not None:
                out[k] = str(getattr(self, k))
        return out


def _list(params, name, cast=str):
    out = []
    for raw in params.getlist(name):
        for part in str(raw).split(","):
            part = part.strip()
            if not part:
                continue
            try:
                out.append(cast(part))
            except ValueError:
                raise ReportProblem(f"'{part}' is not a valid value for {name.replace('_', ' ')}.")
    return list(dict.fromkeys(out))


def _day(params, name, default):
    raw = (params.get(name) or "").strip()
    if not raw:
        return default
    try:
        return date.fromisoformat(raw)
    except ValueError:
        raise ReportProblem("Use the date format YYYY-MM-DD.")


def _one_of(params, name, allowed, default):
    value = (params.get(name) or default).strip().lower()
    if value not in allowed:
        raise ReportProblem(f"{name.replace('_', ' ').capitalize()} must be one of: {', '.join(allowed)}.")
    return value


def parse(params):
    """Filters from a request's query parameters. Raises ReportProblem with a message for the person who chose them."""
    today = timezone.localdate()
    date_to = _day(params, "date_to", today)
    date_from = _day(params, "date_from", date_to - timedelta(days=settings.BILLING_REPORT_DAYS - 1))
    if date_from > date_to:
        raise ReportProblem("The start date must not be after the end date.")
    longest = getattr(settings, "BILLING_REPORT_MAX_DAYS", 366)
    if (date_to - date_from).days + 1 > longest:
        raise ReportProblem(f"Choose a range of at most {longest} days.")
    modes = _list(params, "payment_mode")
    if any(len(m) > 50 for m in modes):
        raise ReportProblem("A payment mode is too long.")
    statuses = _list(params, "status")
    for s in statuses:
        if s not in BILL_STATUSES:
            raise ReportProblem(f"'{s}' is not a bill status.")
    visit_types = _list(params, "visit_type")
    for t in visit_types:
        if t not in VISIT_TYPES:
            raise ReportProblem(f"'{t}' is not a visit type.")
    visit_statuses = _list(params, "visit_status")
    for v in visit_statuses:
        if v not in VISIT_STATUSES:
            raise ReportProblem(f"'{v}' is not a visit status.")
    amounts = {}
    for name in ("amount_min", "amount_max"):
        raw = (params.get(name) or "").strip()
        try:
            amounts[name] = Decimal(raw) if raw else None
        except InvalidOperation:
            raise ReportProblem("Enter the amount as a number.")
        if amounts[name] is not None and (not amounts[name].is_finite() or amounts[name] < 0):
            raise ReportProblem("The amount cannot be negative.")
    if amounts["amount_min"] is not None and amounts["amount_max"] is not None and amounts["amount_min"] > amounts["amount_max"]:
        raise ReportProblem("The smallest amount must not be more than the largest.")
    text = (params.get("q") or "").strip()
    if len(text) > 80:
        raise ReportProblem("The search text is too long.")
    return Filters(
        date_from=date_from, date_to=date_to,
        branch=_list(params, "branch", int), department=_list(params, "department", int), doctor=_list(params, "doctor", int),
        service=_list(params, "service", int), category=_list(params, "category", int), payment_mode=modes, status=statuses, visit_type=visit_types, visit_status=visit_statuses,
        amount_min=amounts["amount_min"], amount_max=amounts["amount_max"],
        reference=_one_of(params, "reference", REFERENCES, "all"),
        patient_type=_one_of(params, "patient_type", PATIENT_TYPES, "all"), payer=_one_of(params, "payer", PAYERS, "all"), q=text,
    )
