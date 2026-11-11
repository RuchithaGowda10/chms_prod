"""The tables of the billing design: billing_category, billing_service, invoice_item and payment (their data is moved in 0005)."""
from django.db import migrations, models
import django.db.models.deletion
import django.utils.timezone


class Migration(migrations.Migration):

    dependencies = [
        ("hospital_setup", "0001_initial"),
        ("billing", "0003_model_integrity"),
    ]

    operations = [
        # the old lines keep their own name until they are moved, so the new invoice_item lines can take i_items
        migrations.AlterField(
            model_name="billingitem",
            name="bill",
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.CASCADE, related_name="old_lines", to="billing.invoice"),
        ),
        migrations.CreateModel(
            name="BillingCategory",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("name", models.CharField(max_length=50, unique=True)),
                ("is_active", models.BooleanField(default=True)),
                ("sort_order", models.PositiveSmallIntegerField(default=0)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
            ],
            options={"db_table": "billing_category", "ordering": ["sort_order", "name"]},
        ),
        migrations.CreateModel(
            name="BillingService",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("name", models.CharField(max_length=200)),
                ("code", models.CharField(blank=True, max_length=50)),
                ("unit_price", models.DecimalField(decimal_places=2, max_digits=10)),
                ("tax_rate", models.DecimalField(decimal_places=2, default=0, max_digits=5)),
                ("is_active", models.BooleanField(default=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("category", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="bc_services", to="billing.billingcategory")),
            ],
            options={"db_table": "billing_service", "ordering": ["name"]},
        ),
        migrations.AddConstraint(
            model_name="billingservice",
            constraint=models.UniqueConstraint(fields=("name",), name="uniq_billing_service_name"),
        ),
        migrations.AddConstraint(
            model_name="billingservice",
            constraint=models.UniqueConstraint(condition=models.Q(("code", ""), _negated=True), fields=("code",), name="uniq_billing_service_code"),
        ),
        migrations.CreateModel(
            name="InvoiceItem",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("description", models.CharField(max_length=200)),
                ("quantity", models.PositiveSmallIntegerField(default=1)),
                ("unit_price", models.DecimalField(decimal_places=2, max_digits=10)),
                ("tax_rate", models.DecimalField(decimal_places=2, default=0, max_digits=5)),
                ("total", models.DecimalField(decimal_places=2, max_digits=12)),
                ("invoice", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="i_items", to="billing.invoice")),
                ("service", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="bs_invoice_items", to="billing.billingservice")),
            ],
            options={"db_table": "invoice_item"},
        ),
        migrations.AddConstraint(
            model_name="invoiceitem",
            constraint=models.CheckConstraint(check=models.Q(("quantity__gt", 0), ("total__gte", 0), ("unit_price__gte", 0)), name="invoice_item_values_valid"),
        ),
        migrations.CreateModel(
            name="Payment",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("amount", models.DecimalField(decimal_places=2, max_digits=12)),
                ("payment_mode", models.CharField(max_length=50)),
                ("transaction_ref", models.CharField(blank=True, max_length=100)),
                ("paid_at", models.DateTimeField(default=django.utils.timezone.now)),
                ("invoice", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="i_payments", to="billing.invoice")),
                ("recorded_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="u_payments_recorded", to="hospital_setup.staffuser")),
            ],
            options={"db_table": "payment"},
        ),
        migrations.AddConstraint(
            model_name="payment",
            constraint=models.CheckConstraint(check=models.Q(("amount__gt", 0)), name="payment_amount_positive"),
        ),
        migrations.AddConstraint(
            model_name="payment",
            constraint=models.UniqueConstraint(condition=models.Q(("transaction_ref", ""), _negated=True), fields=("invoice", "transaction_ref"), name="uniq_payment_reference_per_invoice"),
        ),
        migrations.AlterField(
            model_name="invoice",
            name="status",
            field=models.CharField(db_index=True, default="draft", max_length=20),
        ),
    ]
