from django.db import migrations, models


class Migration(migrations.Migration):
    """Vitals.void_reason is renamed error_reason (why a reading was marked entered in error); the data is kept."""

    dependencies = [
        ('hospital_patients', '0007_vitals_admission_vitals_vitals_ip_has_stay'),
    ]

    operations = [
        migrations.RemoveConstraint(model_name='vitals', name='vitals_void_has_reason'),
        migrations.RenameField(model_name='vitals', old_name='void_reason', new_name='error_reason'),
        migrations.AddConstraint(
            model_name='vitals',
            constraint=models.CheckConstraint(check=models.Q(('status', 'EE'), _negated=True) | models.Q(('error_reason', ''), _negated=True),
                                              name='vitals_error_has_reason'),
        ),
    ]
