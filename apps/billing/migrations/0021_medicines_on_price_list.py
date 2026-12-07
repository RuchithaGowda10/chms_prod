"""A medicine becomes a price-list service with a form, filed under the "Medicines" category; the details of each hospital_setup.Medicine move onto
its service (one is made, at no price, for a medicine that had none)."""
from django.db import migrations, models


def copy_medicines(apps, schema_editor):
    db = schema_editor.connection.alias
    Medicine = apps.get_model("hospital_setup", "Medicine")
    BillingService = apps.get_model("billing", "BillingService")
    ServiceCategory = apps.get_model("billing", "ServiceCategory")
    medicines = list(Medicine.objects.using(db).all())
    if not medicines:
        return
    category, _ = ServiceCategory.objects.using(db).get_or_create(name="Medicines")
    for m in medicines:
        service = BillingService.objects.using(db).filter(pk=m.service_id).first() if m.service_id else None
        if service is None:
            service = BillingService.objects.using(db).filter(name=m.name).first() or \
                BillingService(name=m.name, unit_price=0, is_active=m.is_active)
        service.form, service.generic_name, service.strength = m.form or "OT", m.generic_name, m.strength
        service.category_id = service.category_id or category.pk
        service.is_active = service.is_active and m.is_active
        service.save(using=db)
        if m.service_id != service.pk:
            m.service_id = service.pk
            m.save(using=db, update_fields=["service"])


class Migration(migrations.Migration):

    dependencies = [
        ("billing", "0020_invoice_item_source_ids"),
        ("hospital_setup", "0017_room_type_link"),
    ]

    operations = [
        migrations.AddField(model_name="billingservice", name="form", field=models.CharField(blank=True, max_length=2, choices=[
            ("TB", "Tablet"), ("CP", "Capsule"), ("SY", "Syrup"), ("IN", "Injection"), ("IF", "Infusion"), ("OI", "Ointment"), ("DR", "Drops"),
            ("IH", "Inhaler"), ("OT", "Other")])),
        migrations.AddField(model_name="billingservice", name="generic_name", field=models.CharField(blank=True, max_length=200)),
        migrations.AddField(model_name="billingservice", name="strength", field=models.CharField(blank=True, max_length=50)),
        migrations.RunPython(copy_medicines, migrations.RunPython.noop),
    ]
