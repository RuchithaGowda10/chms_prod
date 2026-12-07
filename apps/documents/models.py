from django.db import models
from apps.patients.models import Patient
from apps.hospital_master.models import Hospital
from django.contrib.auth.models import User

NOT_CLASSIFIED = "not_classified"
DOCUMENT_TYPES = {
    "prescription": "Prescription",
    "lab_report": "Lab Report",
    "imaging_report": "Imaging Report",
    "discharge_summary": "Discharge Summary",
    "consultation_note": "Consultation Note",
    "medical_bill": "Medical Bill",
    "vaccination_record": "Vaccination Record",
    "referral_letter": "Referral Letter",
    "medical_certificate": "Medical Certificate",
    "consent": "Consent",
    "other": "Other",
    NOT_CLASSIFIED: "Not Classified",
}
DOCUMENT_TYPE_CHOICES = list(DOCUMENT_TYPES.items())


CHOOSABLE_TYPES = [code for code in DOCUMENT_TYPES if code != NOT_CLASSIFIED]
# Types only a hospital can give (the signed consent form it keeps for the patient): a person filing their own upload may not pick them.
ISSUED_ONLY_TYPES = ("consent",)
PICKABLE_TYPES = [code for code in CHOOSABLE_TYPES if code not in ISSUED_ONLY_TYPES]


RULE_CLASSIFIED = "rule_classified"
REVIEW_REQUIRED = "review_required"
HUMAN_CLASSIFIED = "human_classified"
ISSUED = "issued"
CLASSIFIER_RULES = "rule_engine"
CLASSIFIER_HUMAN = "human"
CLASSIFIER_HOSPITAL = "hospital"
CLASSIFIER_CHOICES = [(CLASSIFIER_RULES, "Rule engine"), (CLASSIFIER_HUMAN, "Human"), (CLASSIFIER_HOSPITAL, "Hospital")]
CLASSIFICATION_STATUS_CHOICES = [
    (RULE_CLASSIFIED, "Classified by the rules"), (REVIEW_REQUIRED, "Review required"),
    (HUMAN_CLASSIFIED, "Classified by a person"), (ISSUED, "Issued by a hospital"),
]


SEVERITY_CHOICES = [("NORMAL", "Normal"), ("MILD", "Mild"), ("ABNORMAL", "Abnormal"), ("CRITICAL", "Critical")]
CATEGORY_CHOICES = [("CHRONIC", "Chronic"), ("ACUTE", "Acute")]
SOURCE_CHOICES = [("HOSPITAL", "Written by a hospital"), ("EXTRACTED", "Read from a document"), ("MANUAL", "Entered by staff")]


class DocumentBatch(models.Model):
    class Status(models.TextChoices):
        PROCESSING = "processing"
        COMPLETED = "completed"
        COMPLETED_WITH_ERRORS = "completed_with_errors"

    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="d_batches")
    status = models.CharField(max_length=24, choices=Status.choices, default=Status.PROCESSING)
    total_files = models.PositiveIntegerField(default=0)
    processed_files = models.PositiveIntegerField(default=0)
    failed_files = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "document_batch"

    def __str__(self):
        return f"Batch {self.pk} for Patient {self.patient.awpid} - Status: {self.status}"
    
    def refresh(self):
        """
        Refresh the batch's status and counts based on the associated documents.
        """
        self.total_files = self.b_documents.count()
        self.processed_files = self.b_documents.exclude(status__in=MedicalDocument.IN_PROGRESS).count()
        self.failed_files = self.b_documents.filter(status=MedicalDocument.Status.FAILED).count()

        if self.failed_files > 0:
            self.status = self.Status.COMPLETED_WITH_ERRORS
        elif self.processed_files == self.total_files:
            self.status = self.Status.COMPLETED
        else:
            self.status = self.Status.PROCESSING

        self.save()
         

def get_patient_file_path(instance, filename):
    return f"patients/{instance.patient.awpid}/documents/{filename}"


