"""The medicine catalogue is now the price list (BillingService with a form); the old table goes once orders, issues and prescriptions point there."""
from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ("hospital_setup", "0017_room_type_link"),
        ("ipd", "0004_insurance_and_medicine_service"),
        ("opd", "0006_prescription_item_medicine_service"),
    ]

    operations = [migrations.DeleteModel(name="Medicine")]
