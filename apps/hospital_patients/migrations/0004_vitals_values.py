"""A visit's readings move from ten columns into one `values` field ({code: {"v": value, "unit": ...}}), so a department can capture readings of its
own. Every existing reading is copied across before the columns are dropped; going back copies them into the columns again."""

from django.db import migrations, models

from apps.hospital_setup.vitals_config import CORE

COLUMNS = list(CORE)


def to_values(apps, schema_editor):
    Vitals = apps.get_model("hospital_patients", "Vitals")
    db = schema_editor.connection.alias
    for row in Vitals.objects.using(db).all():
        values = dict(row.values or {})
        for code in COLUMNS:
            value = getattr(row, code)
            if value is not None:
                unit, decimal = CORE[code]
                values[code] = {"v": float(value) if decimal else int(value), "unit": unit}
        row.values = values
        row.save(using=db, update_fields=["values"])


def to_columns(apps, schema_editor):
    Vitals = apps.get_model("hospital_patients", "Vitals")
    db = schema_editor.connection.alias
    for row in Vitals.objects.using(db).all():
        for code in COLUMNS:
            entry = (row.values or {}).get(code)
            setattr(row, code, entry.get("v") if isinstance(entry, dict) else None)
        row.save(using=db, update_fields=COLUMNS)


class Migration(migrations.Migration):

    dependencies = [
        ("hospital_patients", "0003_patient_deletion_and_dormancy"),
    ]

    operations = [
        migrations.AddField(model_name="vitals", name="values", field=models.JSONField(blank=True, default=dict)),
        migrations.RunPython(to_values, to_columns),
        migrations.RemoveConstraint(model_name="vitals", name="vitals_spo2_at_most_100"),
        *[migrations.RemoveField(model_name="vitals", name=code) for code in COLUMNS],
    ]
