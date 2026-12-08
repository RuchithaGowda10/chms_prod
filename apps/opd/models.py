import uuid

from django.core.exceptions import ValidationError
from django.db import models, router, transaction
from django.utils import timezone
from django.utils.functional import cached_property
from apps.hospital_patients.models import HospitalPatient
from core.utils import new_pad_token
from apps.hospital_setup.models import BranchDepartment, StaffBranchAssignment, StaffUser, hospital_folder


class AppointmentType(models.Model):
    """The kinds of visit the hospital books (OPD, follow-up, emergency, ...): its own editable list, chosen when an appointment is made."""
    value        = models.CharField(max_length=20, unique=True)
    label        = models.CharField(max_length=50)
    is_active    = models.BooleanField(default=True)
    is_system    = models.BooleanField(default=False)
    sort_order   = models.PositiveSmallIntegerField(default=0)
    created_at   = models.DateTimeField(auto_now_add=True)
    updated_at   = models.DateTimeField(auto_now=True)

    class Meta:
        db_table  = "appointment_type"
        ordering  = ["sort_order", "label"]

    def __str__(self):
        return self.label


class Appointment(models.Model):
    STATUS_SCHEDULED    = "scheduled"
    STATUS_WAITING      = "waiting"
    STATUS_VITALS_DONE  = "vitals_done"
    STATUS_IN_PROGRESS  = "in_progress"
    STATUS_DONE         = "done"
    STATUS_CANCELLED    = "cancelled"
    STATUS_NO_SHOW      = "no_show"
    STATUS_LEFT         = "left"          # left without being seen
    STATUS_CHOICES = [
        (STATUS_SCHEDULED,   "Scheduled"),
        (STATUS_WAITING,     "Waiting"),
        (STATUS_VITALS_DONE, "Vitals Done"),
        (STATUS_IN_PROGRESS, "In Progress"),
        (STATUS_DONE,        "Done"),
        (STATUS_CANCELLED,   "Cancelled"),
        (STATUS_NO_SHOW,     "No Show"),
        (STATUS_LEFT,        "Left without being seen"),
    ]

    TYPE_OPD = "opd"
    TYPE_FOLLOWUP = "followup"
    TYPE_EMERGENCY = "emergency"
    TYPE_CHOICES = [(TYPE_OPD, "OPD"), (TYPE_FOLLOWUP, "Follow-up"), (TYPE_EMERGENCY, "Emergency")]

    PAYMENT_PAY_AT_DESK = "pay_at_desk"
    PAYMENT_PAY_ONLINE  = "pay_online"
    PAYMENT_PREFERENCE_CHOICES = [
        (PAYMENT_PAY_AT_DESK, "Pay at Front Desk"),
        (PAYMENT_PAY_ONLINE,  "Pay Online"),
    ]

    appointment_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    patient            = models.ForeignKey(HospitalPatient, on_delete=models.PROTECT, related_name="p_appointments")
    doctor             = models.ForeignKey(StaffUser, on_delete=models.PROTECT, related_name="u_appointments")
    # The place the visit happened and the queue it belongs to. Kept on the visit, not read from the doctor's current assignment, because the
    # doctor may later move or leave that department while the visit's place must not change; clean() checks the doctor worked there.
    branch_department  = models.ForeignKey(BranchDepartment, on_delete=models.PROTECT, related_name="bdp_appointments")
    appointment_type   = models.CharField(max_length=15, choices=TYPE_CHOICES, default=TYPE_OPD)
    status             = models.CharField(max_length=15, choices=STATUS_CHOICES, default=STATUS_SCHEDULED)
    scheduled_date     = models.DateField()
    scheduled_time     = models.TimeField(null=True, blank=True)
    token_number       = models.IntegerField(null=True, blank=True)
    room               = models.ForeignKey("hospital_setup.Room", on_delete=models.PROTECT, null=True, blank=True, related_name="r_appointments")
    started_at         = models.DateTimeField(null=True, blank=True)
    completed_at       = models.DateTimeField(null=True, blank=True)
    chief_complaint    = models.TextField(blank=True)
    notes              = models.TextField(blank=True)
    payment_preference = models.CharField(max_length=15, choices=PAYMENT_PREFERENCE_CHOICES, default=PAYMENT_PAY_AT_DESK)
    consultation_fee   = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)    # the doctor's fee when the visit was booked: the bill uses it even if the fee changes later
    booked_by_name     = models.CharField(max_length=100, blank=True)    # when someone else booked it for the patient (a relative): who, their phone and relation
    booked_by_phone    = models.CharField(max_length=20, blank=True)
    booked_by_relation = models.CharField(max_length=30, blank=True)
    intake             = models.JSONField(default=dict, blank=True)    # how the patient came in (opd.intake.clean_intake): triage, arrival, referral, follows_visit, payer, mlc, death
    created_at         = models.DateTimeField(auto_now_add=True)
    updated_at         = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "appointment"
        constraints = [
            models.UniqueConstraint(fields=["branch_department", "scheduled_date", "token_number"], condition=models.Q(token_number__isnull=False),
                                    name="uniq_appt_queue_token_per_dept_day"),
            models.CheckConstraint(check=models.Q(token_number__isnull=True) | models.Q(token_number__gt=0), name="appointment_token_positive"),
            models.CheckConstraint(check=~models.Q(status="done") | models.Q(completed_at__isnull=False), name="appointment_done_is_dated"),
        ]
        ordering = ["scheduled_date", "token_number"]

    def __str__(self):
        return f"Appt #{self.token_number} — {self.patient_id} ({self.status})"

    PLACE_FIELDS = ("doctor", "branch_department", "room")

    def clean(self, using=None):
        db = using or self._state.db
        place = self.branch_department
        works_here = models.Q(staff_id=self.doctor_id, branch_id=place.branch_id) & (
            models.Q(department_id=place.department_id) | models.Q(department__isnull=True, staff__department_id=place.department_id))
        if not StaffBranchAssignment.objects.using(db).filter(works_here).exists():
            raise ValidationError({"doctor": "The doctor does not work at this branch and department."})
        if self.room_id and self.room.branch_id != self.branch_department.branch_id:
            raise ValidationError({"room": "The room is at a different branch."})

    def save(self, *args, **kwargs):
        """The doctor, department and room are checked when the visit is made and when one of them changes; a status or time update is not rechecked."""
        using = kwargs.get("using") or self._state.db or router.db_for_write(type(self), instance=self)
        fields = kwargs.get("update_fields")
        if self._state.adding and self.consultation_fee is None and self.doctor_id:
            doctor = StaffUser.objects.using(using).filter(pk=self.doctor_id).first()
            if doctor is not None:
                fee = doctor.followup_fee if self.appointment_type == self.TYPE_FOLLOWUP and doctor.followup_fee is not None else doctor.consultation_fee
                self.consultation_fee = fee
        if self._state.adding:
            check = True
        elif fields is not None:
            check = any(f in self.PLACE_FIELDS or f in ("doctor_id", "branch_department_id", "room_id") for f in fields)
        else:
            stored = type(self).objects.using(using).filter(pk=self.pk).values("doctor_id", "branch_department_id", "room_id").first()
            check = stored is None or stored != {"doctor_id": self.doctor_id, "branch_department_id": self.branch_department_id, "room_id": self.room_id}
        if check:
            self.clean(using=using)
        super().save(*args, **kwargs)

    @classmethod
    def next_token(cls, branch_department_id, scheduled_date, using):
        """The next queue number for a department on a day. Locks the department row, so call it in the same transaction that creates the appointment."""
        with transaction.atomic(using=using):
            BranchDepartment.objects.using(using).select_for_update().get(pk=branch_department_id)
            last = cls.objects.using(using).filter(branch_department_id=branch_department_id, scheduled_date=scheduled_date) \
                              .aggregate(last=models.Max("token_number"))["last"]
            return (last or 0) + 1

    @cached_property
    def vitals(self):
        from apps.hospital_patients.vitals_service import visit_vitals
        return visit_vitals(self.pk, self._state.db)


