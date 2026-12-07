"""Room.room_type becomes a link to its RoomType (it was the type's text value), and a room type keeps one name (value and label were the same
text kept in step). Rooms pointing at a value with no matching type get that type created."""
from django.db import migrations, models
import django.db.models.deletion


def link_rooms(apps, schema_editor):
    db = schema_editor.connection.alias
    RoomType = apps.get_model("hospital_setup", "RoomType")
    Room = apps.get_model("hospital_setup", "Room")
    types = list(RoomType.objects.using(db).all())
    by_value = {t.value: t for t in types}
    by_label = {t.label.strip().lower(): t for t in types}
    for room in Room.objects.using(db).all():
        code = (room.room_type or "").strip()
        found = by_value.get(code) or by_label.get(code.lower())
        if found is None:
            found = RoomType.objects.using(db).create(value=code[:20] or "room", label=(code.replace("_", " ").title() or "Room")[:50])
            by_value[found.value] = by_label[found.label.lower()] = found
        room.room_type_link_id = found.pk
        room.save(using=db, update_fields=["room_type_link"])


def unique_labels(apps, schema_editor):
    """Two types with the same label would break the unique name: the later one gets its value added."""
    db = schema_editor.connection.alias
    RoomType = apps.get_model("hospital_setup", "RoomType")
    seen = set()
    for row in RoomType.objects.using(db).order_by("pk"):
        key = row.label.strip().lower()
        if key in seen:
            row.label = f"{row.label} ({row.value})"[:50]
            row.save(using=db, update_fields=["label"])
        seen.add(row.label.strip().lower())


def unlink_rooms(apps, schema_editor):
    db = schema_editor.connection.alias
    Room = apps.get_model("hospital_setup", "Room")
    for room in Room.objects.using(db).select_related("room_type_link"):
        room.room_type = room.room_type_link.value
        room.save(using=db, update_fields=["room_type"])


class Migration(migrations.Migration):

    dependencies = [
        ("hospital_setup", "0016_medicine_and_bed_charge"),
    ]

    operations = [
        migrations.AddField(
            model_name="room",
            name="room_type_link",
            field=models.ForeignKey(null=True, on_delete=django.db.models.deletion.PROTECT, related_name="+", to="hospital_setup.roomtype"),
        ),
        migrations.RunPython(link_rooms, unlink_rooms),
        migrations.RemoveField(model_name="room", name="room_type"),
        migrations.RenameField(model_name="room", old_name="room_type_link", new_name="room_type"),
        migrations.AlterField(
            model_name="room",
            name="room_type",
            field=models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="rt_rooms", to="hospital_setup.roomtype"),
        ),
        migrations.RunPython(unique_labels, migrations.RunPython.noop),
        migrations.RemoveField(model_name="roomtype", name="value"),    # not reversible past here: value was unique and is gone
        migrations.RenameField(model_name="roomtype", old_name="label", new_name="name"),
        migrations.AlterField(model_name="roomtype", name="name", field=models.CharField(max_length=50, unique=True)),
        migrations.AlterModelOptions(name="roomtype", options={"ordering": ["sort_order", "name"]}),
    ]
