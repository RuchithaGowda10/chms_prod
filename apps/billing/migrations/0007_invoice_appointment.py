from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    """A bill can say which visit it is for."""

    dependencies = [
        ("opd", "0003_appointment_type"),
        ("billing", "0006_remove_old_billing_tables"),
    ]

    operations = [
        migrations.AddField(
            model_name="invoice",
            name="appointment",
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="a_invoices", to="opd.appointment"),
        ),
    ]
