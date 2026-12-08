"""Hospital database: inpatient stays (IPD), used only when the hospital's licence includes IPD. It holds the stay itself, its bed and department moves,
the doctors' and nurses' notes and handovers, the medicine orders with their doses (the medicine chart) and the units issued (what is charged),
procedures and surgeries (OP or IP), and the discharge summary.

The beds, the medicine catalogue and the per-room-type bed price are hospital setup (hospital_setup.Bed, the price list's medicines (BillingService with a form), RoomType.bed_charge); the hospital's IPD
rules (bed-day, deposits, dose times, pre-op checklist) are HospitalParameters.ipd_settings; the dropdown lists (admission type and source, cancel and dose
skip reasons) are OptionList. A bed is occupied or held while an open admission points at it (Bed.status only says whether it can be used); who pays is
on the invoice, not the stay. Medicines are charged per issue: a MedicineIssue row becomes one bill line.

One-line docstring and __str__ on every model; created_at / updated_at on records that change; every foreign key has on_delete and related_name. Reverse names
start with the first letters of the model they point at, as in the other apps: p_ HospitalPatient, u_ StaffUser, a_ Appointment, bdp_ BranchDepartment,
r_ Room, bd_ Bed, bs_ BillingService, ad_ Admission, imo_ MedicationOrder. Deliberate exceptions: UUID primary keys; PROTECT
on patient, stay and author links so clinical records are never deleted; AdmissionMovement has no created_at or updated_at (moved_at is its time, and it is
never edited); notes, movements, doses and issues are never deleted, a note is marked entered in error (EE) instead. admission_number comes from the counter
(NextNumber entity "admission", prefix "IP-").

Nothing is stored twice: whether a stay has a bed is Admission.bed, whether a summary is signed is signed_at, whether a procedure is OP or IP is which of
appointment / admission is set (its patient comes from that), and a bill line points back at what it charges through InvoiceItem.source
("issue:<issue id>", "procedure:<procedure id>")."""
import uuid

from django.db import models
from django.utils import timezone

from apps.billing.models import BillingService
from apps.hospital_patients.models import HospitalPatient
from apps.hospital_setup.models import Bed, BranchDepartment, Room, StaffUser
from apps.opd.models import Appointment, MedicineFields


