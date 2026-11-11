"""Appointment types get their own table (appointment_type); the appointment_type rows leave option_list."""
from django.db import migrations, models


def rows_to_appointment_type(apps, schema_editor):
    OptionList = apps.get_model("hospital_setup", "OptionList")
    AppointmentType = apps.get_model("opd", "AppointmentType")
    db = schema_editor.connection.alias
    old = OptionList.objects.using(db).filter(list_type="appointment_type")
    for row in old:
        AppointmentType.objects.using(db).update_or_create(
            value=row.value, defaults={"label": row.label, "is_active": row.is_active, "is_system": row.is_system, "sort_order": row.sort_order})
    old.delete()


def appointment_type_to_rows(apps, schema_editor):
    OptionList = apps.get_model("hospital_setup", "OptionList")
    AppointmentType = apps.get_model("opd", "AppointmentType")
    db = schema_editor.connection.alias
    for row in AppointmentType.objects.using(db).all():
        OptionList.objects.using(db).update_or_create(
            list_type="appointment_type", value=row.value,
            defaults={"label": row.label, "is_active": row.is_active, "is_system": row.is_system, "sort_order": row.sort_order})
    AppointmentType.objects.using(db).all().delete()


class Migration(migrations.Migration):

    dependencies = [
        ("opd", "0002_one_consult_session_per_encounter"),
        ("hospital_setup", "0006_room_type"),
    ]

    operations = [
        migrations.CreateModel(
            name="AppointmentType",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("value", models.CharField(max_length=20, unique=True)),
                ("label", models.CharField(max_length=50)),
                ("is_active", models.BooleanField(default=True)),
                ("is_system", models.BooleanField(default=False)),
                ("sort_order", models.PositiveSmallIntegerField(default=0)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
            ],
            options={"db_table": "appointment_type", "ordering": ["sort_order", "label"]},
        ),
        migrations.RunPython(rows_to_appointment_type, appointment_type_to_rows),
    ]
