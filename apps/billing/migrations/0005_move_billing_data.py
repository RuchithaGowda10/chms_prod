"""Moves the billing data into the new tables: price-list rows to billing_service (their categories to billing_category), invoice lines to invoice_item,
the JSON payments of each invoice to payment. A tax-inclusive price is stored without its tax (the new tables always add tax on top), so no total changes."""
from decimal import ROUND_HALF_UP, Decimal

from django.db import migrations
from django.utils import timezone
from django.utils.dateparse import parse_datetime

CENT = Decimal("0.01")


def _net(unit_price, quantity, tax_rate, inclusive):
    """(unit price, line amount) without tax."""
    gross = unit_price * quantity
    if not inclusive:
        return unit_price, gross
    amount = (gross / (1 + tax_rate / 100)).quantize(CENT, ROUND_HALF_UP)
    return (amount / quantity).quantize(CENT, ROUND_HALF_UP), amount


def move(apps, schema_editor):
    db = schema_editor.connection.alias
    Item = apps.get_model("billing", "BillingItem")
    Invoice = apps.get_model("billing", "Invoice")
    Category = apps.get_model("billing", "BillingCategory")
    Service = apps.get_model("billing", "BillingService")
    InvoiceItem = apps.get_model("billing", "InvoiceItem")
    Payment = apps.get_model("billing", "Payment")
    OptionList = apps.get_model("hospital_setup", "OptionList")
    StaffUser = apps.get_model("hospital_setup", "StaffUser")

    # categories: the hospital's service_category list first, then any text a price-list row carries
    categories = {}
    for order, row in enumerate(OptionList.objects.using(db).filter(list_type="service_category").order_by("sort_order", "label")):
        categories[row.label] = Category.objects.using(db).create(name=row.label[:50], is_active=row.is_active, sort_order=order)
    for text in Item.objects.using(db).filter(bill__isnull=True).exclude(category="").values_list("category", flat=True).distinct():
        if text not in categories:
            categories[text] = Category.objects.using(db).create(name=text[:50], sort_order=len(categories))

    # price list: a name and a code are unique now, so a repeat gets a suffix (name) or is left without a code
    services, names, codes = {}, set(), set()
    for item in Item.objects.using(db).filter(bill__isnull=True).order_by("pk"):
        name, n = item.name[:200], 1
        while name in names:
            n += 1
            name = f"{item.name[:190]} ({n})"
        names.add(name)
        code = item.code if item.code and item.code not in codes else ""
        if code:
            codes.add(code)
        unit_price, _ = _net(item.unit_price, 1, item.tax_rate, item.tax_inclusive)
        services[item.pk] = Service.objects.using(db).create(
            name=name, code=code, category=categories.get(item.category), unit_price=unit_price, tax_rate=item.tax_rate, is_active=item.is_active)

    # invoice lines
    lines = []
    for item in Item.objects.using(db).filter(bill__isnull=False).order_by("pk").iterator():
        quantity = min(max(item.quantity, 1), 32767)
        unit_price, amount = _net(item.unit_price, quantity, item.tax_rate, item.tax_inclusive)
        service = services.get(item.price_list_item_id)
        lines.append(InvoiceItem(invoice_id=item.bill_id, service_id=service.pk if service else None, description=(item.name or "")[:200],
                                 quantity=quantity, unit_price=unit_price, tax_rate=item.tax_rate, total=amount))
    InvoiceItem.objects.using(db).bulk_create(lines, batch_size=500)

    # payments
    staff = set(StaffUser.objects.using(db).values_list("pk", flat=True))
    payments = []
    for invoice in Invoice.objects.using(db).exclude(payments=[]).iterator():
        refs = set()
        for p in invoice.payments:
            amount = Decimal(str(p.get("amount") or 0))
            if amount <= 0:
                continue
            ref = p.get("transaction_ref") or ""
            if ref in refs:
                ref = ""
            if ref:
                refs.add(ref)
            payments.append(Payment(
                invoice_id=invoice.pk, amount=amount, payment_mode=(p.get("payment_mode") or "")[:50], transaction_ref=ref[:100],
                recorded_by_id=p.get("recorded_by_id") if p.get("recorded_by_id") in staff else None,
                paid_at=(parse_datetime(p.get("paid_at") or "") or invoice.updated_at or timezone.now())))
    Payment.objects.using(db).bulk_create(payments, batch_size=500)

    # the lists that are constants or their own table now
    OptionList.objects.using(db).filter(list_type__in=["service_category", "invoice_status"]).delete()
    # the deferred foreign-key checks queued by the inserts above must be settled before later migrations alter these tables
    schema_editor.execute("SET CONSTRAINTS ALL IMMEDIATE")


def move_back(apps, schema_editor):
    db = schema_editor.connection.alias
    Item = apps.get_model("billing", "BillingItem")
    Invoice = apps.get_model("billing", "Invoice")
    Service = apps.get_model("billing", "BillingService")
    InvoiceItem = apps.get_model("billing", "InvoiceItem")
    Payment = apps.get_model("billing", "Payment")
    OptionList = apps.get_model("hospital_setup", "OptionList")
    Category = apps.get_model("billing", "BillingCategory")

    for order, category in enumerate(Category.objects.using(db).order_by("sort_order", "name")):
        OptionList.objects.using(db).get_or_create(list_type="service_category", value=category.name[:20],
                                                   defaults={"label": category.name, "is_active": category.is_active, "sort_order": order})
    for order, (value, label) in enumerate([("draft", "Draft"), ("issued", "Issued"), ("paid", "Paid"), ("partially_paid", "Partially Paid"), ("cancelled", "Cancelled")]):
        OptionList.objects.using(db).get_or_create(list_type="invoice_status", value=value, defaults={"label": label, "is_system": True, "sort_order": order})

    listed = {}
    for service in Service.objects.using(db).select_related("category").order_by("pk"):
        listed[service.pk] = Item.objects.using(db).create(
            name=service.name, code=service.code, category=service.category.name if service.category_id else "", unit_price=service.unit_price,
            tax_rate=service.tax_rate, is_active=service.is_active)
    Item.objects.using(db).bulk_create([
        Item(bill_id=line.invoice_id, price_list_item_id=listed[line.service_id].pk if line.service_id else None, name=line.description,
             quantity=line.quantity, unit_price=line.unit_price, tax_rate=line.tax_rate, is_price_editable=False)
        for line in InvoiceItem.objects.using(db).order_by("pk")], batch_size=500)
    for invoice in Invoice.objects.using(db).iterator():
        rows = Payment.objects.using(db).filter(invoice_id=invoice.pk).order_by("paid_at", "pk")
        invoice.payments = [{"payment_id": n, "amount": str(p.amount), "payment_mode": p.payment_mode, "transaction_ref": p.transaction_ref,
                             "recorded_by_id": p.recorded_by_id, "paid_at": p.paid_at.isoformat()} for n, p in enumerate(rows, start=1)]
        invoice.save(using=db, update_fields=["payments"])
    schema_editor.execute("SET CONSTRAINTS ALL IMMEDIATE")


class Migration(migrations.Migration):

    dependencies = [
        ("hospital_setup", "0002_option_lists"),
        ("billing", "0004_billing_tables"),
    ]

    operations = [migrations.RunPython(move, move_back)]