class OPDEncounter(models.Model):
    STATUS_DRAFT = "draft"
    STATUS_SIGNED = "signed"
    STATUS_CHOICES = [
        (STATUS_DRAFT, "Draft"),
        (STATUS_SIGNED, "Signed"),
    ]

    opd_encounter_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    appointment                 = models.OneToOneField(Appointment, on_delete=models.PROTECT, related_name="a_encounter")
    status                      = models.CharField(max_length=10, choices=STATUS_CHOICES, default=STATUS_DRAFT)

    subjective                  = models.TextField(blank=True)
    objective                   = models.TextField(blank=True)
    assessment                  = models.TextField(blank=True)
    plan                        = models.TextField(blank=True)

    diagnoses                   = models.JSONField(default=list, blank=True)

    investigations              = models.TextField(blank=True)

    advice_to_patient           = models.TextField(blank=True)
    follow_up_in_days           = models.IntegerField(null=True, blank=True)

    followup_ask_nurse          = models.BooleanField(default=False)
    followup_nurse_note         = models.CharField(max_length=255, blank=True)
    followup_nurse_requested_at = models.DateTimeField(null=True, blank=True)
    followup_nurse_booked       = models.BooleanField(default=False)
    followup_nurse_booked_at    = models.DateTimeField(null=True, blank=True)

    referred_to                 = models.CharField(max_length=255, blank=True)
    referral_notes              = models.TextField(blank=True)

    signed_at                   = models.DateTimeField(null=True, blank=True)
    created_at                  = models.DateTimeField(auto_now_add=True)
    updated_at                  = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "opd_encounter"
        constraints = [
            models.CheckConstraint(check=~models.Q(status="signed") | models.Q(signed_at__isnull=False), name="encounter_signed_is_dated"),
            models.CheckConstraint(check=models.Q(follow_up_in_days__isnull=True) | models.Q(follow_up_in_days__gt=0), name="encounter_follow_up_positive"),
            models.CheckConstraint(check=models.Q(followup_nurse_booked=False) | models.Q(followup_ask_nurse=True), name="encounter_nurse_follow_up_was_asked"),
        ]
        ordering = ["-created_at"]

    def __str__(self):
        return f"Encounter {self.pk} [{self.status}]"

    def sign(self, using=None):
        db = using or self._state.db
        now = timezone.now()
        with transaction.atomic(using=db):
            self.status = self.STATUS_SIGNED
            self.signed_at = now
            self.appointment.status = Appointment.STATUS_DONE
            self.appointment.completed_at = now
            self.appointment.save(using=db, update_fields=["status", "completed_at"])
            self.save(using=db)


