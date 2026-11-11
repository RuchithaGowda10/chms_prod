from django.db import migrations, models


class Migration(migrations.Migration):
    """Why a discount was given."""

    dependencies = [
        ("billing", "0008_link_invoices_to_visits"),
    ]

    operations = [
        migrations.AddField(
            model_name="invoice",
            name="discount_reason",
            field=models.CharField(blank=True, max_length=200),
        ),
    ]
