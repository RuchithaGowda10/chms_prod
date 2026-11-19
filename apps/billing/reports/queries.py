"""apps/billing/reports/queries.py — the payment ledger: every payment the hospital took, newest first, with what it was for and who paid it.

The ledger is a table, a plain dict the page and the two downloads (Excel, PDF) all read:

    key, title, description
    columns   [{key, label, kind}]            kind: text | int | money
    rows      [{column key: value}]
    totals    {column key: value} or None     the bottom line of the table
    cards     [{label, value, kind, hint}]    the headline numbers
    modes     [{name, count, amount}]         how much came in by each payment mode
    chart     None
    notes     [text]                          what the person should know before trusting the numbers
    truncated {shown, total} or None          set when a long list was cut short

What is counted: payments by the day they were taken. """
from decimal import Decimal

from django.db.models import Count, F, Sum
from django.db.models.functions import TruncDate

from apps.billing.models import BillingService, InvoiceItem, Payment, ServiceCategory
from apps.opd.models import Appointment

ZERO = Decimal("0")
CENT = Decimal("0.01")
MAX_MODE_CARDS = 3


def q2(value):
    return Decimal(value or 0).quantize(CENT)


def payments(db, f):
    """The payments taken in the period, narrowed by the filters. `pdoc` and `pdept` say which doctor and department the money is for (from its bill's visit)."""
    qs = Payment.objects.using(db).filter(paid_at__date__gte=f.date_from, paid_at__date__lte=f.date_to).annotate(
        pdoc=F("invoice__appointment__doctor_id"),
        pdept=F("invoice__appointment__branch_department__department_id"),
        pvisit=F("invoice__appointment__appointment_type"),
        pstatus=F("invoice__appointment__status"),
        pday=TruncDate("paid_at"))
    if f.payment_mode:
        qs = qs.filter(payment_mode__in=f.payment_mode)
    if f.branch:
        qs = qs.filter(invoice__branch_id__in=f.branch)
    if f.doctor:
        qs = qs.filter(pdoc__in=f.doctor)
    if f.department:
        qs = qs.filter(pdept__in=f.department)
    if f.payer == "insurer":
        qs = qs.filter(is_third_party=True)
    elif f.payer == "self":
        qs = qs.filter(is_third_party=False)
    if f.service or f.category:
        lines = Q()
        if f.service:
            lines |= Q(service_id__in=f.service)
        if f.category:
            lines |= Q(service__category_id__in=f.category)
        qs = qs.filter(invoice_id__in=InvoiceItem.objects.using(db).filter(lines).values("invoice_id"))
    if f.status:
        qs = qs.filter(invoice__status__in=f.status)
    if f.visit_type:
        qs = qs.filter(pvisit__in=f.visit_type)
    if f.visit_status:
        qs = qs.filter(pstatus__in=f.visit_status)
    if f.amount_min is not None:
        qs = qs.filter(amount__gte=f.amount_min)
    if f.amount_max is not None:
        qs = qs.filter(amount__lte=f.amount_max)
    if f.reference == "with":
        qs = qs.exclude(transaction_ref="")
    elif f.reference == "without":
        qs = qs.filter(transaction_ref="")
    if f.patient_type != "all":
        qs = qs.annotate(regday=TruncDate("patient__registered_at"))
        qs = qs.filter(regday=F("pday")) if f.patient_type == "new" else qs.exclude(regday=F("pday"))
    if f.q:
        qs = qs.filter(_search(f.q))
    return qs


def _search(text):
    """A payment whose bill number, patient's UHID, patient's name, insurer or company name, or transaction reference contains the text. A patient's name is kept with their account, not in the hospital's
    own tables, so the accounts are searched first."""
    from apps.patients.models import Patient

    accounts = list(Patient.objects.using("default").filter(full_name__icontains=text).values_list("awpid", flat=True)[:500])
    return (Q(invoice__invoice_number__icontains=text) | Q(patient__uhid__icontains=text) | Q(transaction_ref__icontains=text) | Q(patient__awpid__in=accounts) | Q(invoice__payer_name__icontains=text))


