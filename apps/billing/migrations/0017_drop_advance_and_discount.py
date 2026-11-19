"""Advances and bill discounts are gone: a payment always belongs to a bill, and a bill has no discount."""
import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("billing", "0016_remove_cashiershift_branch_and_more"),
    ]

    operations = [
        migrations.RemoveConstraint(model_name="invoice", name="invoice_amounts_not_negative"),
        migrations.RemoveField(model_name="invoice", name="discount_amount"),
        migrations.RemoveField(model_name="invoice", name="discount_reason"),
        migrations.AddConstraint(
            model_name="invoice",
            constraint=models.CheckConstraint(check=models.Q(("paid_amount__gte", 0), ("payer_amount__gte", 0), ("subtotal__gte", 0), ("tax_amount__gte", 0), ("total_amount__gte", 0)), name="invoice_amounts_not_negative"),
        ),
        migrations.RemoveField(model_name="payment", name="appointment"),
        migrations.AlterField(
            model_name="payment",
            name="invoice",
            field=models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="i_payments", to="billing.invoice"),
        ),
    ]
