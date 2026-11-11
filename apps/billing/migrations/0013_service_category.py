from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    """The service categories table is named for what it holds: ServiceCategory, table service_category."""

    dependencies = [
        ("billing", "0012_payment_patient_required"),
    ]

    operations = [
        migrations.RenameModel(old_name="BillingCategory", new_name="ServiceCategory"),
        migrations.AlterModelTable(name="servicecategory", table="service_category"),
        migrations.AlterField(
            model_name="billingservice",
            name="category",
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="sc_services", to="billing.servicecategory"),
        ),
    ]
