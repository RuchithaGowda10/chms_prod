"""apps/ipd/charges.py — what a stay costs, kept up to date on the stay's one running bill (Invoice.admission).

The bill's automatic lines carry InvoiceItem.source and are rebuilt from the stay's records whenever charges are brought up to date: bed-days per room type
("bed:<room type id>", priced by RoomType.bed_charge), the hospital's daily charges for every bed-day ("daily:<service id>", ipd_settings daily_charges),
one line per medicine issue ("issue:<issue id>", priced by the medicine's own price-list service; a return lowers the issues before it) and one per finished procedure
("procedure:<procedure id>"). The source is the only link between a line and what it charges.
Lines the desk added by hand (no source) are never touched.

Two requests never update one stay's bill at the same time: every change below runs with the stay's row locked (_lock_stay), and the database
refuses a second open bill for a stay or a second line with the same source on a bill."""
import math
from datetime import datetime, time, timedelta

from django.db import transaction
from django.utils import timezone

from apps.billing.models import BillingService, Invoice, InvoiceItem
from apps.billing.services import ZERO, add_line, recompute_invoice_totals
from apps.hospital_setup.models import Bed, NextNumber, RoomType

BED, DAILY, ISSUE, PROCEDURE = "bed:", "daily:", "issue:", "procedure:"


def _lock_stay(db, admission):
    """Hold the stay's row for the rest of the transaction, so the bill's lines are rebuilt by one request at a time."""
    from apps.ipd.models import Admission
    Admission.objects.using(db).select_for_update().filter(pk=admission.pk).values_list("pk", flat=True).first()


def stay_invoice(db, admission, user_id=None, create=True):
    """The stay's running bill (one that is not cancelled), made on first use."""
    invoice = Invoice.objects.using(db).filter(admission=admission).exclude(status=Invoice.STATUS_CANCELLED).first()
    if invoice is None and create:
        branch = admission.branch_department.branch
        number, _ = NextNumber.next(branch.pk, "invoice", db)
        invoice = Invoice.objects.using(db).create(patient_id=admission.patient_id, admission=admission, branch=branch, invoice_number=number,
                                                  notes=f"Inpatient stay {admission.admission_number or ''}".strip(), created_by_id=user_id)
    return invoice


# ── bed-days ──

def _as_time(text, default):
    try:
        hours, minutes = (int(p) for p in str(text).split(":")[:2])
        return time(hours, minutes)
    except (TypeError, ValueError):
        return default


def bed_segments(db, admission, until):
    """[(bed, from, to)]: where the patient lay, from the stay's bed movements, up to `until`."""
    segments, current, since = [], None, None
    for move in admission.ad_movements.using(db).select_related("to_bed__room").order_by("moved_at", "pk"):
        if move.movement_type == "DT":
            continue
        if current is not None:
            segments.append((current, since, move.moved_at))
        current, since = (move.to_bed if move.movement_type != "BR" else None), move.moved_at
    if current is not None and since < until:
        segments.append((current, since, until))
    return [(bed, start, min(end, until)) for bed, start, end in segments if bed is not None and start < until]


def bed_days(db, admission, settings, until=None):
    """{room type id: days} for the stay up to `until` (now, or the discharge). "midnight": each calendar day in a bed is a day, the day of leaving
    only when the patient left after the discharge cutoff; "24h": each started 24 hours from the first bed. At least one day once a bed was used."""
    until = until or admission.discharged_at or timezone.now()
    segments = bed_segments(db, admission, until)
    if not segments:
        return {}

    def type_at(moment):
        for bed, start, end in segments:
            if start <= moment < end:
                return bed.room.room_type_id
        return segments[-1][0].room.room_type_id if moment >= segments[-1][2] else segments[0][0].room.room_type_id

    first = segments[0][1]
    days = {}
    if settings.get("bed_day") == "24h":
        count = max(1, math.ceil((until - first).total_seconds() / 86400))
        for k in range(count):
            room_type = type_at(min(first + timedelta(days=k), until - timedelta(seconds=1)))
            days[room_type] = days.get(room_type, 0) + 1
        return days

    tz = timezone.get_current_timezone()
    start_day, end_day = timezone.localtime(first, tz).date(), timezone.localtime(until, tz).date()
    cutoff = _as_time(settings.get("discharge_cutoff"), time(11, 0))
    left_late = admission.discharged_at is not None and timezone.localtime(until, tz).time() > cutoff
    day = start_day
    while day < end_day or (day == end_day and (left_late or day == start_day or admission.discharged_at is None)):
        end_of_day = timezone.make_aware(datetime.combine(day, time(23, 59, 59)), tz)
        room_type = type_at(min(end_of_day, until - timedelta(seconds=1)))
        days[room_type] = days.get(room_type, 0) + 1
        day += timedelta(days=1)
    return days


# ── keeping the bill up to date ──

def _set_line(db, invoice, source, service, quantity, description, user_id):
    """The one automatic line for `source`: created, re-counted or removed."""
    line = InvoiceItem.objects.using(db).filter(invoice=invoice, source=source).first()
    if quantity <= 0:
        if line is not None:
            line.delete(using=db)
        return None
    if line is None:
        line = add_line(invoice, db, {"quantity": quantity, "description": description}, service, user_id)
        InvoiceItem.objects.using(db).filter(pk=line.pk).update(source=source)
        return line
    if line.quantity != quantity:
        line.quantity, line.total = quantity, line.unit_price * quantity
        line.save(using=db, update_fields=["quantity", "total"])
    return line


