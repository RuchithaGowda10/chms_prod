from django.db import models
from apps.hospital_master.models import Hospital

def patient_photo_path(instance, filename):
    return f"patients/{instance.awpid}/photo/{filename}"


class Patient(models.Model):
    GENDER_CHOICES = [("M", "Male"), ("F", "Female"), ("O", "Other")]
    BLOOD_GROUP_CHOICES = [(g, g) for g in ("A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-")]
    CREATED_BY_PATIENT, CREATED_BY_HOSPITAL = "patient", "hospital"
    CREATED_BY_CHOICES = [(CREATED_BY_PATIENT, "Patient"), (CREATED_BY_HOSPITAL, "Hospital")]
    # Where the patient is in closing their account. Anything but "A" cannot sign in.
    ACCOUNT_ACTIVE, ACCOUNT_DELETE_REQUESTED, ACCOUNT_READY_FOR_VERIFICATION, ACCOUNT_VERIFIED, ACCOUNT_CLOSED = (
        "A", "DR", "RV", "VD", "CL")
    ACCOUNT_STATUS_CHOICES = [
        (ACCOUNT_ACTIVE, "Active"), (ACCOUNT_DELETE_REQUESTED, "Delete requested"), (ACCOUNT_READY_FOR_VERIFICATION, "Ready for verification"),
        (ACCOUNT_VERIFIED, "Verified"), (ACCOUNT_CLOSED, "Closed"),
    ]

    awpid               = models.CharField(max_length=30, unique=True)
    full_name           = models.CharField(max_length=100)
    date_of_birth       = models.DateField(null=True, blank=True)
    gender              = models.CharField(max_length=1, choices=GENDER_CHOICES, blank=True)
    mobile              = models.CharField(max_length=15, null=True, blank=True)
    guardian_mobile     = models.CharField(max_length=15, blank=True, null=True)
    is_dependent        = models.BooleanField(default=False)
    email               = models.EmailField(blank=True)
    blood_group         = models.CharField(max_length=3, choices=BLOOD_GROUP_CHOICES, blank=True)
    preferred_language  = models.CharField(max_length=10, default="en")
    password      = models.CharField(max_length=128, blank=True)
    photo         = models.ImageField(upload_to=patient_photo_path, blank=True, null=True)
    account_status      = models.CharField(max_length=2, choices=ACCOUNT_STATUS_CHOICES, default=ACCOUNT_ACTIVE)
    hospital_counts     = models.JSONField(default=list, blank=True)    # ids of the hospitals that hold this patient; how many is the length
    last_login    = models.DateTimeField(null=True, blank=True)
    emergency_contact_name    = models.CharField(max_length=100, blank=True)
    emergency_contact_phone    = models.CharField(max_length=15, blank=True)
    emergency_contact_relation = models.CharField(max_length=30, blank=True)
    alternate_mobile           = models.CharField(max_length=15, blank=True, default="")
    address_line1              = models.CharField(max_length=255, blank=True, default="")
    address_line2              = models.CharField(max_length=255, blank=True, default="")
    city                       = models.CharField(max_length=100, blank=True, default="")
    state                      = models.CharField(max_length=100, blank=True, default="")
    pincode                    = models.CharField(max_length=10, blank=True, default="")
    marital_status             = models.CharField(max_length=20, blank=True, default="")
    nationality                = models.CharField(max_length=50, blank=True, default="Indian")
    occupation                 = models.CharField(max_length=100, blank=True, default="")
    source_hospital    = models.ForeignKey(Hospital, null=True, blank=True, on_delete=models.SET_NULL, related_name="h_patients")
    created_by          = models.CharField(max_length=10, choices=CREATED_BY_CHOICES, default="patient")
    created_at          = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table  = "patient"
        constraints = [
            # A parent's number is shared with their children's accounts (is_dependent), so only the main accounts must differ.
            models.UniqueConstraint(fields=["mobile"], condition=models.Q(is_dependent=False, mobile__isnull=False) & ~models.Q(mobile=""),
                                    name="uniq_patient_mobile_main_account"),
        ]

    def __str__(self):
        return f"{self.full_name} ({self.awpid})"


