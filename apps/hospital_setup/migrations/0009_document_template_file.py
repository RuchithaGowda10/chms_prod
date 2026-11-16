"""A hospital's document template is a file in the bucket (a FileField), not text in the database."""
from django.core.files.base import ContentFile
from django.db import migrations, models

import apps.hospital_setup.models


def move_html_to_files(apps, schema_editor):
    """Each template already saved as text is written to the bucket as its own HTML file."""
    DocumentTemplate = apps.get_model("hospital_setup", "DocumentTemplate")
    alias = schema_editor.connection.alias
    for row in DocumentTemplate.objects.using(alias).all():
        if row.html:
            row.file.save(f"{row.document_type}.html", ContentFile(row.html.encode("utf-8")), save=False)
            row.save(using=alias, update_fields=["file"])


class Migration(migrations.Migration):

    dependencies = [
        ('hospital_setup', '0008_followup_free_days'),
    ]

    operations = [
        migrations.AddField(
            model_name='documenttemplate',
            name='file',
            field=models.FileField(default='', max_length=255, upload_to=apps.hospital_setup.models.document_template_path),
            preserve_default=False,
        ),
        migrations.RunPython(move_html_to_files, migrations.RunPython.noop),
        migrations.RemoveField(model_name='documenttemplate', name='html'),
    ]
