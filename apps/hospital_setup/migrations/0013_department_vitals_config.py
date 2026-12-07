"""Each department gets the list of vitals it captures; existing departments start with the standard list (the readings the form always showed)."""

from django.db import migrations, models

from apps.hospital_setup.vitals_config import default_vitals_config


def fill(apps, schema_editor):
    Department = apps.get_model("hospital_setup", "Department")
    db = schema_editor.connection.alias
    for dept in Department.objects.using(db).all():
        if not dept.vitals_config:
            dept.vitals_config = default_vitals_config()
            dept.save(using=db, update_fields=["vitals_config"])


class Migration(migrations.Migration):

    dependencies = [
        ("hospital_setup", "0012_lab_role_sample_type"),
    ]

    operations = [
        migrations.AddField(
            model_name="department",
            name="vitals_config",
            field=models.JSONField(blank=True, default=default_vitals_config),
        ),
        migrations.RunPython(fill, migrations.RunPython.noop),
    ]