class MedicalDocument(models.Model):
    class Status(models.TextChoices):
        QUEUED = "queued"
        EXTRACTING = "extracting"
        CLASSIFYING = "classifying"
        COMPLETED = "completed"
        REVIEW_REQUIRED = "review_required"
        FAILED = "failed"

    class Source(models.TextChoices):
            UPLOAD = "upload"
            ENCOUNTER = "encounter"
            ENCOUNTER_HANDWRITTEN_RX = "encounter_handwritten_rx"
            LAB_REQUEST = "lab_request"
            LAB_REPORT = "lab_report"
            INVOICE = "invoice"
            CONSENT = "consent"
            DISCHARGE = "discharge"             # the discharge summary the system generates at the end of a stay

    IN_PROGRESS = (Status.QUEUED, Status.EXTRACTING, Status.CLASSIFYING)
    CREATED_BY_PATIENT, CREATED_BY_HOSPITAL = "P", "H"
    CREATED_BY_CHOICES = [(CREATED_BY_PATIENT, "Patient"), (CREATED_BY_HOSPITAL, "Hospital")]

    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_documents")
    batch = models.ForeignKey(DocumentBatch, null=True, blank=True, on_delete=models.SET_NULL, related_name="b_documents")
    file_name = models.FileField(upload_to=get_patient_file_path, blank=True, null=True)
    document_date = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.QUEUED)
    error_message = models.CharField(max_length=200, blank=True)
    doc_classification = models.CharField(max_length=30, choices=DOCUMENT_TYPE_CHOICES, default=NOT_CLASSIFIED)
    source_type = models.CharField(max_length=30, choices=Source.choices, default=Source.UPLOAD)
    source_id = models.UUIDField(null=True, blank=True)
    source_hospital = models.ForeignKey(Hospital, null=True, blank=True, on_delete=models.SET_NULL, related_name="h_documents")
    hospital_document_id = models.BigIntegerField(null=True, blank=True)
    document_ref_name = models.CharField(max_length=50, blank=True)
    # The doctor named on the document, without "Dr." — read from its text when it is processed, or typed by the patient.
    doctor_name = models.CharField(max_length=60, blank=True, default="")
    created_by_type = models.CharField(max_length=1, choices=CREATED_BY_CHOICES, default="P")
    created_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="u_documents")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    
    class Meta:
        db_table = "medical_documents"

    def __str__(self):
        return f"Document {self.pk} for Patient {self.patient.awpid} - Status: {self.status}"
    
    @property
    def processing_status(self):
        if self.status in self.IN_PROGRESS:
            return "in_progress"
        elif self.status == self.Status.COMPLETED:
            return "completed"
        elif self.status == self.Status.REVIEW_REQUIRED:
            return "review_required"
        elif self.status == self.Status.FAILED:
            return "failed"
        else:
            return "unknown"