class Admission(models.Model):
    """One hospital stay, from the doctor's request to discharge. The department is the one that owns the patient now; the bed is where they lie now."""
    STATUS_REQUESTED, STATUS_ADMITTED, STATUS_DISCHARGING, STATUS_DISCHARGED, STATUS_CANCELLED = "RQ", "AD", "DI", "DC", "CN"
    STATUS_ASKED = "AQ"         # the front desk asked a doctor to admit an emergency arrival; the doctor completes it into a request (RQ)
    STATUS_CHOICES = [
        (STATUS_ASKED, "Asked of doctor"), (STATUS_REQUESTED, "Requested"), (STATUS_ADMITTED, "Admitted"), (STATUS_DISCHARGING, "Discharge started"),
        (STATUS_DISCHARGED, "Discharged"), (STATUS_CANCELLED, "Cancelled"),
    ]    # admitted and waiting for a bed is AD with no bed
    DISCHARGE_NORMAL, DISCHARGE_LAMA, DISCHARGE_DAMA, DISCHARGE_TRANSFER, DISCHARGE_DEATH = "NR", "LA", "DA", "TR", "EX"
    DISCHARGE_CHOICES = [
        (DISCHARGE_NORMAL, "Normal"), (DISCHARGE_LAMA, "Left against medical advice"), (DISCHARGE_DAMA, "Discharged against medical advice"),
        (DISCHARGE_TRANSFER, "Transferred out"), (DISCHARGE_DEATH, "Death"),
    ]

    admission_id       = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    admission_number   = models.CharField(max_length=30, unique=True, null=True, blank=True)    # set when the front desk admits (counter "admission")
    patient            = models.ForeignKey(HospitalPatient, on_delete=models.PROTECT, null=True, blank=True, related_name="p_admissions")    # empty only on an emergency request for someone not yet registered
    details            = models.JSONField(default=dict, blank=True)     # what else is known of the stay (ipd.details.clean_details): planned date, care level, isolation, maternity, MLC, custody, attendants, consent exception, births, ...
    new_patient        = models.JSONField(default=dict, blank=True)     # that emergency request's patient as the doctor gave it {full_name, gender, age_years, mobile}; kept after the desk registers them
    branch_department  = models.ForeignKey(BranchDepartment, on_delete=models.PROTECT, related_name="bdp_admissions")    # changes on a department transfer
    requested_by       = models.ForeignKey(StaffUser, on_delete=models.PROTECT, related_name="u_admissions_requested")   # the doctor who asked for the admission
    attending_doctor   = models.ForeignKey(StaffUser, on_delete=models.PROTECT, related_name="u_admissions_attending")   # the doctor responsible now
    registered_by      = models.ForeignKey(StaffUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="u_admissions_registered")    # the front desk user who admitted
    source_appointment = models.ForeignKey(Appointment, on_delete=models.SET_NULL, null=True, blank=True, related_name="a_admissions")    # the OPD visit it came from
    admission_type     = models.CharField(max_length=20)                # OptionList "admission_type": planned, emergency, day care, ...
    admission_source   = models.CharField(max_length=20)                # OptionList "admission_source": opd, emergency, referral, transfer, ...
    status             = models.CharField(max_length=2, choices=STATUS_CHOICES, default=STATUS_REQUESTED, db_index=True)
    reason             = models.TextField()
    referral           = models.JSONField(default=dict, blank=True)     # {doctor, facility, ambulance, accepted_by, accepted_at} for an outside referral
    is_mlc             = models.BooleanField(default=False)             # medico-legal case
    bed                = models.OneToOneField(Bed, on_delete=models.SET_NULL, null=True, blank=True, related_name="bd_admission")    # where the patient lies now, or the bed held for them (AD); cleared at discharge, so a bed has one stay
    attendant_name     = models.CharField(max_length=100, blank=True)  # the person staying with the patient
    attendant_phone    = models.CharField(max_length=20, blank=True)
    expected_discharge_date = models.DateField(null=True, blank=True)
    admitted_at        = models.DateTimeField(null=True, blank=True)
    discharged_at      = models.DateTimeField(null=True, blank=True)
    discharge_type     = models.CharField(max_length=2, choices=DISCHARGE_CHOICES, blank=True)
    previous_admission = models.ForeignKey("self", on_delete=models.SET_NULL, null=True, blank=True, related_name="ad_readmissions")    # the stay this re-admits (ipd_settings readmission_days)
    cancel_reason      = models.CharField(max_length=20, blank=True)     # OptionList "admission_cancel"
    cancel_note        = models.CharField(max_length=255, blank=True)    # anything the reason list does not say
    created_at         = models.DateTimeField(auto_now_add=True)       # when the doctor requested it
    updated_at         = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "admission"
        constraints = [
            models.CheckConstraint(check=~models.Q(status__in=["AD", "DI", "DC"]) | models.Q(admitted_at__isnull=False), name="admission_admitted_is_dated"),
            models.CheckConstraint(check=~models.Q(status="DC") | models.Q(discharged_at__isnull=False), name="admission_discharged_is_dated"),
            models.CheckConstraint(check=models.Q(admission_source="opd", source_appointment__isnull=False) | ~models.Q(admission_source="opd"),
                                   name="admission_opd_source_has_visit"),
            # a patient has at most one open stay (requested, admitted or discharging), even when two requests arrive at once
            models.UniqueConstraint(fields=["patient"], condition=models.Q(status__in=["AQ", "RQ", "AD", "DI"]), name="uniq_admission_open_per_patient"),
            # only a request (or a cancelled one) may wait without a registered patient
            models.CheckConstraint(check=models.Q(patient__isnull=False) | models.Q(status__in=["AQ", "RQ", "CN"]), name="admission_in_hospital_has_patient"),
        ]
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.admission_number or 'Requested'} — {self.patient_id} ({self.status})"


