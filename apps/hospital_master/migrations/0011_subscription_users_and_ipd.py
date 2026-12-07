"""Plans go: a subscription now holds the number of staff logins and branches the hospital may use and whether IPD is included (with its beds).
Every feature flag and the plan name are dropped, since every feature is open to every hospital. An existing hospital keeps the room it had: its
users limit is its old doctors limit plus its old staff limit, its branches limit stays, and IPD starts switched off."""

from django.db import migrations, models


def to_users(apps, schema_editor):
    Subscription = apps.get_model("hospital_master", "Subscription")
    db = schema_editor.connection.alias
    for sub in Subscription.objects.using(db).all():
        doctors, staff = sub.max_doctors or 0, sub.max_staff or 0
        sub.max_users = (doctors + staff) if doctors and staff else 9999          # 0 used to mean "no limit"
        sub.max_branches = sub.max_branches or 999
        sub.save(using=db, update_fields=["max_users", "max_branches"])


def from_users(apps, schema_editor):
    Subscription = apps.get_model("hospital_master", "Subscription")
    db = schema_editor.connection.alias
    for sub in Subscription.objects.using(db).all():
        sub.max_doctors = sub.max_users // 2 or 1
        sub.max_staff = sub.max_users - sub.max_doctors or 1
        sub.save(using=db, update_fields=["max_doctors", "max_staff"])


class Migration(migrations.Migration):

    dependencies = [
        ("hospital_master", "0010_personal_data_breach"),
    ]

    operations = [
        migrations.AddField(model_name="subscription", name="max_users", field=models.PositiveIntegerField(default=5)),
        migrations.AddField(model_name="subscription", name="ipd_enabled", field=models.BooleanField(default=False)),
        migrations.AddField(model_name="subscription", name="max_beds", field=models.PositiveIntegerField(default=0)),
        migrations.RunPython(to_users, from_users),
        migrations.RemoveField(model_name="subscription", name="license_tier"),
        migrations.RemoveField(model_name="subscription", name="feat_whatsapp"),
        migrations.RemoveField(model_name="subscription", name="feat_multi_branch"),
        migrations.RemoveField(model_name="subscription", name="feat_ai_voice"),
        migrations.RemoveField(model_name="subscription", name="feat_patient_app"),
        migrations.RemoveField(model_name="subscription", name="feat_analytics"),
        migrations.RemoveField(model_name="subscription", name="feat_video"),
        migrations.RemoveField(model_name="subscription", name="feat_face_recog"),
        migrations.RemoveField(model_name="subscription", name="feat_custom_roles"),
        migrations.RemoveField(model_name="subscription", name="max_doctors"),
        migrations.RemoveField(model_name="subscription", name="max_staff"),
        migrations.AddConstraint(model_name="subscription",
                                 constraint=models.CheckConstraint(check=models.Q(max_users__gte=1), name="subscription_has_users")),
        migrations.AddConstraint(model_name="subscription",
                                 constraint=models.CheckConstraint(check=models.Q(max_branches__gte=1), name="subscription_has_branches")),
        migrations.AddConstraint(model_name="subscription",
                                 constraint=models.CheckConstraint(check=models.Q(ipd_enabled=True) | models.Q(max_beds=0),
                                                                   name="subscription_beds_need_ipd")),
        migrations.AlterField(model_name="hospitalauditlog", name="action",
                              field=models.CharField(choices=[("created", "Hospital Created"), ("tier_change", "Plan Change (before plans were removed)"),
                                                              ("limits_change", "Users, Branches or Beds Change"), ("ipd_change", "IPD Switched On/Off"),
                                                              ("status_change", "Subscription Status Change"), ("active_change", "Active/Suspended Toggle"),
                                                              ("code_change", "Hospital Code Change")], max_length=20)),
    ]