class DocumentExtraction(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending"
        DONE = "done"
        FAILED = "failed"
        SKIPPED = "skipped"

    class Engine(models.TextChoices):
        PDF_TEXT = "pdf_text"
        OCR = "ocr"
        ISSUED = "issued"                       # written by the system itself (a generated discharge summary): nothing was read from a file

    document = models.OneToOneField(MedicalDocument, on_delete=models.CASCADE, related_name="d_extraction")
    extracted_text = models.TextField(blank=True)
    engine = models.CharField(max_length=10, choices=Engine.choices, default=Engine.PDF_TEXT)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    normalised = models.JSONField(default=dict, blank=True)
    warnings = models.JSONField(default=list, blank=True)
    error = models.TextField(blank=True)
    processed_at = models.DateTimeField(null=True, blank=True)
        
    class Meta:
        db_table = "document_extraction"

    def __str__(self):
        return f"Extraction for Document {self.document.pk} - Status: {self.status}"


class DocumentClassification(models.Model):
    document = models.OneToOneField(MedicalDocument, on_delete=models.CASCADE, related_name="d_classification")
    ai_classification = models.CharField(max_length=30, choices=DOCUMENT_TYPE_CHOICES, default=NOT_CLASSIFIED)
    classifier = models.CharField(max_length=30, choices=CLASSIFIER_CHOICES, default=CLASSIFIER_RULES)
    rule_score = models.FloatField(null=True, blank=True)
    second_best_score = models.FloatField(null=True, blank=True)
    rule_matches = models.JSONField(default=list, blank=True)
    human_classification = models.CharField(max_length=30, choices=DOCUMENT_TYPE_CHOICES, default=NOT_CLASSIFIED)
    status = models.CharField(max_length=30, choices=CLASSIFICATION_STATUS_CHOICES, default=RULE_CLASSIFIED)

    class Meta:
        db_table = "document_classification"

    def __str__(self):
        return f"Classification for Document {self.document.pk} - Status: {self.status}"


class BirthHistory(models.Model):
    DELIVERY_NORMAL = "normal"
    DELIVERY_C_SECTION = "c_section"
    DELIVERY_ASSISTED = "assisted"
    DELIVERY_UNKNOWN = "unknown"
    MULTIPLE_BIRTH_CHOICES = [("single", "Single"), ("twins", "Twins"), ("triplets", "Triplets"), ("higher", "Four or more")]
    DELIVERY_MODE_CHOICES = [
        (DELIVERY_NORMAL, "Normal Vaginal Delivery"),
        (DELIVERY_C_SECTION, "C-Section"),
        (DELIVERY_ASSISTED, "Assisted (Forceps/Vacuum)"),
        (DELIVERY_UNKNOWN, "Unknown"),
    ]

    patient = models.OneToOneField(Patient, on_delete=models.CASCADE, related_name="p_birth_history")
    document = models.ForeignKey(MedicalDocument, null=True, blank=True, on_delete=models.SET_NULL, 
                                 related_name="d_birth_history")
    source_hospital = models.ForeignKey(Hospital, null=True, blank=True, on_delete=models.SET_NULL, 
                                            related_name="h_birth_history")
    source = models.CharField(max_length=10, choices=SOURCE_CHOICES, default="MANUAL")
    gestational_age_weeks = models.PositiveSmallIntegerField(null=True, blank=True)
    birth_weight_kg = models.DecimalField(max_digits=5, decimal_places=3, null=True, blank=True)
    delivery_mode = models.CharField(max_length=12, choices=DELIVERY_MODE_CHOICES, blank=True)
    multiple_birth = models.CharField(max_length=10, choices=MULTIPLE_BIRTH_CHOICES, blank=True)
    nicu_admission = models.BooleanField(default=False)
    nicu_days = models.PositiveSmallIntegerField(null=True, blank=True)
    birth_complications = models.TextField(blank=True)
    congenital_conditions = models.TextField(blank=True)
    notes = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
   
    class Meta:
        db_table = "birth_history"

    def __str__(self):
        return f"Birth History for Patient {self.patient.awpid}"


class ClinicalEvent(models.Model):
    TYPES = [("DIAGNOSIS", "Diagnosis"), ("ADMISSION", "Admission"), ("PROCEDURE", "Procedure")]
    STATUS_CHOICES = [("active", "Active"), ("resolved", "Resolved")]
    VERIFICATION_PENDING, VERIFICATION_VERIFIED, VERIFICATION_REJECTED = "pending", "verified", "rejected"
    VERIFICATION_CHOICES = [(VERIFICATION_PENDING, "Pending"), (VERIFICATION_VERIFIED, "Verified"), (VERIFICATION_REJECTED, "Rejected")]

    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_clinical_events")
    document = models.ForeignKey(MedicalDocument, null=True, blank=True, on_delete=models.SET_NULL, related_name="d_clinical_events")
    source_hospital = models.ForeignKey(Hospital, null=True, blank=True, on_delete=models.SET_NULL, related_name="h_clinical_events")
    event_date = models.DateField(null=True, blank=True)
    event_type = models.CharField(max_length=12, choices=TYPES, default="DIAGNOSIS")
    condition_text = models.TextField(blank=True)
    icd10 = models.CharField(max_length=20, blank=True)
    clinical_status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="active")
    condition_group = models.CharField(max_length=40, blank=True)
    category = models.CharField(max_length=10, choices=CATEGORY_CHOICES, blank=True)
    severity = models.CharField(max_length=10, choices=SEVERITY_CHOICES, default="NORMAL")
    is_provisional = models.BooleanField(default=False)
    evidence = models.CharField(max_length=255, blank=True)
    source = models.CharField(max_length=10, choices=SOURCE_CHOICES, default="EXTRACTED")
    remarks = models.CharField(max_length=255, blank=True)
    verification_status = models.CharField(max_length=10, choices=VERIFICATION_CHOICES, default=VERIFICATION_PENDING)
    verified_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="u_verified_events")
    verified_at = models.DateTimeField(null=True, blank=True)
    extracted_icd10 = models.CharField(max_length=20, blank=True)       # as first read from the document; survives a clinician's recoding
    is_primary = models.BooleanField(default=True)                      # the main diagnosis of that visit or admission
    attributes = models.JSONField(default=dict, blank=True)             # cancer: site, histology, stage, TNM, intent, disease status as stated in this document

    class Meta:
        db_table = "clinical_event"

    def __str__(self):
        return f"Clinical Event {self.pk} for patient {self.patient_id} - Type: {self.event_type}"

    @property
    def is_verified(self):
        return self.verification_status == self.VERIFICATION_VERIFIED

    @property
    def is_rejected(self):
        return self.verification_status == self.VERIFICATION_REJECTED