class AdmissionInsurance(models.Model):
    """The insurance a stay is admitted under: the policy, the TPA and the pre-authorisation. A stay without insurance has no row. The approved amount
    becomes the stay bill's payer_amount (the patient pays the rest); the insurance card and pre-auth papers are uploaded as documents."""
    MODE_CASHLESS, MODE_REIMBURSEMENT = "CL", "RB"
    MODE_CHOICES = [(MODE_CASHLESS, "Cashless"), (MODE_REIMBURSEMENT, "Reimbursement")]
    STATUS_PENDING, STATUS_APPROVED, STATUS_PARTIAL, STATUS_REJECTED = "PN", "AP", "PA", "RJ"
    STATUS_CHOICES = [(STATUS_PENDING, "Pending"), (STATUS_APPROVED, "Approved"), (STATUS_PARTIAL, "Partially approved"), (STATUS_REJECTED, "Rejected")]

    admission_insurance_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    admission        = models.OneToOneField(Admission, on_delete=models.PROTECT, related_name="ad_insurance")
    mode             = models.CharField(max_length=2, choices=MODE_CHOICES, default=MODE_CASHLESS)    # cashless: the insurer pays the hospital; reimbursement: the patient claims it back
    insurer          = models.CharField(max_length=100)                    # the insurance company
    tpa              = models.CharField(max_length=100, blank=True)        # the third party administrator handling the claim, if any
    policy_number    = models.CharField(max_length=50)
    member_id        = models.CharField(max_length=50, blank=True)         # the patient's ID on the insurance card
    policy_holder    = models.CharField(max_length=100, blank=True)        # who owns the policy, when not the patient
    relation         = models.CharField(max_length=20, blank=True)         # the patient to the policy holder: self, spouse, child, parent
    valid_till       = models.DateField(null=True, blank=True)
    pre_auth_number  = models.CharField(max_length=50, blank=True)         # the insurer's or TPA's reference for the pre-authorisation request
    pre_auth_status  = models.CharField(max_length=2, choices=STATUS_CHOICES, default=STATUS_PENDING)
    requested_amount = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)    # the estimate sent for approval
    approved_amount  = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)    # what the insurer agreed to pay
    remarks          = models.CharField(max_length=255, blank=True)        # rejection reason, room rent cap, co-pay, ...
    recorded_by      = models.ForeignKey(StaffUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="u_admission_insurances")
    created_at       = models.DateTimeField(auto_now_add=True)
    updated_at       = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "admission_insurance"
        constraints = [
            models.CheckConstraint(check=models.Q(requested_amount__isnull=True) | models.Q(requested_amount__gte=0), name="admission_insurance_requested_not_negative"),
            models.CheckConstraint(check=models.Q(approved_amount__isnull=True) | models.Q(approved_amount__gte=0), name="admission_insurance_approved_not_negative"),
        ]

    def __str__(self):
        return f"{self.insurer} {self.policy_number} for {self.admission_id} ({self.pre_auth_status})"


