"""Every payment says whose it is: the payments already taken get the patient of their invoice, and are payments (PA), not refunds."""
from django.db import migrations


def fill(apps, schema_editor):
    db = schema_editor.connection.alias
    Payment = apps.get_model("billing", "Payment")
    for payment in Payment.objects.using(db).filter(patient__isnull=True).select_related("invoice"):
        Payment.objects.using(db).filter(pk=payment.pk).update(patient_id=payment.invoice.patient_id)
    schema_editor.execute("SET CONSTRAINTS ALL IMMEDIATE")


class Migration(migrations.Migration):

    dependencies = [
        ("billing", "0010_payments_shifts_packages"),
    ]

    operations = [migrations.RunPython(fill, migrations.RunPython.noop)]
