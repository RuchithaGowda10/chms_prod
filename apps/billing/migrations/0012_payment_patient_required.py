from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    """Every payment has a patient (the existing ones were given theirs in 0011)."""

    dependencies = [
        ("hospital_patients", "0003_patient_deletion_and_dormancy"),
        ("billing", "0011_payments_belong_to_patients"),
    ]

    operations = [
        migrations.AlterField(
            model_name="payment",
            name="patient",
            field=models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="p_payments", to="hospital_patients.hospitalpatient"),
        ),
    ]