class AdmissionMovement(models.Model):
    """One bed or department change during a stay; only ever added. Bed-day charges are worked out from these rows. Only the "to" side is kept: where
    the patient came from is the movement before (so the stay's first BD row is the first bed, a later one a transfer). Discharge has no row of its own
    (it is on the admission); freeing the bed is a BR row."""
    TYPE_BED, TYPE_BED_RELEASED, TYPE_DEPARTMENT = "BD", "BR", "DT"
    TYPE_CHOICES = [(TYPE_BED, "Moved to a bed"), (TYPE_BED_RELEASED, "Bed released"), (TYPE_DEPARTMENT, "Department transfer")]

    admission_movement_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    admission     = models.ForeignKey(Admission, on_delete=models.PROTECT, related_name="ad_movements")
    movement_type = models.CharField(max_length=2, choices=TYPE_CHOICES)
    to_bed        = models.ForeignKey(Bed, on_delete=models.PROTECT, null=True, blank=True, related_name="bd_movements")    # set for BD; a used bed is retired (is_active), never deleted
    to_department = models.ForeignKey(BranchDepartment, on_delete=models.PROTECT, null=True, blank=True, related_name="bdp_movements")    # set for DT
    moved_by      = models.ForeignKey(StaffUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="u_movements_recorded")
    notes         = models.CharField(max_length=255, blank=True)
    moved_at      = models.DateTimeField(default=timezone.now)

    class Meta:
        db_table = "admission_movement"
        constraints = [
            models.CheckConstraint(check=models.Q(movement_type="BD", to_bed__isnull=False, to_department__isnull=True)
                                   | models.Q(movement_type="BR", to_bed__isnull=True, to_department__isnull=True)
                                   | models.Q(movement_type="DT", to_bed__isnull=True, to_department__isnull=False), name="admission_movement_type_matches_target"),
        ]
        ordering = ["moved_at"]

    def __str__(self):
        return f"{self.admission_id}: {self.movement_type} at {self.moved_at:%Y-%m-%d %H:%M}"


class IPDNote(models.Model):
    """A note on a stay: the doctor's admission note (history and examination on admission, AN; one valid per stay), a doctor's note, a nursing note
    or a shift handover. Never edited: a wrong one is marked entered in error (EE) with the reason, and a new one is written."""
    TYPE_ADMISSION, TYPE_DOCTOR, TYPE_NURSING, TYPE_HANDOVER, TYPE_CONSENT = "AN", "DR", "NS", "HO", "CN"
    TYPE_CHOICES = [(TYPE_ADMISSION, "Admission note"), (TYPE_DOCTOR, "Doctor's note"), (TYPE_NURSING, "Nursing note"), (TYPE_HANDOVER, "Handover"),
                    (TYPE_CONSENT, "Consent")]    # a consent: sections {kind, given_by, relation, witness, decided_by, reason, procedure, document_id}
    # the headings of an admission note, in print order; `sections` holds {key: text}
    ADMISSION_SECTIONS = [
        ("chief_complaints", "Chief complaints"), ("history_present_illness", "History of present illness"), ("past_history", "Past history"),
        ("medication_history", "Medication history"), ("allergies", "Allergies"), ("family_history", "Family history"),
        ("personal_history", "Personal history"), ("general_examination", "General examination"), ("systemic_examination", "Systemic examination"),
        ("provisional_diagnosis", "Provisional diagnosis"), ("plan", "Plan"),
    ]
    STATUS_VALID, STATUS_ENTERED_IN_ERROR = "OK", "EE"
    STATUS_CHOICES = [(STATUS_VALID, "Valid"), (STATUS_ENTERED_IN_ERROR, "Entered in error")]

    ipd_note_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    admission   = models.ForeignKey(Admission, on_delete=models.PROTECT, related_name="ad_notes")
    note_type   = models.CharField(max_length=2, choices=TYPE_CHOICES)
    text        = models.TextField(blank=True)                        # the note; for an admission note, anything not under a heading
    sections    = models.JSONField(default=dict, blank=True)            # admission note only: {chief_complaints: "...", ...} (ADMISSION_SECTIONS)
    written_by  = models.ForeignKey(StaffUser, on_delete=models.PROTECT, related_name="u_ipd_notes")
    written_at  = models.DateTimeField(default=timezone.now)            # the time the note is about; can be a little before created_at
    status      = models.CharField(max_length=2, choices=STATUS_CHOICES, default=STATUS_VALID)
    error_reason = models.CharField(max_length=255, blank=True)          # why it was marked entered in error
    created_at  = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "ipd_note"
        constraints = [
            models.CheckConstraint(check=~models.Q(status="EE") | ~models.Q(error_reason=""), name="ipd_note_error_has_reason"),
            models.UniqueConstraint(fields=["admission"], condition=models.Q(note_type="AN", status="OK"), name="uniq_admission_note_per_stay"),
        ]
        indexes = [models.Index(fields=["admission", "note_type", "-written_at"], name="ipd_note_stay_type_idx")]
        ordering = ["-written_at"]

    def __str__(self):
        return f"{self.note_type} of {self.admission_id} at {self.written_at:%Y-%m-%d %H:%M}"


