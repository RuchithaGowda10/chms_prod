from django.db import migrations, models


class Migration(migrations.Migration):
    """A hospital's invoice PDF can be a patient's document too (source_type "invoice")."""

    dependencies = [
        ("documents", "0002_model_integrity"),
    ]

    operations = [
        migrations.AlterField(
            model_name="medicaldocument",
            name="source_type",
            field=models.CharField(
                choices=[("upload", "Upload"), ("encounter", "Encounter"), ("encounter_handwritten_rx", "Encounter Handwritten Rx"),
                         ("lab_request", "Lab Request"), ("lab_report", "Lab Report"), ("invoice", "Invoice")],
                default="upload", max_length=30),
        ),
    ]
