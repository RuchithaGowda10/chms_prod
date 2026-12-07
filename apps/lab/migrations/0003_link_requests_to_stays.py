"""Lab requests made from an inpatient stay's bill before the request kept its stay: link them to the stay (LabRequest.admission)."""
from django.db import migrations


def link(apps, schema_editor):
    LabRequest = apps.get_model("lab", "LabRequest")
    db = schema_editor.connection.alias
    for req in LabRequest.objects.using(db).filter(admission__isnull=True, invoice__admission__isnull=False).select_related("invoice"):
        LabRequest.objects.using(db).filter(pk=req.pk).update(admission_id=req.invoice.admission_id)


class Migration(migrations.Migration):
    dependencies = [("lab", "0002_labrequest_admission")]
    operations = [migrations.RunPython(link, migrations.RunPython.noop)]