class MedicationOrder(MedicineFields):
    """A medicine prescribed for the stay (drug, dosage, frequency, route and instructions come from MedicineFields). It runs until stopped; its doses
    are made from the frequency and the hospital's dose times."""
    STATUS_ACTIVE, STATUS_STOPPED, STATUS_COMPLETED = "AC", "ST", "CO"
    STATUS_CHOICES = [(STATUS_ACTIVE, "Active"), (STATUS_STOPPED, "Stopped"), (STATUS_COMPLETED, "Completed")]

    medication_order_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    admission    = models.ForeignKey(Admission, on_delete=models.PROTECT, related_name="ad_medication_orders")
    medicine     = models.ForeignKey(BillingService, on_delete=models.PROTECT, null=True, blank=True, related_name="bs_medication_orders")    # a medicine from the price list; empty when typed
    status       = models.CharField(max_length=2, choices=STATUS_CHOICES, default=STATUS_ACTIVE, db_index=True)
    start_at     = models.DateTimeField(default=timezone.now)
    stop_at      = models.DateTimeField(null=True, blank=True)          # empty: until stopped
    ordered_by   = models.ForeignKey(StaffUser, on_delete=models.PROTECT, related_name="u_medication_orders")
    stopped_by   = models.ForeignKey(StaffUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="u_medication_orders_stopped")
    stop_reason  = models.CharField(max_length=255, blank=True)
    created_at   = models.DateTimeField(auto_now_add=True)
    updated_at   = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "ipd_medication_order"
        constraints = [
            models.CheckConstraint(check=models.Q(stop_at__isnull=True) | models.Q(stop_at__gte=models.F("start_at")), name="medication_order_stops_after_start"),
            models.CheckConstraint(check=~models.Q(status="ST") | models.Q(stop_at__isnull=False), name="medication_order_stopped_is_dated"),
        ]
        ordering = ["-start_at"]

    def __str__(self):
        return f"{self.drug_name} {self.dosage} {self.frequency} ({self.status})"


class MedicationDose(models.Model):
    """One dose of a medicine order on the medicine chart: due, then given, missed, held or refused by the nurse. Doses are not charged (issues are)."""
    STATUS_DUE, STATUS_GIVEN, STATUS_MISSED, STATUS_HELD, STATUS_REFUSED = "DU", "GV", "MS", "HD", "RF"
    STATUS_CHOICES = [(STATUS_DUE, "Due"), (STATUS_GIVEN, "Given"), (STATUS_MISSED, "Missed"), (STATUS_HELD, "Held"), (STATUS_REFUSED, "Refused")]

    medication_dose_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    order       = models.ForeignKey(MedicationOrder, on_delete=models.PROTECT, related_name="imo_doses")
    due_at      = models.DateTimeField()
    status      = models.CharField(max_length=2, choices=STATUS_CHOICES, default=STATUS_DUE, db_index=True)
    given_at    = models.DateTimeField(null=True, blank=True)
    given_by    = models.ForeignKey(StaffUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="u_doses_given")
    skip_reason = models.CharField(max_length=20, blank=True)          # OptionList "dose_skip_reason" when held, missed or refused
    note        = models.CharField(max_length=255, blank=True)          # anything the reason list does not say
    updated_at  = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "ipd_medication_dose"
        constraints = [
            models.UniqueConstraint(fields=["order", "due_at"], name="uniq_medication_dose_order_due"),
            models.CheckConstraint(check=~models.Q(status="GV") | models.Q(given_at__isnull=False), name="medication_dose_given_is_dated"),
        ]
        ordering = ["due_at"]

    def __str__(self):
        return f"{self.order_id} due {self.due_at:%Y-%m-%d %H:%M} ({self.status})"