class PatientDeletionRequest(models.Model):
    """A patient's request to close their account. The Atomwalk admin accepts it, then the nightly batch copies the patient's details to
    every hospital that holds them, checks the copies, and removes what the patient made. The patient row itself stays."""
    STATUS_PENDING_REVIEW, STATUS_ACCEPTED, STATUS_COMPLETED = "PR", "AC", "CO"
    STATUS_CHOICES = [(STATUS_PENDING_REVIEW, "Pending review"), (STATUS_ACCEPTED, "Accepted"), (STATUS_COMPLETED, "Completed")]

    patient             = models.ForeignKey(Patient, on_delete=models.PROTECT, related_name="p_deletion_requests")
    status              = models.CharField(max_length=2, choices=STATUS_CHOICES, default=STATUS_PENDING_REVIEW)
    requested_at        = models.DateTimeField(auto_now_add=True)
    reviewed_by_email   = models.EmailField(blank=True)
    reviewed_at         = models.DateTimeField(null=True, blank=True)
    hospital_ids_copied = models.JSONField(default=list, blank=True)    # hospitals whose copy is done, so a run that stops part way carries on
    closed_at           = models.DateTimeField(null=True, blank=True)
    last_error          = models.TextField(blank=True)

    class Meta:
        db_table  = "patient_deletion_request"
        ordering  = ["-requested_at"]
        constraints = [
            models.UniqueConstraint(fields=["patient"], condition=~models.Q(status="CO"), name="uniq_open_deletion_request_per_patient"),
            models.CheckConstraint(check=models.Q(status="PR") | models.Q(reviewed_at__isnull=False), name="deletion_request_decision_is_dated"),
            models.CheckConstraint(check=~models.Q(status="CO") | models.Q(closed_at__isnull=False), name="deletion_request_completed_is_dated"),
        ]

    def __str__(self):
        return f"{self.patient.awpid}: {self.status}"


class PatientLifecycleBatch(models.Model):
    """One nightly run of the batch that marks dormant hospital patients inactive and carries out account closures. Counts and
    per-hospital results are kept in `details`."""
    class Status(models.TextChoices):
        RUNNING = "RN", "Running"
        COMPLETED = "CO", "Completed"
        COMPLETED_WITH_ERRORS = "CE", "Completed with errors"
        FAILED = "FL", "Failed"

    status      = models.CharField(max_length=2, choices=Status.choices, default=Status.RUNNING)
    started_at  = models.DateTimeField(auto_now_add=True)
    finished_at = models.DateTimeField(null=True, blank=True)
    error_count = models.PositiveIntegerField(default=0)
    details     = models.JSONField(default=dict, blank=True)

    class Meta:
        db_table  = "patient_lifecycle_batch"
        ordering  = ["-started_at"]
        constraints = [
            models.UniqueConstraint(fields=["status"], condition=models.Q(status="RN"), name="only_one_lifecycle_batch_running"),      # the lock
            models.CheckConstraint(check=models.Q(status="RN") | models.Q(finished_at__isnull=False), name="lifecycle_batch_finished_is_dated"),
        ]

    def __str__(self):
        return f"Batch {self.pk}: {self.status}"

# not reviewed
class PatientRelationship(models.Model):
    REL_CHOICES = [
        ("child", "Child"), ("parent", "Parent"), ("spouse", "Spouse"),
        ("sibling", "Sibling"), ("ward", "Ward"), ("other", "Other"),
    ]
    dependent       = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_dependent")
    guardian        = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_guardian")
    relationship    = models.CharField(max_length=20, choices=REL_CHOICES, default="other")
    confirmed_by    = models.CharField(max_length=12, blank=True)        # how the guardian was confirmed: "code" (sent to them), "in_person" (at the desk), "app" (they added it themselves); blank for older links
    created_at      = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table  = "patient_relationship"
        constraints = [
            models.UniqueConstraint(fields=["dependent", "guardian"], name="uniq_relationship_dependent_guardian"),
            models.CheckConstraint(check=~models.Q(dependent=models.F("guardian")), name="relationship_not_self"),
        ]

    def __str__(self):
        return f"{self.guardian.awpid} -> {self.dependent.awpid} ({self.relationship})"


