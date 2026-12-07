"""Vitals rows get an OP / IP identifier, the patient they belong to, and an entered-in-error status; a visit's link stops being one-to-one so a later
reading can be added. Every existing row is a visit's readings: it becomes OP and takes its patient from the visit."""

from django.db import migrations, models
import django.db.models.deletion


def fill_patient(apps, schema_editor):
    Vitals = apps.get_model("hospital_patients", "Vitals")
    db = schema_editor.connection.alias
    for row in Vitals.objects.using(db).select_related("appointment").filter(patient__isnull=True):
        row.patient_id = row.appointment.patient_id
        row.save(using=db, update_fields=["patient"])


class Migration(migrations.Migration):

    dependencies = [
        ("hospital_patients", "0004_vitals_values"),
        ("opd", "0001_initial"),
    ]

    operations = [
        migrations.AddField(model_name="vitals", name="visit_type",
                            field=models.CharField(choices=[("OP", "Outpatient"), ("IP", "Inpatient")], default="OP", max_length=2)),
        migrations.AddField(model_name="vitals", name="status",
                            field=models.CharField(choices=[("OK", "Valid"), ("EE", "Entered in error")], default="OK", max_length=2)),
        migrations.AddField(model_name="vitals", name="void_reason", field=models.CharField(blank=True, max_length=255)),
        migrations.AddField(model_name="vitals", name="patient",
                            field=models.ForeignKey(null=True, on_delete=django.db.models.deletion.PROTECT, related_name="p_vitals",
                                                    to="hospital_patients.hospitalpatient")),
        migrations.RunPython(fill_patient, migrations.RunPython.noop),
        migrations.AlterField(model_name="vitals", name="patient",
                              field=models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="p_vitals",
                                                      to="hospital_patients.hospitalpatient")),
        migrations.AlterField(model_name="vitals", name="appointment",
                              field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT, related_name="a_vitals",
                                                      to="opd.appointment")),
        migrations.AddConstraint(model_name="vitals",
                                 constraint=models.CheckConstraint(check=~models.Q(visit_type="OP") | models.Q(appointment__isnull=False),
                                                                   name="vitals_op_has_visit")),
        migrations.AddConstraint(model_name="vitals",
                                 constraint=models.CheckConstraint(check=~models.Q(status="EE") | ~models.Q(void_reason=""),
                                                                   name="vitals_void_has_reason")),
        migrations.AddIndex(model_name="vitals", index=models.Index(fields=["patient", "recorded_at"], name="vitals_patient_time_idx")),
    ]