class MedicineIssue(models.Model):
    """Units of a catalogue medicine handed to the ward for a stay; this is what is charged (one bill line each, source "issue:<id>", at the
    medicine's price). A return is a row with a negative quantity, so issues are never edited or deleted."""
    medicine_issue_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    admission    = models.ForeignKey(Admission, on_delete=models.PROTECT, related_name="ad_medicine_issues")
    order        = models.ForeignKey(MedicationOrder, on_delete=models.PROTECT, null=True, blank=True, related_name="imo_issues")    # the order it was issued for, if any
    medicine     = models.ForeignKey(BillingService, on_delete=models.PROTECT, related_name="bs_medicine_issues")    # a medicine from the price list
    quantity     = models.IntegerField()                                  # units; negative for a return
    issued_by    = models.ForeignKey(StaffUser, on_delete=models.PROTECT, related_name="u_medicine_issues")
    issued_at    = models.DateTimeField(default=timezone.now)
    created_at   = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "ipd_medicine_issue"
        constraints = [models.CheckConstraint(check=~models.Q(quantity=0), name="medicine_issue_has_quantity")]
        ordering = ["-issued_at"]

    def __str__(self):
        return f"{self.quantity} x {self.medicine_id} for {self.admission_id}"


class Procedure(models.Model):
    """A procedure or surgery, for an outpatient (day care: appointment set) or an inpatient (admission set): its theatre slot, team, anaesthesia,
    pre-operative checklist and operative note. Consent is a consent record; the charge is a line on the visit's or stay's bill (source "procedure:<id>")."""
    STATUS_SCHEDULED, STATUS_IN_PROGRESS, STATUS_DONE, STATUS_CANCELLED = "SC", "PR", "DN", "CN"
    STATUS_CHOICES = [(STATUS_SCHEDULED, "Scheduled"), (STATUS_IN_PROGRESS, "In progress"), (STATUS_DONE, "Done"), (STATUS_CANCELLED, "Cancelled")]
    ANAESTHESIA_CHOICES = [("GA", "General"), ("SA", "Spinal"), ("RA", "Regional block"), ("LA", "Local"), ("SD", "Sedation"), ("NA", "None")]

    procedure_id         = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    appointment          = models.ForeignKey(Appointment, on_delete=models.PROTECT, null=True, blank=True, related_name="a_procedures")    # set for an outpatient
    admission            = models.ForeignKey(Admission, on_delete=models.PROTECT, null=True, blank=True, related_name="ad_procedures")    # set for an inpatient
    room                 = models.ForeignKey(Room, on_delete=models.PROTECT, null=True, blank=True, related_name="r_procedures")    # the theatre
    service              = models.ForeignKey(BillingService, on_delete=models.PROTECT, null=True, blank=True, related_name="bs_procedures")    # from the price list: its code and price
    procedure_name       = models.CharField(max_length=255)                 # the service name when it was booked, or typed when it is not on the price list
    status               = models.CharField(max_length=2, choices=STATUS_CHOICES, default=STATUS_SCHEDULED, db_index=True)
    scheduled_at         = models.DateTimeField()
    started_at           = models.DateTimeField(null=True, blank=True)
    ended_at             = models.DateTimeField(null=True, blank=True)
    surgeon              = models.ForeignKey(StaffUser, on_delete=models.PROTECT, related_name="u_procedures_performed")
    anaesthetist         = models.ForeignKey(StaffUser, on_delete=models.PROTECT, null=True, blank=True, related_name="u_procedures_anaesthetised")
    team                 = models.JSONField(default=list, blank=True)       # [{role, staff_id, name}]: assistants, scrub and circulating nurses
    anaesthesia_type     = models.CharField(max_length=2, choices=ANAESTHESIA_CHOICES, blank=True)
    pre_op_checklist     = models.JSONField(default=dict, blank=True)       # {item: true/false} from ipd_settings pre_op_checklist, ticked before the start
    findings             = models.TextField(blank=True)
    procedure_notes      = models.TextField(blank=True)                     # what was done
    complications        = models.TextField(blank=True)
    implants             = models.JSONField(default=list, blank=True)       # [{name, batch, size}]
    blood_loss_ml        = models.PositiveIntegerField(null=True, blank=True)
    post_op_instructions = models.TextField(blank=True)
    created_at           = models.DateTimeField(auto_now_add=True)
    updated_at           = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "procedure"
        constraints = [
            models.CheckConstraint(check=models.Q(appointment__isnull=False, admission__isnull=True) | models.Q(appointment__isnull=True, admission__isnull=False),
                                   name="procedure_visit_or_stay"),
            models.CheckConstraint(check=~models.Q(status="DN") | models.Q(ended_at__isnull=False), name="procedure_done_is_dated"),
            models.CheckConstraint(check=models.Q(ended_at__isnull=True) | models.Q(started_at__isnull=False, ended_at__gte=models.F("started_at")),
                                   name="procedure_ends_after_start"),
        ]
        ordering = ["scheduled_at"]

    def __str__(self):
        return f"{self.procedure_name} — {self.admission_id or self.appointment_id} ({self.status})"

    @property
    def is_inpatient(self):
        return self.admission_id is not None

    @property
    def patient(self):
        return self.admission.patient if self.admission_id else self.appointment.patient