def staff_names(db, ids):
    from apps.hospital_setup.models import StaffUser
    return {s.pk: s.get_full_name() for s in StaffUser.objects.using(db).filter(pk__in=[i for i in ids if i is not None])}


def _table(key, title, description, columns, rows, totals=None, cards=None, modes=None, notes=None, truncated=None):
    return {"key": key, "title": title, "description": description, "columns": columns, "rows": rows, "totals": totals, "cards": cards or [], "modes": modes or [],
            "chart": None, "notes": notes or [], "truncated": truncated}


def _col(key, label, kind="text"):
    return {"key": key, "label": label, "kind": kind}


def report_ledger(db, f, limit):
    from django.utils import timezone
    from apps.hospital_patients.models import HospitalPatient
    from apps.patients.services import load_patient_details

    qs = payments(db, f).order_by("-paid_at", "-pk")
    total = qs.count()
    got = q2(qs.order_by().aggregate(got=Sum("amount"))["got"])
    by_mode = [{"name": r["payment_mode"] or "Not recorded", "count": r["n"], "amount": q2(r["t"])}
               for r in qs.order_by().values("payment_mode").annotate(n=Count("pk"), t=Sum("amount")).order_by("-t")]

    page = list(qs.select_related("invoice")[:limit])
    patients = {p.pk: p for p in HospitalPatient.objects.using(db).filter(pk__in={p.patient_id for p in page})}
    load_patient_details(list(patients.values()))
    doctors = staff_names(db, {p.pdoc for p in page})
    rows = []
    for p in page:
        person = patients.get(p.patient_id)
        who = f"{person.get_patient_details()['full_name']} ({person.uhid})" if person else ""
        rows.append({"when": timezone.localtime(p.paid_at).strftime("%d %b %Y, %I:%M %p"), "invoice": p.invoice.invoice_number, "patient": who,
                     "doctor": doctors.get(p.pdoc, ""), "mode": p.payment_mode, "reference": p.transaction_ref, "amount": q2(p.amount)})

    cards = [{"label": "Collected", "value": got, "kind": "money", "hint": f"{total} payment{'' if total == 1 else 's'}"}]
    for m in by_mode[:MAX_MODE_CARDS]:
        cards.append({"label": m["name"], "value": m["amount"], "kind": "money", "hint": f"{m['count']} payment{'' if m['count'] == 1 else 's'}"})
    if len(by_mode) > MAX_MODE_CARDS:
        rest = by_mode[MAX_MODE_CARDS:]
        cards.append({"label": "Other modes", "value": sum((m["amount"] for m in rest), ZERO), "kind": "money", "hint": f"{sum(m['count'] for m in rest)} payments"})
    notes = ["Payments are listed by the day they were taken."]
    return _table(
        "ledger", "Payment ledger", "Every payment taken, newest first.",
        [_col("when", "Date & Time"), _col("invoice", "Bill No."), _col("patient", "Patient"), _col("doctor", "Doctor"), _col("mode", "Payment Mode"), _col("reference", "Transaction Reference"),
         _col("amount", "Amount", "money")],
        rows, {"when": "Total (all payments)", "amount": got}, cards, by_mode, notes, {"shown": len(rows), "total": total} if total > len(rows) else None)


REPORTS = {
    "ledger": {"title": "Payment ledger", "description": "Every payment taken, newest first.",
               "filters": ("branch", "department", "doctor", "category", "service", "visit_type", "visit_status", "status", "patient_type", "payment_mode", "payer", "reference", "amount_min", "amount_max", "q"), "by": None, "run": report_ledger},
}


def run(db, name, f, limit=1000):
    return REPORTS[name]["run"](db, f, limit)


def catalog():
    return [{"key": k, "title": s["title"], "description": s["description"], "filters": list(s["filters"]), "by": None} for k, s in REPORTS.items()]


