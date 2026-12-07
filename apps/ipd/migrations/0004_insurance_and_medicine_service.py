"""Insurance details of a stay (AdmissionInsurance), and medicine orders and issues now point at the price list (the medicine's service) instead of
hospital_setup.Medicine."""
import uuid

import django.db.models.deletion
from django.conf import settings
from django.db import migrations, models


def repoint(apps, schema_editor):
    db = schema_editor.connection.alias
    for name in ("MedicationOrder", "MedicineIssue"):
        Model = apps.get_model("ipd", name)
        for row in Model.objects.using(db).filter(medicine__isnull=False).select_related("medicine"):
            row.medicine_service_id = row.medicine.service_id
            row.save(using=db, update_fields=["medicine_service"])


class Migration(migrations.Migration):

    dependencies = [
        ("ipd", "0003_remove_redundant_fields"),
        ("billing", "0021_medicines_on_price_list"),
        ("hospital_setup", "0017_room_type_link"),
    ]

    operations = [
        migrations.CreateModel(
            name="AdmissionInsurance",
            fields=[
                ("admission_insurance_id", models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
                ("mode", models.CharField(choices=[("CL", "Cashless"), ("RB", "Reimbursement")], default="CL", max_length=2)),
                ("insurer", models.CharField(max_length=100)),
                ("tpa", models.CharField(blank=True, max_length=100)),
                ("policy_number", models.CharField(max_length=50)),
                ("member_id", models.CharField(blank=True, max_length=50)),
                ("policy_holder", models.CharField(blank=True, max_length=100)),
                ("relation", models.CharField(blank=True, max_length=20)),
                ("valid_till", models.DateField(blank=True, null=True)),
                ("pre_auth_number", models.CharField(blank=True, max_length=50)),
                ("pre_auth_status", models.CharField(choices=[("PN", "Pending"), ("AP", "Approved"), ("PA", "Partially approved"), ("RJ", "Rejected")], default="PN", max_length=2)),
                ("requested_amount", models.DecimalField(blank=True, decimal_places=2, max_digits=12, null=True)),
                ("approved_amount", models.DecimalField(blank=True, decimal_places=2, max_digits=12, null=True)),
                ("remarks", models.CharField(blank=True, max_length=255)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("admission", models.OneToOneField(on_delete=django.db.models.deletion.PROTECT, related_name="ad_insurance", to="ipd.admission")),
                ("recorded_by", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name="u_admission_insurances", to="hospital_setup.staffuser")),
            ],
            options={"db_table": "admission_insurance", "constraints": [
                models.CheckConstraint(check=models.Q(("requested_amount__isnull", True), ("requested_amount__gte", 0), _connector="OR"), name="admission_insurance_requested_not_negative"),
                models.CheckConstraint(check=models.Q(("approved_amount__isnull", True), ("approved_amount__gte", 0), _connector="OR"), name="admission_insurance_approved_not_negative"),
            ]},
        ),
        migrations.AddField(model_name="medicationorder", name="medicine_service", field=models.ForeignKey(
            blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="+", to="billing.billingservice")),
        migrations.AddField(model_name="medicineissue", name="medicine_service", field=models.ForeignKey(
            blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="+", to="billing.billingservice")),
        migrations.RunPython(repoint, migrations.RunPython.noop),
        migrations.RemoveField(model_name="medicationorder", name="medicine"),
        migrations.RemoveField(model_name="medicineissue", name="medicine"),
        migrations.RenameField(model_name="medicationorder", old_name="medicine_service", new_name="medicine"),
        migrations.RenameField(model_name="medicineissue", old_name="medicine_service", new_name="medicine"),
        migrations.AlterField(model_name="medicationorder", name="medicine", field=models.ForeignKey(
            blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="bs_medication_orders", to="billing.billingservice")),
        migrations.AlterField(model_name="medicineissue", name="medicine", field=models.ForeignKey(
            on_delete=django.db.models.deletion.PROTECT, related_name="bs_medicine_issues", to="billing.billingservice")),
    ]