class DischargeSummary(models.Model):
    """The discharge summary of a stay. A doctor or nurse picks a saved template (ipd_settings discharge_templates); its sections are copied in and
    each is written by the LLM from its prompt and the stay's records (in the background), then read, edited or regenerated until they agree; the doctor
    signs (a draft until signed_at is set). Signed, it is published like an uploaded report (document, extraction and fact rows, engine "issued") so it
    reaches My Reports and the timeline. Final diagnoses and medicines on discharge stay structured (in `content`) because the timeline reads them as
    data; the LLM suggests them and the doctor confirms."""

    discharge_summary_id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    admission         = models.OneToOneField(Admission, on_delete=models.PROTECT, related_name="ad_discharge_summary")
    sections          = models.JSONField(default=list, blank=True)     # [{key, title, prompt, sources, required, text, state: empty|generating|generated|edited|failed, generated_at, error}]
    content           = models.JSONField(default=dict, blank=True)     # in the extraction format: diagnoses, medications (confirmed by the doctor), procedures, investigations, vitals, the stay
    follow_up_in_days = models.PositiveSmallIntegerField(null=True, blank=True)
    signed_by         = models.ForeignKey(StaffUser, on_delete=models.PROTECT, null=True, blank=True, related_name="u_discharge_summaries")
    signed_at         = models.DateTimeField(null=True, blank=True)
    created_at        = models.DateTimeField(auto_now_add=True)
    updated_at        = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "discharge_summary"
        constraints = [models.CheckConstraint(check=models.Q(signed_at__isnull=True) | models.Q(signed_by__isnull=False),
                                              name="discharge_summary_signed_has_signer")]

    def __str__(self):
        return f"Discharge summary of {self.admission_id} ({'signed' if self.is_signed else 'draft'})"

    @property
    def is_signed(self):
        return self.signed_at is not None