class GrowthMeasurement(models.Model):
    SOURCE_GROWTH_CHOICES = [("clinic", "Clinic"), ("extracted", "Read from a document"), ("manual", "Entered by staff")]

    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_growth_measurements")
    document = models.ForeignKey(MedicalDocument, null=True, blank=True, on_delete=models.SET_NULL, related_name="d_growth_measurements")
    source_hospital = models.ForeignKey(Hospital, null=True, blank=True, on_delete=models.SET_NULL, related_name="h_growth_measurements")
    source = models.CharField(max_length=10, choices=SOURCE_GROWTH_CHOICES, default="clinic")
    source_id = models.UUIDField(null=True, blank=True)
    measured_on = models.DateField()
    age_months = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    weight_kg = models.DecimalField(max_digits=6, decimal_places=3, null=True, blank=True)
    height_cm = models.DecimalField(max_digits=5, decimal_places=1, null=True, blank=True)
    head_circumference_cm = models.DecimalField(max_digits=4, decimal_places=1, null=True, blank=True)
    weight_z = models.FloatField(null=True, blank=True)
    height_z = models.FloatField(null=True, blank=True)
    head_circ_z = models.FloatField(null=True, blank=True)
    weight_pct = models.FloatField(null=True, blank=True)
    height_pct = models.FloatField(null=True, blank=True)
    head_circ_pct = models.FloatField(null=True, blank=True)
    bmi = models.DecimalField(max_digits=4, decimal_places=1, null=True, blank=True)
    bmi_category = models.CharField(max_length=12, blank=True)          # adults, Asian cut-offs
    flags = models.JSONField(default=dict, blank=True)
    reference_source = models.CharField(max_length=5, choices=[("who", "WHO"), ("iap", "IAP")], blank=True)
    is_rejected = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
            
    class Meta:
        db_table = "growth_measurement"
        constraints = [
            models.UniqueConstraint(fields=["patient", "source", "source_id"], condition=models.Q(source_id__isnull=False), name="uniq_growth_per_source_record"),
        ]
    
    def __str__(self):
        return f"Growth Measurement {self.pk} for Patient {self.patient.awpid} - Measured on: {self.measured_on}"


