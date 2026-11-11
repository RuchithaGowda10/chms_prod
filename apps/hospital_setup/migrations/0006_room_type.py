"""Room types get their own table (room_type); the room_type rows leave option_list, which keeps only the payment modes."""
from django.db import migrations, models


def rows_to_room_type(apps, schema_editor):
    OptionList = apps.get_model("hospital_setup", "OptionList")
    RoomType = apps.get_model("hospital_setup", "RoomType")
    db = schema_editor.connection.alias
    old = OptionList.objects.using(db).filter(list_type="room_type")
    for row in old:
        RoomType.objects.using(db).update_or_create(
            value=row.value, defaults={"label": row.label, "is_active": row.is_active, "is_system": row.is_system, "sort_order": row.sort_order})
    old.delete()


def room_type_to_rows(apps, schema_editor):
    OptionList = apps.get_model("hospital_setup", "OptionList")
    RoomType = apps.get_model("hospital_setup", "RoomType")
    db = schema_editor.connection.alias
    for row in RoomType.objects.using(db).all():
        OptionList.objects.using(db).update_or_create(
            list_type="room_type", value=row.value,
            defaults={"label": row.label, "is_active": row.is_active, "is_system": row.is_system, "sort_order": row.sort_order})
    RoomType.objects.using(db).all().delete()


class Migration(migrations.Migration):

    dependencies = [
        ("hospital_setup", "0005_widen_staff_file_paths"),
    ]

    operations = [
        migrations.CreateModel(
            name="RoomType",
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
            options={"db_table": "room_type", "ordering": ["sort_order", "label"]},
        ),
        migrations.AlterField(
            model_name="optionlist",
            name="list_type",
            field=models.CharField(choices=[("payment_mode", "Payment Mode")], max_length=20),
        ),
        migrations.RunPython(rows_to_room_type, room_type_to_rows),
    ]