class PatientBooking(models.Model):
    STATUS_CHOICES = [
        ("scheduled", "Scheduled"), ("waiting", "Waiting"), ("vitals_done", "Vitals done"),
        ("in_progress", "In progress"), ("done", "Done"), ("cancelled", "Cancelled"), ("no_show", "No show"),
    ]
    booked_by       = models.ForeignKey(Patient, null=True, blank=True, on_delete=models.SET_NULL, related_name="p_bookings_made")
    patient         = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_bookings")
    hospital        = models.ForeignKey(Hospital, null=True, blank=True, on_delete=models.SET_NULL, related_name="h_bookings")
    appointment_id  = models.UUIDField()
    doctor_name     = models.CharField(max_length=100, blank=True)
    scheduled_date  = models.DateField()
    chief_complaint = models.TextField(blank=True)
    status          = models.CharField(max_length=15, choices=STATUS_CHOICES, default="scheduled")
    created_at      = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table  = "patient_booking"
        ordering  = ["-created_at"]
        constraints = [models.UniqueConstraint(fields=["hospital", "appointment_id"], name="uniq_booking_hospital_appointment")]

    def __str__(self):
        return f"Booking {self.pk} for patient {self.patient_id} on {self.scheduled_date} - {self.status}"


class RecurrenceFlag(models.Model):
    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_recurrence_flags")
    condition_group = models.CharField(max_length=40)
    label = models.CharField(max_length=255)
    triggered_on = models.DateField()
    rule = models.JSONField(default=dict)
    episodes_last_12m = models.PositiveIntegerField(default=0)
    clinical_hint = models.CharField(max_length=255, blank=True)
    acknowledged_by_id = models.IntegerField(null=True, blank=True)
    acknowledged_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "recurrence_flag"
        constraints = [models.UniqueConstraint(fields=["patient", "condition_group"], name="uniq_recurrence_per_patient_group")]

# not reviewed
class EmergencyAccessLog(models.Model):
    EVENT_GENERATED = "generated"
    EVENT_VIEWED    = "viewed"

    EVENT_PRIVACY   = "privacy"
    EVENT_CHOICES = [
        (EVENT_GENERATED, "QR code generated"),
        (EVENT_VIEWED,     "Summary viewed"),
        (EVENT_PRIVACY,    "Shared-records privacy changed"),
    ]

    patient    = models.ForeignKey(Patient, null=True, blank=True, on_delete=models.SET_NULL, related_name="p_emergency_access_logs")
    awpid      = models.CharField(max_length=30, blank=True)      # copied from the patient, so the entry still says who it was about
    event      = models.CharField(max_length=24, choices=EVENT_CHOICES)
    generated_by = models.ForeignKey(Patient, null=True, blank=True, on_delete=models.SET_NULL, related_name="p_generated_access_logs")
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table  = "emergency_access_log"
        ordering  = ["-created_at"]

    def save(self, *args, **kwargs):
        if self.patient_id and not self.awpid:
            self.awpid = self.patient.awpid
        super().save(*args, **kwargs)

# not reviewed
class RecordsShareRequest(models.Model):
    STATUS_PENDING  = "pending"
    STATUS_APPROVED = "approved"
    STATUS_DENIED   = "denied"
    STATUS_ENDED    = "ended"
    STATUS_EXPIRED  = "expired"
    STATUS_CHOICES = [
        (STATUS_PENDING,  "Waiting for patient"),
        (STATUS_APPROVED, "Approved"),
        (STATUS_DENIED,   "Denied by patient"),
        (STATUS_ENDED,    "Ended by patient"),
        (STATUS_EXPIRED,  "Expired"),
    ]

    WINDOW_HOURS = 2

    token       = models.CharField(max_length=32, unique=True)
    code        = models.CharField(max_length=8)
    requester_label = models.CharField(max_length=120, blank=True)
    opened_at   = models.DateTimeField(null=True, blank=True)
    device_hash = models.CharField(max_length=64, blank=True)
    pairing     = models.CharField(max_length=12, blank=True)
    patient     = models.ForeignKey(Patient, null=True, blank=True, on_delete=models.SET_NULL, related_name="p_records_share_requests")
    awpid       = models.CharField(max_length=30, blank=True)      # copied from the patient, so the record still says who it was about
    status      = models.CharField(max_length=12, choices=STATUS_CHOICES,
                                   default=STATUS_PENDING)
    created_at  = models.DateTimeField(auto_now_add=True)
    decided_at  = models.DateTimeField(null=True, blank=True)
    expires_at  = models.DateTimeField(null=True, blank=True)
    last_seen_at = models.DateTimeField(null=True, blank=True)
    created_ip  = models.GenericIPAddressField(null=True, blank=True)
    download_unlocked_ids = models.JSONField(default=list, blank=True)
    shown_private_ids = models.JSONField(default=list, blank=True)
    share_all   = models.BooleanField(default=False)
    pending_download_id = models.IntegerField(null=True, blank=True)
    code_attempts = models.PositiveSmallIntegerField(default=0)

    MAX_CODE_ATTEMPTS = 5

    PENDING_TTL_MINUTES = 20

    class Meta:
        db_table  = "records_share_request"
        ordering  = ["-created_at"]

    def save(self, *args, **kwargs):
        if self.patient_id and not self.awpid:
            self.awpid = self.patient.awpid
        super().save(*args, **kwargs)

