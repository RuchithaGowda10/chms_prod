# Contents, in the order they appear:
#   1. Patient             HospitalPatient (the hospital's own row for a patient)
#   2. Visit record        Vitals
#   3. Events, documents   HospitalEvent, HospitalDocument (an event is what happened; its documents are the files about it)

from django.db import models
from django.utils import timezone
from apps.hospital_setup.models import BranchDepartment, StaffUser, hospital_folder
from apps.hospital_setup.vitals_config import VitalsReadings

# ────────────────────────────────────────────────────────────────────────────
# PATIENT
# What this hospital keeps about a patient. Who the patient is (name, birth date, contact) is read from the shared record by get_patient_details().
# Everything else in this app and in opd, billing and hospital_setup points at this row as `patient`.
# ────────────────────────────────────────────────────────────────────────────

class HospitalPatient(models.Model):
    ACTIVITY_ACTIVE, ACTIVITY_INACTIVE = "A", "NA"
    ACTIVITY_STATUS_CHOICES = [(ACTIVITY_ACTIVE, "Active"), (ACTIVITY_INACTIVE, "Inactive")]

    uhid          = models.CharField(max_length=30, unique=True)
    awpid         = models.CharField(max_length=30, unique=True)
    is_active     = models.BooleanField(default=True)
    activity_status = models.CharField(max_length=2, choices=ACTIVITY_STATUS_CHOICES, default=ACTIVITY_ACTIVE)    # A active, NA not active: no visit for the hospital's set number of months
    last_activity_on = models.DateField(null=True, blank=True)    # newest visit, invoice or event; set by the nightly batch and when front desk reactivates
    patient_identity_snapshot = models.JSONField(null=True, blank=True)    # name, birth date, gender, mobile: copied here when the patient closes their account
    created_by    = models.ForeignKey(StaffUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="u_patients_registered")
    updated_by    = models.ForeignKey(StaffUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="u_patients_updated")
    registered_at = models.DateTimeField(auto_now_add=True)
    updated_at    = models.DateTimeField(auto_now=True)

    class Meta:
        db_table  = "hospital_patients"

    def __str__(self):
        return f"{self.uhid} ({self.awpid})"

    def get_patient_details(self, batch=()):
        from apps.patients.services import load_patient_details
        load_patient_details([self, *batch])
        return self.__dict__["_patient_details"]


# ────────────────────────────────────────────────────────────────────────────
# VISIT RECORD
# Readings taken at a visit (OP: one row per visit, updated on a re-save) or during an inpatient stay (IP: a new row each time; comes with IPD).
# The patient is kept on the row so a patient's readings over time are one query.
# ────────────────────────────────────────────────────────────────────────────

class Vitals(VitalsReadings, models.Model):
    """One set of readings, all in `values` ({code: {"v": value, "unit": ..., "label": ...}}). VitalsReadings (apps/hospital_setup/vitals_config.py)
    lets code read the standard ones as vitals.weight_kg etc. and the department's own ones as vitals.extra_values."""
    VISIT_OP, VISIT_IP = "OP", "IP"
    VISIT_CHOICES = [(VISIT_OP, "Outpatient"), (VISIT_IP, "Inpatient")]
    STATUS_VALID, STATUS_ENTERED_IN_ERROR = "OK", "EE"
    STATUS_CHOICES = [(STATUS_VALID, "Valid"), (STATUS_ENTERED_IN_ERROR, "Entered in error")]

    visit_type  = models.CharField(max_length=2, choices=VISIT_CHOICES, default=VISIT_OP)
    appointment = models.ForeignKey("opd.Appointment", on_delete=models.PROTECT, null=True, blank=True, related_name="a_vitals")    # the visit, when OP
    admission   = models.ForeignKey("ipd.Admission", on_delete=models.PROTECT, null=True, blank=True, related_name="ad_vitals")    # the stay, when IP
    patient     = models.ForeignKey(HospitalPatient, on_delete=models.PROTECT, related_name="p_vitals")
    recorded_by = models.ForeignKey(StaffUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="u_vitals_recorded")
    recorded_at = models.DateTimeField(default=timezone.now, blank=True)
    values      = models.JSONField(default=dict, blank=True)
    nurse_notes = models.TextField(blank=True)
    status      = models.CharField(max_length=2, choices=STATUS_CHOICES, default=STATUS_VALID)    # never edited or deleted: a wrong reading is marked EE
    error_reason = models.CharField(max_length=255, blank=True)
    updated_at  = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "hospital_vitals"
        constraints = [
            models.CheckConstraint(check=~models.Q(visit_type="OP") | models.Q(appointment__isnull=False), name="vitals_op_has_visit"),
            models.CheckConstraint(check=~models.Q(visit_type="IP") | models.Q(admission__isnull=False, appointment__isnull=True), name="vitals_ip_has_stay"),
            models.CheckConstraint(check=~models.Q(status="EE") | ~models.Q(error_reason=""), name="vitals_error_has_reason"),
        ]
        indexes = [models.Index(fields=["patient", "recorded_at"], name="vitals_patient_time_idx")]
        ordering = ["-recorded_at"]

    def __str__(self):
        return f"Vitals {self.visit_type} of patient {self.patient_id} at {self.recorded_at:%Y-%m-%d %H:%M}"

    def save(self, *args, **kwargs):
        """The patient comes from the visit when it is not given (every OP save path, and seed files written before the column existed)."""
        if self.patient_id is None and self.appointment_id:
            self.patient_id = self.appointment.patient_id
        super().save(*args, **kwargs)