def options(db):
    """What the filter bar's pick lists offer."""
    from apps.hospital_setup.models import Branch, Department, OptionList, StaffUser
    from apps.hospital_setup.rbac import acts_as_q
    doctors = sorted(({"id": s.pk, "name": s.get_full_name()} for s in StaffUser.objects.using(db).filter(acts_as_q("doctor"))), key=lambda d: d["name"].lower())
    used_modes = set(Payment.objects.using(db).values_list("payment_mode", flat=True).distinct())
    modes = sorted(used_modes | set(OptionList.objects.using(db).filter(list_type=OptionList.LIST_PAYMENT_MODE, is_active=True).values_list("label", flat=True)), key=str.lower)
    return {
        "branches": list(Branch.objects.using(db).order_by("name").values("id", "name")),
        "departments": list(Department.objects.using(db).order_by("name").values("id", "name")),
        "doctors": doctors,
        "payment_modes": modes,
        "services": list(BillingService.objects.using(db).filter(is_active=True).order_by("name").values("id", "name", "category_id")),
        "categories": list(ServiceCategory.objects.using(db).filter(is_active=True).order_by("sort_order", "name").values("id", "name")),
        "visit_types": [{"value": v, "label": l} for v, l in Appointment.TYPE_CHOICES],
        "statuses": [{"value": v, "label": l} for v, l in (("issued", "Issued"), ("partially_paid", "Partly paid"), ("paid", "Paid"), ("cancelled", "Cancelled"), ("draft", "Draft"))],
        "visit_statuses": [{"value": v, "label": l} for v, l in Appointment.STATUS_CHOICES],
        "references": [{"value": "all", "label": "Any"}, {"value": "with", "label": "With a transaction reference"}, {"value": "without", "label": "Without one (cash, or not entered)"}],
        "patient_types": [{"value": "all", "label": "All patients"}, {"value": "new", "label": "New patients"}, {"value": "returning", "label": "Returning patients"}],
        "payers": [{"value": "all", "label": "Everyone"}, {"value": "self", "label": "Patient paid"}, {"value": "insurer", "label": "Insurer or company paid"}],
    }


def describe(db, f, name):
    """The filters in use as [(label, text)] for the top of an export."""
    out = [("Period", f"{f.date_from:%d %b %Y} to {f.date_to:%d %b %Y}")]
    from apps.hospital_setup.models import Branch, Department

    def names(model, ids):
        return ", ".join(model.objects.using(db).filter(pk__in=ids).order_by("name").values_list("name", flat=True))
    if f.branch:
        out.append(("Branch", names(Branch, f.branch)))
    if f.department:
        out.append(("Department", names(Department, f.department)))
    if f.doctor:
        out.append(("Doctor", ", ".join(sorted(staff_names(db, f.doctor).values()))))
    if f.category:
        out.append(("Service category", names(ServiceCategory, f.category)))
    if f.service:
        out.append(("Service", names(BillingService, f.service)))
    if f.visit_type:
        types = dict(Appointment.TYPE_CHOICES)
        out.append(("Visit type", ", ".join(str(types.get(t, t)) for t in f.visit_type)))
    if f.status:
        out.append(("Bill status", ", ".join(f.status)))
    if f.visit_status:
        states = dict(Appointment.STATUS_CHOICES)
        out.append(("Visit status", ", ".join(str(states.get(v, v)) for v in f.visit_status)))
    if f.patient_type != "all":
        out.append(("Patients", f.patient_type))
    if f.amount_min is not None or f.amount_max is not None:
        out.append(("Amount", f"{'from ' + str(f.amount_min) if f.amount_min is not None else ''} {'up to ' + str(f.amount_max) if f.amount_max is not None else ''}".strip()))
    if f.reference != "all":
        out.append(("Transaction reference", "Entered" if f.reference == "with" else "Not entered"))
    if f.payment_mode:
        out.append(("Payment mode", ", ".join(f.payment_mode)))
    if f.payer != "all":
        out.append(("Paid by", "Patient" if f.payer == "self" else "Insurer or company"))
    if f.q:
        out.append(("Search", f.q))
    if len(out) == 1:
        out.append(("Filters", "None: everything in the period"))
    return out
