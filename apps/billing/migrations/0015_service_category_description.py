from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("billing", "0014_registration_fee_service"),
    ]

    operations = [
        migrations.AddField(
            model_name="servicecategory",
            name="description",
            field=models.CharField(blank=True, max_length=200),
        ),
    ]
