"""A prescription line's medicine now points at the price list (the medicine's service) instead of hospital_setup.Medicine."""
import django.db.models.deletion
from django.db import migrations, models


def repoint(apps, schema_editor):
    db = schema_editor.connection.alias
    Item = apps.get_model("opd", "PrescriptionItem")
    for item in Item.objects.using(db).filter(medicine__isnull=False).select_related("medicine"):
        item.medicine_service_id = item.medicine.service_id
        item.save(using=db, update_fields=["medicine_service"])


class Migration(migrations.Migration):

    dependencies = [
        ("opd", "0005_prescriptionitem_medicine"),
        ("billing", "0021_medicines_on_price_list"),
    ]

    operations = [
        migrations.AddField(model_name="prescriptionitem", name="medicine_service", field=models.ForeignKey(
            blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="+", to="billing.billingservice")),
        migrations.RunPython(repoint, migrations.RunPython.noop),
        migrations.RemoveField(model_name="prescriptionitem", name="medicine"),
        migrations.RenameField(model_name="prescriptionitem", old_name="medicine_service", new_name="medicine"),
        migrations.AlterField(model_name="prescriptionitem", name="medicine", field=models.ForeignKey(
            blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="bs_rx_items", to="billing.billingservice")),
    ]