class ImmunizationRecord(models.Model):
    SOURCE_CLINIC = "clinic"
    SOURCE_SELF_REPORTED = "self_reported"
    SOURCE_DOCTOR_ORDERED = "doctor_ordered"
    SOURCE_EXTRACTED = "extracted"
    SOURCE_MANUAL = "manual"
    SOURCE_CHOICES = [
        (SOURCE_CLINIC, "Clinic administered"),
        (SOURCE_SELF_REPORTED, "Self reported"),
        (SOURCE_DOCTOR_ORDERED, "Doctor ordered"),
        (SOURCE_EXTRACTED, "Read from a document"),
        (SOURCE_MANUAL, "Entered by staff"),
    ]

    STATUS_VERIFIED = "verified"
    STATUS_PENDING  = "pending_review"
    STATUS_REJECTED = "rejected"
    STATUS_ORDERED  = "ordered"
    STATUS_DECLINED = "declined"
    VERIFICATION_CHOICES = [
        (STATUS_VERIFIED, "Verified"),
        (STATUS_PENDING,  "Pending review"),
        (STATUS_REJECTED, "Rejected"),
        (STATUS_ORDERED,  "Ordered (not yet administered)"),
        (STATUS_DECLINED, "Declined / not required"),
    ]

    patient             = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_immunization_records")
    document            = models.ForeignKey(MedicalDocument, null=True, blank=True, on_delete=models.SET_NULL, related_name="d_immunization_records")
    source_hospital     = models.ForeignKey(Hospital, null=True, blank=True, on_delete=models.SET_NULL, related_name="h_immunization_records") 
    scheduled_label     = models.CharField(max_length=50, blank=True)
        
    vaccine_name        = models.CharField(max_length=100)
    vaccines            = models.JSONField(default=list, blank=True)
    due_date            = models.DateField(null=True, blank=True)
    administered_date   = models.DateField(null=True, blank=True)
    remarks             = models.CharField(max_length=200, blank=True)
    dose_number         = models.PositiveIntegerField(null=True, blank=True)
    source              = models.CharField(max_length=20, choices=SOURCE_CHOICES, default=SOURCE_CLINIC)
    verification_status = models.CharField(max_length=20, choices=VERIFICATION_CHOICES, default=STATUS_VERIFIED)
    created_at           = models.DateTimeField(auto_now_add=True)
    updated_at           = models.DateTimeField(auto_now=True)

    class Meta:
        db_table  = "immunization_record"
        ordering  = ["administered_date"]
        constraints = [
            models.UniqueConstraint(fields=["patient", "vaccine_name", "dose_number"],
                                    condition=models.Q(dose_number__isnull=False) & ~models.Q(verification_status="rejected"),
                                    name="uniq_immunization_patient_vaccine_dose"),
        ]

    def __str__(self):
        return f"Immunization Record {self.pk} for Patient {self.patient.awpid} - Vaccine: {self.vaccine_name}"


class LabResult(models.Model):
    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_lab_results")
    document = models.ForeignKey(MedicalDocument, null=True, blank=True, on_delete=models.SET_NULL, related_name="d_lab_results")
    source_hospital = models.ForeignKey(Hospital, null=True, blank=True, on_delete=models.SET_NULL, related_name="h_lab_results")
    test_name = models.CharField(max_length=200, blank=True)
    analyte = models.CharField(max_length=40, blank=True)
    value = models.FloatField(null=True, blank=True)
    unit_raw = models.CharField(max_length=30, blank=True)
    collected_on = models.DateField(null=True, blank=True)
    delivered_at = models.DateTimeField(null=True, blank=True)
    age_band = models.CharField(max_length=12, blank=True)
    severity = models.CharField(max_length=10, choices=SEVERITY_CHOICES, default="NORMAL")
    direction = models.CharField(max_length=4, choices=[("LOW", "Low"), ("HIGH", "High")], blank=True)
    result_summary = models.TextField(blank=True)
    limits_used = models.JSONField(default=dict, blank=True)            # {"key": "ADULT_female", "low": 12, ...}
    is_derived = models.BooleanField(default=False)                     # calculated here, e.g. eGFR from creatinine
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "lab_result"

    def __str__(self):
        return f"Lab Result {self.pk} for Patient {self.patient.awpid} - Test: {self.test_name}"


class Admission(models.Model):
    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_admissions")
    document = models.ForeignKey(MedicalDocument, null=True, blank=True, on_delete=models.SET_NULL, related_name="d_admissions")
    admitted_on = models.DateField()
    discharged_on = models.DateField(null=True, blank=True)
    ward = models.CharField(max_length=10, default="WARD")
    is_critical = models.BooleanField(default=False)
    critical_terms = models.JSONField(default=list, blank=True)
    reason = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "patient_admission"

    def __str__(self):
        return f"Admission {self.pk} for patient {self.patient_id} on {self.admitted_on}"


