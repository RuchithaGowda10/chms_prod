"""The old design is gone: billing_item (price list and lines in one table) and the invoice's JSON payments and tax_inclusive."""
from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ("billing", "0005_move_billing_data"),
    ]

    operations = [
        migrations.RemoveField(model_name="invoice", name="payments"),
        migrations.RemoveField(model_name="invoice", name="tax_inclusive"),
        migrations.DeleteModel(name="BillingItem"),
    ]
