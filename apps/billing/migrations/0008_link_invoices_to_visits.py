"""Bills the system made when a doctor signed a visit say so in their notes ("Auto-generated for OPD encounter <id>"): link those to their visit."""
import re

from django.db import migrations

NOTE = re.compile(r"Auto-generated for OPD encounter ([0-9a-fA-F-]{36})")


def link(apps, schema_editor):
    db = schema_editor.connection.alias
    Invoice = apps.get_model("billing", "Invoice")
    Encounter = apps.get_model("opd", "OPDEncounter")
    for invoice in Invoice.objects.using(db).filter(appointment__isnull=True, notes__startswith="Auto-generated for OPD encounter"):
        match = NOTE.search(invoice.notes)
        encounter = Encounter.objects.using(db).filter(pk=match.group(1)).first() if match else None
        if encounter is not None:
            Invoice.objects.using(db).filter(pk=invoice.pk).update(appointment_id=encounter.appointment_id)
    schema_editor.execute("SET CONSTRAINTS ALL IMMEDIATE")


class Migration(migrations.Migration):

    dependencies = [
        ("billing", "0007_invoice_appointment"),
    ]

    operations = [migrations.RunPython(link, migrations.RunPython.noop)]
