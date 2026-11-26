import uuid

from django.contrib.auth.models import User
from django.db import models


def get_hospital_logo_path(instance, filename):
    return f"hospitals/{instance.hospital.hospital_code}/logo/{filename}"


class Hospital(models.Model):
    hospital_code = models.CharField(max_length=20, unique=True)
    name        = models.CharField(max_length=200)
    db_name     = models.CharField(max_length=100, unique=True)
    city        = models.CharField(max_length=100, blank=True)
    state       = models.CharField(max_length=100, blank=True)
    gstin       = models.CharField(max_length=20,  blank=True)
    is_active   = models.BooleanField(default=True)
    created_at  = models.DateTimeField(auto_now_add=True)
    updated_at  = models.DateTimeField(auto_now=True)

    class Meta:
        db_table  = "hospitals"

    def __str__(self):
        return f"{self.name} ({self.hospital_code})"


class HospitalParameters(models.Model):
    FEE_OWNERSHIP_DOCTOR   = "doctor"
    FEE_OWNERSHIP_HOSPITAL = "hospital"
    FEE_OWNERSHIP_CHOICES  = [
        (FEE_OWNERSHIP_DOCTOR,   "Doctor self-configures"),
        (FEE_OWNERSHIP_HOSPITAL, "Hospital controls"),
    ]

    hospital                 = models.OneToOneField(Hospital, on_delete=models.CASCADE, related_name="h_parameters")
    accreditations           = models.CharField(max_length=300, blank=True)
    about                    = models.TextField(blank=True)
    latitude                 = models.FloatField(null=True, blank=True)
    longitude                = models.FloatField(null=True, blank=True)
    logo                     = models.ImageField(upload_to=get_hospital_logo_path, blank=True, null=True)
    fee_ownership            = models.CharField(max_length=10, choices=FEE_OWNERSHIP_CHOICES, default=FEE_OWNERSHIP_DOCTOR)
    default_tax_rate         = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    db_login                 = models.CharField(max_length=63, blank=True)    # the hospital's own database login, once its admin has set a password (empty: the shared system login is used)
    db_password_enc          = models.TextField(blank=True)    # that login's password, encrypted (apps/hospital_master/db_access.py); never sent to any screen
    db_password_set_at       = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table  = "hospital_parameters"

class UserSession(models.Model):
    """One sign-in on one device, for any kind of account (staff, patient, platform). The refresh token carries this row's id (`sid`); logging out or reusing an old
    refresh token ends the row. Access tokens are checked locally and need no lookup here."""
    REVOKED_LOGOUT = "LO"
    REVOKED_ALL    = "LA"
    REVOKED_REUSE  = "RU"
    REVOKED_REASONS = [(REVOKED_LOGOUT, "Logged out"), (REVOKED_ALL, "Logged out everywhere"), (REVOKED_REUSE, "Old refresh token reused")]
    ACCOUNT_TYPES = [("ST", "Staff"), ("PT", "Patient"), ("PL", "Platform")]

    session_id     = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    account_type   = models.CharField(max_length=2, choices=ACCOUNT_TYPES)
    account_id     = models.CharField(max_length=64)
    refresh_jti    = models.CharField(max_length=32)
    prev_jti       = models.CharField(max_length=32, blank=True)
    rotated_at     = models.DateTimeField(null=True, blank=True)
    created_at     = models.DateTimeField(auto_now_add=True)
    revoked_at     = models.DateTimeField(null=True, blank=True)
    revoked_reason = models.CharField(max_length=2, choices=REVOKED_REASONS, blank=True)

    class Meta:
        db_table = "user_session"
        indexes = [models.Index(fields=["account_type", "account_id"], name="user_session_account_idx")]


# not reviewed
class Subscription(models.Model):
    TIER_CHOICES = [
        ("starter",    "Starter"),
        ("growth",     "Growth"),
        ("pro",        "Pro"),
        ("enterprise", "Enterprise"),
    ]

    STATUS_CHOICES = [
        ("trial",     "Trial"),
        ("active",    "Active"),
        ("grace",     "Grace Period"),
        ("read_only", "Read Only"),
        ("frozen",    "Frozen"),
        ("suspended", "Suspended"),
    ]

    hospital           = models.OneToOneField(Hospital, on_delete=models.PROTECT,
                                            related_name="h_subscription")
    license_tier     = models.CharField(max_length=20, choices=TIER_CHOICES,
                                        default="starter")
    status           = models.CharField(max_length=20, choices=STATUS_CHOICES,
                                        default="trial")
    feat_whatsapp     = models.BooleanField(default=False)
    feat_multi_branch = models.BooleanField(default=False)
    feat_ai_voice     = models.BooleanField(default=False)
    feat_patient_app  = models.BooleanField(default=False)
    feat_analytics    = models.BooleanField(default=False)
    feat_video        = models.BooleanField(default=False)
    feat_face_recog   = models.BooleanField(default=False)

    feat_custom_roles = models.BooleanField(default=False)

    max_doctors       = models.PositiveIntegerField(default=3)
    max_branches      = models.PositiveIntegerField(default=1)
    max_staff         = models.PositiveIntegerField(default=5)

    created_at  = models.DateTimeField(auto_now_add=True)
    updated_at  = models.DateTimeField(auto_now=True)

    class Meta:
        db_table  = "subscription"