# ────────────────────────────────────────────────────────────────────────────
# EVENTS AND DOCUMENTS
# An event is one thing that happened to a patient at a branch department (a registration, a visit, a bill ...). It can have any number of
# documents, and a document exists only as part of an event, so the patient is read from the event.
# ────────────────────────────────────────────────────────────────────────────

class HospitalEvent(models.Model):
    TYPE_REGISTRATION = "registration"
    TYPE_APPOINTMENT  = "appointment"
    TYPE_VITALS       = "vitals"
    TYPE_CONSULTATION = "consultation"
    TYPE_PRESCRIPTION = "prescription"
    TYPE_LAB          = "lab"
    TYPE_BILLING      = "billing"
    TYPE_ADMISSION    = "admission"
    TYPE_TRANSFER     = "transfer"          # IPD: moved to another bed or department
    TYPE_DISCHARGE    = "discharge"         # IPD: the stay ended
    TYPE_PROCEDURE    = "procedure"         # a procedure or surgery, OP or IP
    TYPE_CHOICES = [
        (TYPE_REGISTRATION, "Registration"),
        (TYPE_APPOINTMENT,  "Appointment"),
        (TYPE_VITALS,       "Vitals"),
        (TYPE_CONSULTATION, "Consultation"),
        (TYPE_PRESCRIPTION, "Prescription"),
        (TYPE_LAB,          "Lab"),
        (TYPE_BILLING,      "Billing"),
        (TYPE_ADMISSION,    "Admission"),
        (TYPE_TRANSFER,     "Transfer"),
        (TYPE_DISCHARGE,    "Discharge"),
        (TYPE_PROCEDURE,    "Procedure"),
    ]

    patient           = models.ForeignKey(HospitalPatient, on_delete=models.PROTECT, related_name="p_events")
    event_type        = models.CharField(max_length=20, choices=TYPE_CHOICES)
    is_active         = models.BooleanField(default=True)
    branch_department = models.ForeignKey(BranchDepartment, on_delete=models.PROTECT, null=True, blank=True, related_name="bdp_events")
    created_by        = models.ForeignKey(StaffUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="u_events_created")
    created_at        = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "hospital_event"
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.patient_id} {self.event_type} {self.created_at:%Y-%m-%d}"


def hospital_document_path(instance, filename):
    """hospital/<hospital database>/patients/<uhid>/<event>/<file>: the hospital's folder in the bucket, then the patient (by the hospital's own UHID)."""
    return f"{hospital_folder(instance)}/patients/{instance.event.patient.uhid}/{instance.event_id}/{filename}"


class HospitalDocument(models.Model):
    event      = models.ForeignKey(HospitalEvent, on_delete=models.PROTECT, related_name="ev_documents")
    file       = models.FileField(upload_to=hospital_document_path, max_length=255, blank=True)    # hospital/<db>/patients/<uhid>/<folder>/<file>: over 100 for longer names
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "hospital_document"
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.file.name or self.pk} (event {self.event_id})"