# ============================================================== adults (and any age)
# Added for the adult health journey, as designed in the pediatric_health package: VitalSign, ConditionControl, Medication, Allergy, RiskFactor, Procedure.
# Each row is read from one document (or entered by staff / the patient). A clinician's correction survives a re-read: is_rejected hides a wrong row.
class VitalSign(models.Model):
    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_vital_signs")
    document = models.ForeignKey(MedicalDocument, null=True, blank=True, on_delete=models.SET_NULL, related_name="d_vital_signs")
    source_hospital = models.ForeignKey(Hospital, null=True, blank=True, on_delete=models.SET_NULL, related_name="h_vital_signs")
    measured_on = models.DateField(db_index=True)
    systolic = models.PositiveSmallIntegerField(null=True, blank=True)
    diastolic = models.PositiveSmallIntegerField(null=True, blank=True)
    pulse = models.PositiveSmallIntegerField(null=True, blank=True)
    spo2 = models.PositiveSmallIntegerField(null=True, blank=True)
    temperature_c = models.DecimalField(max_digits=4, decimal_places=1, null=True, blank=True)
    resp_rate = models.PositiveSmallIntegerField(null=True, blank=True)
    waist_cm = models.DecimalField(max_digits=5, decimal_places=1, null=True, blank=True)
    bp_category = models.CharField(max_length=12, blank=True)
    severity = models.CharField(max_length=10, choices=SEVERITY_CHOICES, default="NORMAL")
    source = models.CharField(max_length=10, choices=SOURCE_CHOICES, default="EXTRACTED")
    is_rejected = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "patient_vital_sign"
        indexes = [models.Index(fields=["patient", "measured_on"], name="vital_patient_date_idx")]

    def __str__(self):
        return f"Vitals {self.pk} for Patient {self.patient.awpid} on {self.measured_on}"