# not reviewed
class HospitalAuditLog(models.Model):
    ACTION_CHOICES = [
        ("created",          "Hospital Created"),
        ("tier_change",      "Tier Change"),
        ("status_change",    "Subscription Status Change"),
        ("active_change",    "Active/Suspended Toggle"),
        ("code_change",      "Hospital Code Change"),
    ]

    hospital       = models.ForeignKey(Hospital, null=True, blank=True, on_delete=models.SET_NULL, related_name="h_audit_logs")
    action       = models.CharField(max_length=20, choices=ACTION_CHOICES)
    actor_email  = models.CharField(max_length=255, blank=True)
    before_value = models.CharField(max_length=100, blank=True)
    after_value  = models.CharField(max_length=100, blank=True)
    created_at   = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table  = "hospital_audit_log"
        ordering  = ["-created_at"]


class GlobalStaffUserIndexCatalog(models.Model):
    mobile         = models.CharField(max_length=15, unique=True)
    email          = models.EmailField(max_length=254, unique=True, null=True, blank=True)
    hospital       = models.ForeignKey(Hospital, on_delete=models.CASCADE, related_name="h_staff_index")
    user           = models.ForeignKey(User, on_delete=models.CASCADE, related_name="staff_index_entries")
    is_doctor      = models.BooleanField(default=False)
    doctor_details = models.JSONField(default=dict, blank=True)
    created_at     = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "global_staff_user_index_catalog"
        constraints = [models.UniqueConstraint(fields=["user"], name="uniq_global_staff_user")]

    def __str__(self):
        return f"{self.mobile} -> {self.hospital_id}"


# not reviewed
class Schedule(models.Model):
    KIND_VACCINATION = "vaccination"
    KIND_CHOICES = [(KIND_VACCINATION, "Vaccination")]

    kind           = models.CharField(max_length=15, choices=KIND_CHOICES)
    name           = models.CharField(max_length=200)
    description    = models.TextField(blank=True)
    owner_hospital = models.ForeignKey(Hospital, null=True, blank=True, on_delete=models.CASCADE, related_name="h_schedules")
    is_template    = models.BooleanField(default=False)
    active         = models.BooleanField(default=True)
    created_at     = models.DateTimeField(auto_now_add=True)
    updated_at     = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "immunization_schedules"

    def __str__(self):
        return f"{self.name} ({self.kind})"


# not reviewed
class ScheduleRule(models.Model):
    schedule        = models.ForeignKey(Schedule, on_delete=models.CASCADE, related_name="s_rules")
    item            = models.CharField(max_length=200)
    dose_number     = models.PositiveSmallIntegerField(default=1)
    scheduled_label = models.CharField(max_length=50)
    min_age_days    = models.PositiveIntegerField()
    max_age_days    = models.PositiveIntegerField(null=True, blank=True)
    mandatory       = models.BooleanField(default=True)
    sort_order      = models.PositiveIntegerField(default=0)

    class Meta:
        db_table = "immunization_schedule_rules"
        ordering = ["sort_order"]
        constraints = [
            models.UniqueConstraint(fields=["schedule", "item", "dose_number"], name="uniq_schedule_rule_item_dose"),
            models.CheckConstraint(check=models.Q(max_age_days__isnull=True) | models.Q(max_age_days__gte=models.F("min_age_days")), name="schedule_rule_age_range"),
        ]

    def __str__(self):
        return f"{self.item} dose {self.dose_number} ({self.scheduled_label})"


class PlatformSetting(models.Model):
    """A setting the platform administrator keeps for the whole platform, not for one hospital (one row per name). The privacy contact patients are
    shown is the first; read and written through apps/hospital_master/platform_settings.py."""
    key        = models.CharField(max_length=50, unique=True)
    value      = models.JSONField(default=dict, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "platform_setting"

    def __str__(self):
        return self.key


class PersonalDataBreach(models.Model):
    """A personal data breach the platform has recorded (DPDP Act section 8(6)): what happened, when it was found, and when the Data Protection Board and the
    affected patients were told. The Board is told straight away and sent a detailed report afterwards; the deadline shown in the app is a reminder of the
    Rules' time limit, to be confirmed with counsel."""
    STATUS_OPEN, STATUS_CLOSED = "OP", "CL"
    STATUS_CHOICES = [(STATUS_OPEN, "Open"), (STATUS_CLOSED, "Closed")]

    title               = models.CharField(max_length=150)
    description         = models.TextField()                                   # what happened, how it was found, what was done about it
    data_involved       = models.TextField(blank=True)                         # the kinds of personal data
    hospital            = models.ForeignKey(Hospital, null=True, blank=True, on_delete=models.SET_NULL, related_name="h_breaches")   # empty: more than one hospital or the platform
    patients_affected   = models.PositiveIntegerField(null=True, blank=True)
    discovered_at       = models.DateTimeField()
    board_told_at       = models.DateTimeField(null=True, blank=True)          # first intimation to the Board
    board_report_at     = models.DateTimeField(null=True, blank=True)          # the detailed report to the Board
    patients_told_at    = models.DateTimeField(null=True, blank=True)
    status              = models.CharField(max_length=2, choices=STATUS_CHOICES, default=STATUS_OPEN)
    created_at          = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "personal_data_breach"
        ordering = ["-discovered_at"]

    def __str__(self):
        return self.title