# not reviewed
class RecordsPrivacy(models.Model):
    SECTIONS = ("summary", "vitals", "diagnoses", "vaccinations")

    patient           = models.OneToOneField(Patient, null=True, blank=True, on_delete=models.CASCADE, related_name="p_records_privacy")
    hide_all          = models.BooleanField(default=False)
    hidden_doc_ids    = models.JSONField(default=list, blank=True)
    hidden_categories = models.JSONField(default=list, blank=True)
    hidden_kinds      = models.JSONField(default=list, blank=True)
    hidden_sections   = models.JSONField(default=list, blank=True)
    updated_at        = models.DateTimeField(auto_now=True)
    created_at        = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table  = "records_privacy"


class PatientConsent(models.Model):
    """One choice a patient made about one optional use of their data. Never edited: a change (including withdrawing) is a new row, so the table is
    the history of what was agreed and when. A patient's current choice for a purpose is their newest row; no row means the purpose's default
    (see apps/patients/consent.py)."""
    patient        = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_consents")
    purpose        = models.CharField(max_length=30)
    granted        = models.BooleanField()
    notice_version = models.PositiveSmallIntegerField()       # the wording the patient saw
    changed_by     = models.CharField(max_length=30, blank=True)   # awpid of the account that made the change (a guardian, for a dependent)
    ip_address     = models.GenericIPAddressField(null=True, blank=True)
    signed_name    = models.CharField(max_length=100, blank=True)   # the name typed when signing (blank for a later change made with the switches)
    document_id    = models.BigIntegerField(null=True, blank=True)  # the signed PDF in the patient's reports (documents app; no FK, it imports this one)
    created_at     = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "patient_consent"
        ordering = ["-id"]
        indexes = [models.Index(fields=["patient", "purpose", "-id"], name="patient_consent_lookup_idx")]


class PatientRightsRequest(models.Model):
    """A written request from a patient about their data that no screen handles by itself: a complaint, naming someone to act for them, or another
    question. (Getting a copy, correcting a record, withdrawing a choice and closing the account have their own screens.) The platform administrator
    answers it from Data protection; the patient sees the answer in the app."""
    KIND_COMPLAINT, KIND_NOMINEE, KIND_OTHER = "complaint", "nominee", "other"
    KIND_CHOICES = [(KIND_COMPLAINT, "Complaint about my data"), (KIND_NOMINEE, "Name someone to act for me"), (KIND_OTHER, "Another question about my data")]
    STATUS_OPEN, STATUS_CLOSED = "OP", "CL"
    STATUS_CHOICES = [(STATUS_OPEN, "Open"), (STATUS_CLOSED, "Answered")]

    patient      = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_rights_requests")
    kind         = models.CharField(max_length=12, choices=KIND_CHOICES)
    message      = models.TextField(max_length=2000)
    created_by   = models.CharField(max_length=30, blank=True)         # awpid of the account that sent it (a guardian, for a dependent)
    status       = models.CharField(max_length=2, choices=STATUS_CHOICES, default=STATUS_OPEN)
    response     = models.TextField(blank=True)
    responded_at = models.DateTimeField(null=True, blank=True)
    created_at   = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "patient_rights_request"
        ordering = ["-id"]