class Prescription(models.Model):
    STATUS_ACTIVE = "active"
    STATUS_EXPIRED = "expired"
    STATUS_CHOICES = [
        (STATUS_ACTIVE, "Active"),
        (STATUS_EXPIRED, "Expired"),
    ]

    FREQUENCY_CHOICES = [
        ("od", "Once Daily"),
        ("bd", "Twice Daily"),
        ("td", "Three Times Daily"),
        ("qid", "Four Times Daily"),
        ("sos", "As Needed"),
        ("stat", "Immediately"),
        ("nocte", "At Night"),
        ("mane", "In the Morning"),
    ]
    ROUTE_CHOICES = [
        ("oral", "Oral"),
        ("iv", "Intravenous"),
        ("im", "Intramuscular"),
        ("sc", "Subcutaneous"),
        ("topical", "Topical"),
        ("inhaled", "Inhaled"),
        ("rectal", "Rectal"),
        ("sublingual", "Sublingual"),
    ]

    opd_prescription_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    encounter          = models.OneToOneField(OPDEncounter, on_delete=models.PROTECT, related_name="e_prescription")
    status             = models.CharField(max_length=15, choices=STATUS_CHOICES, default=STATUS_ACTIVE)
    notes              = models.TextField(blank=True)
    rx_number          = models.CharField(max_length=30, unique=True, null=True, blank=True)
    created_at         = models.DateTimeField(auto_now_add=True)
    updated_at         = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "opd_prescription"
        ordering = ["-created_at"]

    def __str__(self):
        return f"Rx {self.rx_number or self.pk} — {self.status}"


class MedicineFields(models.Model):
    """The fields of one prescribed medicine, shared by an OPD prescription line and an inpatient medication order (no table of its own)."""
    drug_name    = models.CharField(max_length=255)
    generic_name = models.CharField(max_length=255, blank=True)
    dosage       = models.CharField(max_length=50)
    frequency    = models.CharField(max_length=10, choices=Prescription.FREQUENCY_CHOICES)
    route        = models.CharField(max_length=15, choices=Prescription.ROUTE_CHOICES, default="oral")
    instructions = models.TextField(blank=True)

    class Meta:
        abstract = True


class PrescriptionItem(MedicineFields):
    opd_prescription_item_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    prescription  = models.ForeignKey(Prescription, on_delete=models.CASCADE, related_name="rx_items")
    medicine      = models.ForeignKey("billing.BillingService", on_delete=models.SET_NULL, null=True, blank=True, related_name="bs_rx_items")    # a medicine from the price list (optional; drug_name is still filled)
    duration_days = models.IntegerField(null=True, blank=True)
    quantity      = models.IntegerField(null=True, blank=True)

    class Meta:
        db_table = "opd_prescription_item"
        constraints = [
            models.CheckConstraint(check=models.Q(quantity__isnull=True) | models.Q(quantity__gt=0), name="rx_item_quantity_positive"),
            models.CheckConstraint(check=models.Q(duration_days__isnull=True) | models.Q(duration_days__gt=0), name="rx_item_duration_positive"),
        ]

    def __str__(self):
        return f"{self.drug_name} {self.dosage} {self.frequency}"


def consult_note_path(instance, filename):
    return f"{hospital_folder(instance)}/patients/{instance.encounter.appointment.patient.uhid}/{instance.encounter.appointment_id}/{filename}"


# not reviewed
class ConsultSession(models.Model):
    """A doctor's handwritten-pad session for one encounter: the pages written, what was read from them, and the signed note. The patient and the
    doctor are those of the encounter's appointment. One encounter has one session and one QR; the pad is open while the encounter is a draft."""
    encounter       = models.OneToOneField(OPDEncounter, on_delete=models.CASCADE, related_name="e_consult_session")
    token           = models.CharField(max_length=64, unique=True, default=new_pad_token)
    rx_pages        = models.JSONField(default=list, blank=True)
    rx_recognised   = models.JSONField(null=True, blank=True)
    note_pages      = models.JSONField(default=list, blank=True)
    note_recognised = models.JSONField(null=True, blank=True)
    note_pdf        = models.FileField(upload_to=consult_note_path, blank=True)
    created_at      = models.DateTimeField(auto_now_add=True)
    updated_at      = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "consult_session"
        ordering = ["-created_at"]

    def __str__(self):
        return f"Consult session {self.pk} of encounter {self.encounter_id}"