class ConditionControl(models.Model):
    """One assessment per measurement; rebuilt by rebuild_patient() from labs / vitals / flares / oncology status."""
    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_condition_controls")
    document = models.ForeignKey(MedicalDocument, null=True, blank=True, on_delete=models.SET_NULL, related_name="d_condition_controls")
    condition_group = models.CharField(max_length=40)
    assessed_on = models.DateField()
    status = models.CharField(max_length=16)          # CONTROLLED | PARTIAL | UNCONTROLLED | G1..G5 | REMISSION ...
    metric = models.CharField(max_length=24)          # HBA1C_PCT | BP | EGFR_ML_MIN | FLARES_12M | DISEASE_STATUS
    value = models.CharField(max_length=24, blank=True)
    target = models.CharField(max_length=80, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "condition_control"
        indexes = [models.Index(fields=["patient", "condition_group", "assessed_on"], name="control_patient_group_idx")]

    def __str__(self):
        return f"{self.condition_group} {self.status} for Patient {self.patient.awpid} on {self.assessed_on}"


class Medication(models.Model):
    """One mention of a medicine in one document. Courses are computed (services.medications)."""
    STATUS = [("start", "Started"), ("continue", "Continued"), ("change", "Changed"), ("stop", "Stopped")]
    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_medications")
    document = models.ForeignKey(MedicalDocument, null=True, blank=True, on_delete=models.SET_NULL, related_name="d_medications")
    source_hospital = models.ForeignKey(Hospital, null=True, blank=True, on_delete=models.SET_NULL, related_name="h_medications")
    seen_on = models.DateField(db_index=True)
    drug_text = models.CharField(max_length=120)               # as written: "Tab Telma 40 1-0-0"
    generic_name = models.CharField(max_length=80, db_index=True)
    drug_class = models.CharField(max_length=60, blank=True)
    course_type = models.CharField(max_length=10, default="CHRONIC")   # CHRONIC | SHORT | COURSE
    for_groups = models.JSONField(default=list, blank=True)
    dose = models.CharField(max_length=40, blank=True)
    frequency = models.CharField(max_length=40, blank=True)
    route = models.CharField(max_length=20, blank=True)
    duration_days = models.PositiveSmallIntegerField(null=True, blank=True)
    status = models.CharField(max_length=10, choices=STATUS, blank=True)
    is_known_drug = models.BooleanField(default=True)          # False => not in the drug dictionary, review
    source = models.CharField(max_length=10, choices=SOURCE_CHOICES, default="EXTRACTED")
    is_rejected = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "patient_medication"

    def __str__(self):
        return f"{self.drug_text} for Patient {self.patient.awpid} on {self.seen_on}"


class Allergy(models.Model):
    CATEGORY = [("DRUG", "Medicine"), ("FOOD", "Food"), ("ENVIRONMENT", "Environment"), ("OTHER", "Other")]
    SEVERITY = [("MILD", "Mild"), ("MODERATE", "Moderate"), ("SEVERE", "Severe"), ("ANAPHYLAXIS", "Anaphylaxis")]
    STATUS = [("ACTIVE", "Active"), ("RESOLVED", "Resolved"), ("NONE_KNOWN", "No known allergies")]
    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_allergies")
    document = models.ForeignKey(MedicalDocument, null=True, blank=True, on_delete=models.SET_NULL, related_name="d_allergies")
    source_hospital = models.ForeignKey(Hospital, null=True, blank=True, on_delete=models.SET_NULL, related_name="h_allergies")
    recorded_on = models.DateField()
    substance = models.CharField(max_length=100)
    category = models.CharField(max_length=12, choices=CATEGORY, default="OTHER")
    reaction = models.CharField(max_length=120, blank=True)
    severity = models.CharField(max_length=12, choices=SEVERITY, blank=True)
    status = models.CharField(max_length=12, choices=STATUS, default="ACTIVE")
    source = models.CharField(max_length=10, choices=SOURCE_CHOICES, default="EXTRACTED")
    is_rejected = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "patient_allergy"

    def __str__(self):
        return f"Allergy to {self.substance} for Patient {self.patient.awpid}"


class RiskFactor(models.Model):
    FACTORS = [("SMOKING", "Smoking"), ("TOBACCO_CHEWING", "Chewing tobacco"), ("ALCOHOL", "Alcohol"),
               ("PHYSICAL_INACTIVITY", "Low physical activity"), ("FAMILY_HISTORY", "Family history"),
               ("OCCUPATIONAL", "Work exposure")]
    STATUS = [("CURRENT", "Current"), ("FORMER", "Former"), ("NEVER", "Never")]
    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_risk_factors")
    document = models.ForeignKey(MedicalDocument, null=True, blank=True, on_delete=models.SET_NULL, related_name="d_risk_factors")
    source_hospital = models.ForeignKey(Hospital, null=True, blank=True, on_delete=models.SET_NULL, related_name="h_risk_factors")
    recorded_on = models.DateField()
    factor = models.CharField(max_length=20, choices=FACTORS)
    status = models.CharField(max_length=8, choices=STATUS, blank=True)
    detail = models.CharField(max_length=120, blank=True)      # "10 bidis/day, 20 years"
    relation = models.CharField(max_length=30, blank=True)     # family history: father, mother ...
    condition = models.CharField(max_length=120, blank=True)   # family history: "heart attack at 52"
    source = models.CharField(max_length=10, choices=SOURCE_CHOICES, default="EXTRACTED")
    is_rejected = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "patient_risk_factor"

    def __str__(self):
        return f"{self.factor} for Patient {self.patient.awpid}"


class Procedure(models.Model):
    KINDS = [("SURGERY", "Surgery"), ("CHEMOTHERAPY", "Chemotherapy"), ("RADIOTHERAPY", "Radiotherapy"),
             ("DIALYSIS", "Dialysis"), ("CARDIAC_PROCEDURE", "Heart procedure"), ("ENDOSCOPY", "Endoscopy"),
             ("BIOPSY", "Biopsy"), ("OTHER", "Other")]
    patient = models.ForeignKey(Patient, on_delete=models.CASCADE, related_name="p_procedures")
    document = models.ForeignKey(MedicalDocument, null=True, blank=True, on_delete=models.SET_NULL, related_name="d_procedures")
    source_hospital = models.ForeignKey(Hospital, null=True, blank=True, on_delete=models.SET_NULL, related_name="h_procedures")
    performed_on = models.DateField()
    end_on = models.DateField(null=True, blank=True)           # radiotherapy course, admission for dialysis ...
    kind = models.CharField(max_length=20, choices=KINDS, default="OTHER")
    name = models.CharField(max_length=150)                     # "Left modified radical mastectomy", "PTCA to LAD"
    cycle = models.PositiveSmallIntegerField(null=True, blank=True)   # chemotherapy cycle number
    related_icd10 = models.CharField(max_length=10, blank=True)
    related_group = models.CharField(max_length=40, blank=True)
    details = models.CharField(max_length=150, blank=True)
    source = models.CharField(max_length=10, choices=SOURCE_CHOICES, default="EXTRACTED")
    is_rejected = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "patient_procedure"

    def __str__(self):
        return f"{self.name} for Patient {self.patient.awpid} on {self.performed_on}"
