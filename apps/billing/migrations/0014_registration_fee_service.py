from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("billing", "0013_service_category"),
    ]

    operations = [
        migrations.AddField(
            model_name="billingservice",
            name="is_registration_fee",
            field=models.BooleanField(default=False),
        ),
        migrations.AddConstraint(
            model_name="billingservice",
            constraint=models.UniqueConstraint(condition=models.Q(("is_registration_fee", True)), fields=("is_registration_fee",), name="uniq_registration_fee_service"),
        ),
    ]