def sync_medicine_lines(db, admission, invoice, user_id=None):
    """One bill line per medicine issue, at the medicine's price. A return (a negative issue) lowers the latest issues of that medicine before it, so
    the bill shows what was kept."""
    from apps.ipd.models import MedicineIssue

    issues = list(MedicineIssue.objects.using(db).filter(admission=admission).select_related("medicine").order_by("issued_at", "pk"))
    returned = {}
    for issue in issues:
        if issue.quantity < 0:
            returned[issue.medicine_id] = returned.get(issue.medicine_id, 0) - issue.quantity
    for issue in reversed(issues):                 # newest first: a return comes off the latest issue
        if issue.quantity < 0:
            continue
        keep = issue.quantity
        back = min(returned.get(issue.medicine_id, 0), keep)
        if back:
            returned[issue.medicine_id] -= back
            keep -= back
        _set_line(db, invoice, f"{ISSUE}{issue.pk}", issue.medicine, keep,
                  f"{issue.medicine.name} (issued {timezone.localtime(issue.issued_at):%d %b})", user_id)


def charge_procedure(db, procedure, user_id=None):
    """A finished procedure with a price-list service goes on its bill once: the stay's bill (IP) or the visit's open bill (OP). The procedure's own row is locked by its caller."""
    source = f"{PROCEDURE}{procedure.pk}"
    if procedure.service_id is None or procedure.status != "DN":
        return None
    with transaction.atomic(using=db):
        if procedure.is_inpatient:
            _lock_stay(db, procedure.admission)
        if InvoiceItem.objects.using(db).filter(source=source).exists():
            return None
        return _charge_procedure(db, procedure, source, user_id)


def _charge_procedure(db, procedure, source, user_id):
    from apps.billing.services import add_visit_charges

    if procedure.is_inpatient:
        invoice = stay_invoice(db, procedure.admission, user_id)
        line = add_line(invoice, db, {"quantity": 1, "description": procedure.procedure_name}, procedure.service, user_id)
    else:
        invoice = add_visit_charges(procedure.appointment, db, [{"service": procedure.service_id, "quantity": 1}], user_id, user_id)
        line = InvoiceItem.objects.using(db).filter(invoice=invoice, service_id=procedure.service_id, source="").order_by("-pk").first()
    InvoiceItem.objects.using(db).filter(pk=line.pk).update(source=source)
    return line


def billed_sources(db, sources):
    """The subset of `sources` that has a line on a bill (to show an issue or procedure as billed)."""
    return set(InvoiceItem.objects.using(db).filter(source__in=list(sources)).values_list("source", flat=True))


def sync_stay_charges(db, admission, settings, user_id=None, until=None):
    """Bring the stay's automatic lines up to date: bed-days per room type, daily charges, medicine issues. Returns the bill."""
    with transaction.atomic(using=db):
        _lock_stay(db, admission)
        return _sync_stay_charges(db, admission, settings, user_id, until)


def _sync_stay_charges(db, admission, settings, user_id, until):
    invoice = stay_invoice(db, admission, user_id)
    if invoice.status == Invoice.STATUS_CANCELLED:
        return invoice
    days = bed_days(db, admission, settings, until)
    types = RoomType.objects.using(db).select_related("bed_charge").in_bulk(list(days))
    seen = set()
    for type_id, count in days.items():
        room_type = types.get(type_id)
        if room_type is None or room_type.bed_charge is None:
            continue                               # no bed price set for this kind of room: nothing to charge
        source = f"{BED}{room_type.pk}"
        seen.add(source)
        _set_line(db, invoice, source, room_type.bed_charge, count, f"Bed charges — {room_type.name}", user_id)
    total_days = sum(days.values())
    for entry in settings.get("daily_charges") or []:
        service_id = entry.get("service_id") if isinstance(entry, dict) else entry
        service = BillingService.objects.using(db).filter(pk=service_id, is_active=True).first()
        if service is None:
            continue
        source = f"{DAILY}{service.pk}"
        seen.add(source)
        _set_line(db, invoice, source, service, total_days, service.name if "per day" in service.name.lower() else f"{service.name} (per day)", user_id)
    for stale in InvoiceItem.objects.using(db).filter(invoice=invoice).filter(source__startswith=BED).exclude(source__in=seen):
        stale.delete(using=db)
    for stale in InvoiceItem.objects.using(db).filter(invoice=invoice).filter(source__startswith=DAILY).exclude(source__in=seen):
        stale.delete(using=db)
    sync_medicine_lines(db, admission, invoice, user_id)
    recompute_invoice_totals(invoice, db)
    return invoice


def deposit_asked(settings, bed):
    """The advance the hospital asks before a bed of this kind is given (ipd_settings deposit), or zero."""
    deposit = settings.get("deposit") or {}
    if not deposit.get("required") or bed is None:
        return ZERO
    raw = (deposit.get("by_room_type") or {}).get(str(bed.room.room_type_id))
    from apps.billing.services import money
    return money(raw) if raw not in (None, "") else ZERO


def bill_summary(invoice, db):
    """The figures a ward or desk screen shows for a stay's bill."""
    from apps.billing.services import lines_of, patient_due

    if invoice is None:
        return None
    return {"invoice_id": invoice.pk, "invoice_number": invoice.invoice_number, "status": invoice.status, "total": str(invoice.total_amount),
            "paid": str(invoice.paid_amount), "due": str(patient_due(invoice, db)), "lines": lines_of(invoice)}


def free_beds(db, branch_id=None):
    """Beds a patient can be given now: active, available, no open stay on them."""
    beds = Bed.objects.using(db).filter(is_active=True, status=Bed.STATUS_AVAILABLE, bd_admission__isnull=True, room__is_active=True)
    if branch_id:
        beds = beds.filter(room__floor__branch_id=branch_id)
    return beds.select_related("room__floor", "room__room_type")
