# Contents, in the order they appear:
#   1. Constants           roles, modules, the initial password
#   2. Facility            Branch, NextNumber, Floor, Department, BranchDepartment, Room
#   3. Staff and access    UserGroup, StaffUser, StaffBranchAssignment, UserPermission
#   4. Option lists        OptionList (payment modes), RoomType
#   5. Document templates  DocumentTemplate
#   6. Compliance          RecordAmendment, AuditLog, NotificationLog
#   7. Consent             ConsentForm, ConsentRecord
# The hospital's patients, their events and their documents are in apps/hospital_patients.

import uuid

from django.contrib.auth.models import User
from django.core.exceptions import ValidationError
from django.core.validators import RegexValidator
from django.db import models, transaction
from django.utils.functional import cached_property

from apps.hospital_setup.vitals_config import default_vitals_config
# ────────────────────────────────────────────────────────────────────────────
# CONSTANTS
# The roles a user group can have, the modules a group can be given access to, and the password every new login starts with.
# ────────────────────────────────────────────────────────────────────────────

# Roles: one letter each, stored in UserGroup.role
ROLE_DOCTOR, ROLE_NURSE, ROLE_FRONT_DESK, ROLE_ADMIN, ROLE_ALL, ROLE_LAB_TECHNICIAN = ("d", "n", "f", "a", "l", "t")
ROLE_CHOICES = [
    (ROLE_DOCTOR, "Doctor"),
    (ROLE_NURSE, "Nurse"),
    (ROLE_FRONT_DESK, "Front Desk"),
    (ROLE_LAB_TECHNICIAN, "Lab Technician"),
    (ROLE_ADMIN, "Admin (hospital admin)"),
    (ROLE_ALL, "All (single user, every permission)"),
]

# Modules: key -> (what it covers, the roles that always have it). UserPermission.modules stores the keys themselves,
# so adding or reordering modules here never changes what a group was already given.
MODULE_HEADERS = {
    "patients":   ("Patients: registration, search, history", (ROLE_DOCTOR, ROLE_NURSE, ROLE_FRONT_DESK)),
    "opd":        ("OPD: appointments, queue, vitals, consultation, prescriptions", (ROLE_DOCTOR, ROLE_NURSE, ROLE_FRONT_DESK)),
    "lab":        ("Laboratory: test orders, samples, reports", (ROLE_DOCTOR, ROLE_LAB_TECHNICIAN)),
    "billing":    ("Billing: invoices, payments, price lists", (ROLE_FRONT_DESK,)),
    "facility":   ("Facility: branches, departments, floors, rooms", ()),
    "staff":      ("Staff: users, user groups, permissions, schedules", ()),
    "compliance": ("Compliance: record corrections, audit log", (ROLE_FRONT_DESK,)),
    "reports":    ("Reports: counts and summaries", (ROLE_DOCTOR, ROLE_FRONT_DESK)),
    "ipd":        ("IPD: admissions, beds, ward rounds, medication, discharge (only when the licence includes IPD)", (ROLE_DOCTOR, ROLE_NURSE, ROLE_FRONT_DESK)),
}
MODULES = tuple(MODULE_HEADERS)


def hospital_folder(instance_or_alias):
    """This hospital's folder in the bucket: hospital/<its database name>. Everything a hospital stores goes under it. Give it a row of the hospital or
    the alias of its database."""
    from django.db import connections
    from core.db_router import get_hospital_db
    alias = instance_or_alias if isinstance(instance_or_alias, str) else (instance_or_alias._state.db or get_hospital_db())
    return f"hospital/{connections[alias].settings_dict['NAME']}"


def staff_file_path(instance, filename):
    return f"{hospital_folder(instance)}/staff/{instance.user_id}/{filename}"

# Password of a new or reset login, changed at first sign-in (must_change_password)
INITIAL_PASSWORD = "atomwalk@123"
# Password of the demo hospital admins made by the management commands and of an admin password reset
DEMO_PASSWORD = "demo@123"


# ────────────────────────────────────────────────────────────────────────────
# FACILITY
# Where care happens: branches, floors, departments and rooms, and the number counters of each branch.
# ────────────────────────────────────────────────────────────────────────────

class Branch(models.Model):
    name       = models.CharField(max_length=200)
    branch_code = models.CharField(max_length=10, unique=True, null=True, blank=True)
    address    = models.TextField(blank=True)
    city       = models.CharField(max_length=100, blank=True)
    state      = models.CharField(max_length=100, blank=True)
    pincode    = models.CharField(max_length=10, blank=True)
    phone      = models.CharField(max_length=20, blank=True)
    lat        = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    lng        = models.DecimalField(max_digits=9, decimal_places=6, null=True, blank=True)
    is_active  = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table  = "branch"

    def __str__(self):
        return self.name


class NextNumber(models.Model):
    branch      = models.ForeignKey(Branch, on_delete=models.CASCADE, null=True, blank=True, related_name="b_number_counters")
    entity      = models.CharField(max_length=20)
    prefix      = models.CharField(max_length=10, default="")
    last_number = models.PositiveBigIntegerField(default=0)
    pad_length  = models.PositiveSmallIntegerField(default=6)
    updated_at  = models.DateTimeField(auto_now=True)

    class Meta:
        db_table     = "next_number"
        constraints = [
            models.UniqueConstraint(fields=["branch", "entity"], name="uniq_counter_branch_entity"),
            models.UniqueConstraint(fields=["entity"], condition=models.Q(branch__isnull=True), name="uniq_counter_hospital_wide"),
        ]

    def __str__(self):
        return f"{self.prefix}{str(self.last_number).zfill(self.pad_length)}"

    # prefix and zero-padding a counter starts with; the hospital can change them on its row afterwards
    DEFAULTS = {"uhid": ("UHID-", 6), "invoice": ("INV-", 6), "prescription": ("RX-", 6), "queue": ("Q-", 4), "employee_id": ("EMP-", 6),
                "lab_test": ("LT-", 4), "lab_request": ("LR-", 6), "lab_report": ("LAB-", 6), "admission": ("IP-", 6), "mlc": ("MLC-", 6)}

    @classmethod
    def next(cls, branch_id, entity, using):
        """Atomically take the next number of a branch's counter: (formatted number, plain number). Counters are created on first use.
        A branch other than the hospital's first one adds its id to the text (UHID-B2-000001), so numbers stay unique hospital-wide."""
        if entity not in cls.DEFAULTS:
            raise ValueError(f"Unknown entity '{entity}'. Must be one of: {sorted(cls.DEFAULTS)}")
        prefix, pad = cls.DEFAULTS[entity]
        cls.objects.using(using).get_or_create(branch_id=branch_id, entity=entity, defaults={"prefix": prefix, "pad_length": pad, "last_number": 0})
        with transaction.atomic(using=using):
            counter = cls.objects.using(using).select_for_update().get(branch_id=branch_id, entity=entity)
            counter.last_number += 1
            counter.save(using=using, update_fields=["last_number"])
            infix = ""
            if branch_id:
                first = Branch.objects.using(using).order_by("pk").values_list("pk", flat=True).first()
                if first is not None and branch_id != first:
                    infix = f"B{branch_id}-"
            return f"{counter.prefix}{infix}{str(counter.last_number).zfill(counter.pad_length)}", counter.last_number


class Floor(models.Model):
    branch     = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="b_floors")
    name       = models.CharField(max_length=50)
    level      = models.IntegerField(default=0)
    is_active  = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table  = "floor"
        constraints = [models.UniqueConstraint(fields=["branch", "name"], name="uniq_floor_branch_name")]
        ordering  = ["level", "name"]

    def __str__(self):
        return f"{self.name} ({self.branch.name})"

class Department(models.Model):
    name       = models.CharField(max_length=100)
    department_code = models.CharField(max_length=10, unique=True, null=True, blank=True)
    vitals_config = models.JSONField(default=default_vitals_config, blank=True)   # the vitals this department captures (apps/hospital_setup/vitals_config.py)
    is_active  = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table  = "department"
        ordering  = ["name"]

    def __str__(self):
        return self.name

class BranchDepartment(models.Model):
    branch     = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="b_departments")
    department = models.ForeignKey(Department, on_delete=models.PROTECT, related_name="d_branches")
    floor      = models.ForeignKey(Floor, on_delete=models.PROTECT, related_name="f_departments")
    is_active  = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table  = "branch_department"
        constraints = [models.UniqueConstraint(fields=["branch", "department"], name="uniq_branch_department")]
        ordering  = ["branch__name", "department__name"]

    def __str__(self):
        return f"{self.branch.name} / {self.department.name}"

    def clean(self):
        if self.floor.branch_id != self.branch_id:
            raise ValidationError({"floor": "The floor belongs to a different branch."})

    def save(self, *args, **kwargs):
        self.clean()
        super().save(*args, **kwargs)

class Room(models.Model):
    floor      = models.ForeignKey(Floor, on_delete=models.PROTECT, related_name="f_rooms")
    branch_department = models.ForeignKey(BranchDepartment, on_delete=models.SET_NULL, null=True, blank=True, related_name="bdp_rooms")
    name       = models.CharField(max_length=100)
    room_type  = models.ForeignKey("RoomType", on_delete=models.PROTECT, related_name="rt_rooms")    # consultation, procedure, ward, ...
    is_active  = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table  = "room"
        constraints = [models.UniqueConstraint(fields=["floor", "name"], name="uniq_room_floor_name")]
        ordering  = ["floor__level", "name"]

    def __str__(self):
        return f"{self.name} ({self.floor.name}, {self.floor.branch.name})"


class Bed(models.Model):
    """A bed in a ward (a room), counted against the licence's beds. It is occupied or held while an open admission points at it; status only says whether
    it can be used: discharge leaves it cleaning (CL) until housekeeping marks it available again."""
    STATUS_AVAILABLE, STATUS_CLEANING, STATUS_BLOCKED = "AV", "CL", "BL"
    STATUS_CHOICES = [(STATUS_AVAILABLE, "Available"), (STATUS_CLEANING, "Cleaning"), (STATUS_BLOCKED, "Blocked")]

    room         = models.ForeignKey(Room, on_delete=models.PROTECT, related_name="r_beds")
    bed_number   = models.CharField(max_length=20)                    # text: wards number beds like "A-12"
    status       = models.CharField(max_length=2, choices=STATUS_CHOICES, default=STATUS_AVAILABLE, db_index=True)
    is_active    = models.BooleanField(default=True)
    created_at   = models.DateTimeField(auto_now_add=True)
    updated_at   = models.DateTimeField(auto_now=True)

    class Meta:
        db_table  = "bed"
        constraints = [models.UniqueConstraint(fields=["room", "bed_number"], name="uniq_bed_room_number")]
        ordering  = ["room__name", "bed_number"]

    def __str__(self):
        return f"{self.room.name} / Bed {self.bed_number}"


# ────────────────────────────────────────────────────────────────────────────
# STAFF AND ACCESS
# Who works here: user groups with their modules, and staff with their branches (each branch assignment also holds a doctor's weekly hours).
# ────────────────────────────────────────────────────────────────────────────

class UserGroup(models.Model):
    name      = models.CharField(max_length=50, unique=True)
    role      = models.CharField(max_length=1, choices=ROLE_CHOICES)
    is_active = models.BooleanField(default=True)

    class Meta:
        db_table = "user_group"
        ordering = ["name"]

    def __str__(self):
        return f"{self.name} ({self.get_role_display()})"

class StaffUser(models.Model):
    GENDER_CHOICES = [("M", "Male"), ("F", "Female"), ("O", "Other")]

    user_id              = models.UUIDField(unique=True, editable=False)
    user_group           = models.ForeignKey(UserGroup, on_delete=models.PROTECT, related_name="ug_staff")
    department           = models.ForeignKey(Department, on_delete=models.PROTECT, null=True, blank=True, related_name="d_staff")
    phone              = models.CharField(max_length=15, unique=True)
    employee_id          = models.CharField(max_length=50, unique=True, null=True, blank=True)
    date_of_birth        = models.DateField(null=True, blank=True)
    gender               = models.CharField(max_length=1, choices=GENDER_CHOICES, blank=True)
    photo                = models.FileField(upload_to=staff_file_path, max_length=255, blank=True)
    is_active            = models.BooleanField(default=True)
    must_change_password = models.BooleanField(default=True)
    date_joined          = models.DateTimeField(auto_now_add=True)

    registration_no      = models.CharField(max_length=50, blank=True)
    council_name         = models.CharField(max_length=150, blank=True)
    registration_expiry  = models.DateField(null=True, blank=True)
    qualification        = models.CharField(max_length=200, blank=True)
    experience_years     = models.PositiveSmallIntegerField(null=True, blank=True)
    bio                  = models.TextField(blank=True)
    languages            = models.CharField(max_length=200, blank=True)

    specialisation       = models.CharField(max_length=100, blank=True)
    consultation_fee     = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    followup_fee         = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    followup_free_days   = models.PositiveSmallIntegerField(default=0)    # a follow-up within this many days of the last completed visit with this doctor is free (0: never free)
    digital_signature    = models.FileField(upload_to=staff_file_path, max_length=255, blank=True)
    known_for            = models.CharField(max_length=300, blank=True)
    prescription_favourites = models.JSONField(default=dict, blank=True)
    updated_at           = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "staff_user"

    def __str__(self):
        return f"{self.get_full_name()} ({self.get_role()})"

    # The name and e-mail are kept once, on the login (the Django User in the shared database, found by user_id), and read from there.
    # first_name, last_name and email can be set like fields; they are written to the login when the staff member is saved.
    @cached_property
    def login(self):
        return User.objects.using("default").get(username=str(self.user_id))

    def _login_get(self, attr):
        if self.user_id is None:
            return self.__dict__.get("_new_login", {}).get(attr, "")
        return getattr(self.login, attr)

    def _login_set(self, attr, value):
        if self.user_id is None:
            self.__dict__.setdefault("_new_login", {})[attr] = value
        else:
            setattr(self.login, attr, value)
            self.__dict__["_login_changed"] = True

    first_name = property(lambda self: self._login_get("first_name"), lambda self, value: self._login_set("first_name", value))
    last_name  = property(lambda self: self._login_get("last_name"),  lambda self, value: self._login_set("last_name", value))
    email      = property(lambda self: self._login_get("email"),      lambda self, value: self._login_set("email", value))

    def get_full_name(self):
        return f"{self.first_name} {self.last_name}".strip() or self.email or self.phone

    def get_role(self):
        return self.user_group.role

    def save(self, *args, **kwargs):
        login = None
        pending = self.__dict__.get("_new_login", {})
        if self.user_id is None:
            self.user_id = uuid.uuid4()
            login = User.objects.db_manager("default").create_user(
                username=str(self.user_id), email=pending.get("email") or "", password=INITIAL_PASSWORD,
                first_name=pending.get("first_name", ""), last_name=pending.get("last_name", ""))
            self.__dict__["login"] = login
            self.__dict__.pop("_new_login", None)
        try:
            super().save(*args, **kwargs)
        except Exception:
            if login is not None:
                login.delete()
                self.user_id = None
                self.__dict__.pop("login", None)
                self.__dict__["_new_login"] = pending
            raise
        if self.__dict__.pop("_login_changed", False):
            self.login.save(using="default")

class StaffBranchAssignment(models.Model):
    DAY_CHOICES = [
        (0, "Monday"), (1, "Tuesday"), (2, "Wednesday"),
        (3, "Thursday"), (4, "Friday"), (5, "Saturday"), (6, "Sunday"),
    ]

    staff      = models.ForeignKey(StaffUser, on_delete=models.CASCADE, related_name="u_branch_assignments")
    branch     = models.ForeignKey(Branch, on_delete=models.PROTECT, related_name="b_staff_assignments")
    # The department worked in at this branch. A staff member who works in two departments has one assignment for each; StaffUser.department
    # stays the primary one. Empty (older rows) means the staff member's primary department.
    department = models.ForeignKey(Department, on_delete=models.PROTECT, null=True, blank=True, related_name="d_staff_assignments")
    is_primary = models.BooleanField(default=False)
    slot_duration_minutes = models.PositiveSmallIntegerField(default=15)
    weekly_hours          = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "staff_branch_assignment"
        constraints = [
            models.UniqueConstraint(fields=["staff", "branch", "department"], name="uniq_staff_branch_department"),
            models.UniqueConstraint(fields=["staff", "branch"], condition=models.Q(department__isnull=True), name="uniq_staff_branch_no_department"),
            models.UniqueConstraint(fields=["staff"], condition=models.Q(is_primary=True), name="uniq_staff_primary_branch"),
            models.CheckConstraint(check=models.Q(slot_duration_minutes__gt=0), name="slot_duration_positive"),
        ]

    def __str__(self):
        return f"{self.staff.get_full_name()} @ {self.branch.name}"

def _valid_module_keys(value):
    unknown = [m for m in (value or []) if m not in MODULES]
    if not isinstance(value, list) or unknown:
        raise ValidationError(f"Unknown module(s): {unknown or value}. Allowed: {list(MODULES)}.")


class UserPermission(models.Model):
    """What a user group may use at one branch and department: the keys of the modules switched on (see MODULES); no row, or an empty list,
    means no access."""
    user_group        = models.ForeignKey(UserGroup, on_delete=models.CASCADE, related_name="ug_permissions")
    branch_department = models.ForeignKey(BranchDepartment, on_delete=models.CASCADE, related_name="bdp_permissions")
    modules           = models.JSONField(default=list, blank=True, validators=[_valid_module_keys])

    class Meta:
        db_table = "user_permission"
        constraints = [models.UniqueConstraint(fields=["user_group", "branch_department"], name="uniq_group_place")]

    def __str__(self):
        return f"{self.user_group.name}: {', '.join(self.modules) or 'no modules'} at {self.branch_department}"

    @staticmethod
    def pack(modules):
        """The stored value for some module keys: pack(["billing", "opd"]) is ["opd", "billing"] (in the order of MODULES, unknown keys dropped)."""
        return [module for module in MODULES if module in modules]

    def allowed(self):
        """The module keys this row gives access to."""
        return [module for module in MODULES if module in (self.modules or [])]

    def allows(self, module):
        return module in self.allowed()


# ────────────────────────────────────────────────────────────────────────────
# OPTION LISTS
# Dropdown lists a hospital can edit: payment modes (OptionList) and room types (RoomType). Service categories are billing.ServiceCategory;
# ────────────────────────────────────────────────────────────────────────────
# appointment types are opd.AppointmentType; invoice statuses are constants on billing.Invoice.
# not reviewed
class OptionList(models.Model):
    """The hospital's editable dropdown lists, one row per choice: payment modes, sample types and the IPD lists."""
    LIST_PAYMENT_MODE     = "payment_mode"
    LIST_SAMPLE_TYPE      = "sample_type"            # what a lab test is taken from: blood, urine, ...
    LIST_ADMISSION_TYPE   = "admission_type"         # IPD: planned, emergency, day care, ...
    LIST_ADMISSION_SOURCE = "admission_source"       # IPD: where the patient came from: OPD, emergency, referral, ...
    LIST_CANCEL_REASON    = "admission_cancel"       # IPD: why an admission request was cancelled
    LIST_DOSE_SKIP_REASON = "dose_skip_reason"       # IPD: why a ward dose was not given
    LIST_PAYER            = "payer"                  # who else pays: companies, government schemes, insurers
    LIST_TYPE_CHOICES = [(LIST_PAYMENT_MODE, "Payment Mode"), (LIST_SAMPLE_TYPE, "Sample Type"), (LIST_ADMISSION_TYPE, "Admission Type"),
                         (LIST_ADMISSION_SOURCE, "Admission Source"), (LIST_CANCEL_REASON, "Admission Cancel Reason"),
                         (LIST_DOSE_SKIP_REASON, "Dose Skip Reason"), (LIST_PAYER, "Payer")]
    # the IPD lists a hospital starts with, created on first use; the hospital edits them afterwards
    IPD_DEFAULTS = {
        LIST_ADMISSION_TYPE:   [("planned", "Planned"), ("emergency", "Emergency"), ("day_care", "Day care"), ("maternity", "Maternity"), ("medical", "Medical"), ("surgical", "Surgical"), ("icu", "ICU")],
        LIST_ADMISSION_SOURCE: [("opd", "OPD"), ("emergency", "Emergency"), ("referral", "Referred from outside"), ("transfer", "Transfer from another hospital")],
        LIST_CANCEL_REASON:    [("patient_declined", "Patient declined"), ("no_bed", "No bed available"), ("treated_opd", "Treated as OPD"),
                                ("referred_out", "Referred elsewhere"), ("other", "Other")],
        LIST_DOSE_SKIP_REASON: [("patient_refused", "Patient refused"), ("nil_by_mouth", "Nil by mouth"), ("not_available", "Medicine not available"),
                                ("held_by_doctor", "Held by doctor"), ("patient_away", "Patient away from ward"), ("other", "Other")],
    }

    list_type    = models.CharField(max_length=20, choices=LIST_TYPE_CHOICES)
    value        = models.CharField(max_length=20)
    label        = models.CharField(max_length=50)
    is_active    = models.BooleanField(default=True)
    is_system    = models.BooleanField(default=False)
    sort_order   = models.PositiveSmallIntegerField(default=0)
    created_at   = models.DateTimeField(auto_now_add=True)
    updated_at   = models.DateTimeField(auto_now=True)

    class Meta:
        db_table  = "option_list"
        ordering  = ["list_type", "sort_order", "label"]
        constraints = [
            models.UniqueConstraint(fields=["list_type", "value"], name="uniq_option_list_type_value"),
        ]

    def __str__(self):
        return f"{self.list_type}:{self.label}"


class RoomType(models.Model):
    """The kinds of room the hospital has (Consultation, Procedure, General Ward, ICU, ...): its own editable list, chosen when a room is created.
    A ward type carries the price of one bed-day in its beds."""
    name         = models.CharField(max_length=50, unique=True)
    bed_charge   = models.ForeignKey("billing.BillingService", on_delete=models.SET_NULL, null=True, blank=True, related_name="bs_room_types")    # IPD: one bed-day in this kind of room
    is_active    = models.BooleanField(default=True)
    is_system    = models.BooleanField(default=False)
    sort_order   = models.PositiveSmallIntegerField(default=0)
    created_at   = models.DateTimeField(auto_now_add=True)
    updated_at   = models.DateTimeField(auto_now=True)

    class Meta:
        db_table  = "room_type"
        ordering  = ["sort_order", "name"]

    def __str__(self):
        return self.name


# ────────────────────────────────────────────────────────────────────────────
# DOCUMENT TEMPLATES
# The HTML a hospital uploaded for one kind of document; without a row (or with it switched off) the built-in default template is used.
# ────────────────────────────────────────────────────────────────────────────
def document_template_path(instance, filename):
    return f"{hospital_folder(instance)}/templates/{instance.document_type}/{filename}"


class DocumentTemplate(models.Model):
    """A hospital's own HTML template for one document type (prescription, consultation_note, invoice, handwritten_pages)."""
    document_type = models.CharField(max_length=30)    # one of apps.hospital_setup.document_templates.DOCUMENT_TYPES
    name          = models.CharField(max_length=100)
    file          = models.FileField(upload_to=document_template_path, max_length=255)       # the template's HTML file in the bucket
    is_active     = models.BooleanField(default=True)
    uploaded_by   = models.ForeignKey(StaffUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="u_document_templates")
    created_at    = models.DateTimeField(auto_now_add=True)
    updated_at    = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "document_template"
        ordering = ["document_type"]
        constraints = [
            models.UniqueConstraint(fields=["document_type"], name="uniq_document_template_type"),
        ]

    def __str__(self):
        return f"{self.document_type}: {self.name}"


class HospitalEmailSettings(models.Model):
    """One row only — this hospital's own SMTP account. pk is always 1 (see `current()`)."""
    INVOICE_EMAIL_OFF, INVOICE_EMAIL_ON_DEMAND, INVOICE_EMAIL_AUTOMATIC = "off", "on_demand", "automatic"
    INVOICE_EMAIL_MODE_CHOICES = [
        (INVOICE_EMAIL_OFF, "Off"), (INVOICE_EMAIL_ON_DEMAND, "On demand"), (INVOICE_EMAIL_AUTOMATIC, "Automatic"),
    ]

    smtp_host         = models.CharField(max_length=255, blank=True)
    smtp_port         = models.PositiveIntegerField(default=587)
    smtp_username     = models.CharField(max_length=255, blank=True)
    encrypted_password = models.TextField(blank=True)    # Fernet ciphertext; never the real password
    use_tls           = models.BooleanField(default=True)
    from_name         = models.CharField(max_length=100, blank=True)    # shown as the sender's display name
    is_verified       = models.BooleanField(default=False)    # set only by a successful test send; reset to False on any edit
    last_verified_at  = models.DateTimeField(null=True, blank=True)
    last_test_error   = models.TextField(blank=True)
    invoice_email_mode = models.CharField(max_length=10, choices=INVOICE_EMAIL_MODE_CHOICES, default=INVOICE_EMAIL_OFF)
    updated_at        = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "hospital_email_settings"

    def __str__(self):
        return f"{self.smtp_username or '(not set up)'} ({'verified' if self.is_verified else 'not verified'})"

    @classmethod
    def current(cls, db):
        row, _ = cls.objects.using(db).get_or_create(pk=1)
        return row


# ────────────────────────────────────────────────────────────────────────────
# COMPLIANCE
# Records that must be kept as they were: record corrections, the audit trail and notifications.
# ────────────────────────────────────────────────────────────────────────────
# not reviewed
class RecordAmendment(models.Model):
    STATUS_CHOICES = [
        ("pending",  "Pending Review"),
        ("approved", "Approved and Applied"),
        ("rejected", "Rejected with Reason"),
    ]

    patient         = models.ForeignKey("hospital_patients.HospitalPatient", on_delete=models.PROTECT,
                                        related_name="p_amendments")
    resource_type   = models.CharField(max_length=50)
    resource_id     = models.CharField(max_length=64)
    field_name      = models.CharField(max_length=100)
    current_value   = models.TextField(blank=True)
    requested_value = models.TextField()
    reason          = models.TextField(blank=True)
    status          = models.CharField(max_length=20, choices=STATUS_CHOICES, default="pending")
    reviewed_by     = models.ForeignKey(StaffUser, on_delete=models.SET_NULL,
                                        null=True, blank=True, related_name="u_reviewed_amendments")
    review_notes    = models.TextField(blank=True)
    requested_at    = models.DateTimeField(auto_now_add=True)
    resolved_at     = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table  = "record_amendment"
        ordering  = ["-requested_at"]

    def __str__(self):
        return f"Amendment #{self.id} — {self.resource_type} ({self.status})"


# not reviewed
class AuditLogQuerySet(models.QuerySet):
    """An audit entry is never edited or deleted, not even in bulk (the database refuses it too: see migration 0003)."""
    def update(self, **kwargs):
        raise ValueError("An audit entry is never edited.")

    def bulk_update(self, objs, fields, batch_size=None):
        raise ValueError("An audit entry is never edited.")

    def delete(self):
        raise ValueError("An audit entry is never deleted.")


class AuditLog(models.Model):
    actor_user_id = models.BigIntegerField(null=True, blank=True)       # the id of the Django login (auth User), not StaffUser.user_id (a UUID)
    actor_email   = models.CharField(max_length=255, blank=True)
    actor_role    = models.CharField(max_length=30, blank=True)
    action        = models.CharField(max_length=50)
    resource_type = models.CharField(max_length=50, blank=True)
    resource_id   = models.CharField(max_length=64, blank=True)
    patient       = models.ForeignKey("hospital_patients.HospitalPatient", on_delete=models.SET_NULL, null=True, blank=True, related_name="p_audit_logs")
    ip_address    = models.GenericIPAddressField(null=True, blank=True)
    metadata      = models.JSONField(default=dict, blank=True)
    created_at    = models.DateTimeField(auto_now_add=True)

    objects = AuditLogQuerySet.as_manager()

    class Meta:
        db_table  = "audit_log"
        ordering  = ["-created_at"]

    def __str__(self):
        return f"{self.action} by {self.actor_email or self.actor_user_id} @ {self.created_at}"

    def save(self, *args, **kwargs):
        if self.pk is not None:
            raise ValueError("An audit entry is never edited.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValueError("An audit entry is never deleted.")


# not reviewed
class NotificationLog(models.Model):
    STATUS_CHOICES = [
        ("queued",    "Queued"),
        ("sent",      "Sent"),
        ("delivered", "Delivered"),
        ("failed",    "Failed"),
    ]

    CHANNEL_CHOICES = [("in_app", "In-app"), ("sms", "SMS"), ("email", "Email"), ("whatsapp", "WhatsApp")]

    patient      = models.ForeignKey("hospital_patients.HospitalPatient", on_delete=models.SET_NULL,
                                    null=True, blank=True, related_name="p_notifications")

    recipient    = models.CharField(max_length=200)
    channel      = models.CharField(max_length=20, choices=CHANNEL_CHOICES)
    body         = models.TextField()
    status       = models.CharField(max_length=20, choices=STATUS_CHOICES, default="queued")
    error        = models.TextField(blank=True)
    sent_at      = models.DateTimeField(null=True, blank=True)
    created_at   = models.DateTimeField(auto_now_add=True)

    reference    = models.CharField(max_length=100, blank=True)
    read_at      = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table  = "notification_log"
        ordering  = ["-created_at"]

    def __str__(self):
        return f"{self.channel} to {self.recipient} ({self.status})"


# ────────────────────────────────────────────────────────────────────────────
# CONSENT
# The hospital's consent form (the questions a patient answers when they are registered) and each answered form. The form is versioned: saving a change
# adds a new version and the old ones stay, because every answered form points at the exact wording it was given under.
# ────────────────────────────────────────────────────────────────────────────
def consent_record_path(instance, filename):
    return f"{hospital_folder(instance)}/consent/{instance.patient.awpid}/{filename}"


class ConsentForm(models.Model):
    """One version of the hospital's consent form. `config` holds the notice, the questions, the rights text, the grievance contact and the rules
    (see apps/hospital_setup/consent_defaults.py for its shape)."""
    version     = models.PositiveIntegerField(unique=True)
    config      = models.JSONField()
    created_by  = models.ForeignKey(StaffUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="u_consent_forms")
    created_at  = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "consent_form"
        ordering = ["-version"]

    def __str__(self):
        return f"consent form v{self.version}"


class ConsentRecord(models.Model):
    """One answered consent form: never edited. A patient's current consent is their newest record; changing or withdrawing an answer is a new record.
    `answers` copies the wording of every question as the patient saw it, so changing the form later never changes what an old record says."""
    CHANNEL_PHONE, CHANNEL_TABLET, CHANNEL_ASSISTED = "phone", "tablet", "assisted"
    CHANNEL_CHOICES = [(CHANNEL_PHONE, "Patient's own phone"), (CHANNEL_TABLET, "Tablet at the desk"), (CHANNEL_ASSISTED, "Entered by front desk staff")]

    patient     = models.ForeignKey("hospital_patients.HospitalPatient", on_delete=models.PROTECT, related_name="p_consents")
    form        = models.ForeignKey(ConsentForm, on_delete=models.PROTECT, related_name="f_records")
    answers     = models.JSONField()        # [{code, question, data, purpose, service, ground, required, answer}]
    given_by_name      = models.CharField(max_length=100, blank=True)       # the guardian, when the patient is a child
    given_by_relation  = models.CharField(max_length=30, blank=True)
    channel     = models.CharField(max_length=10, choices=CHANNEL_CHOICES)
    session     = models.CharField(max_length=40, unique=True)             # the link this record was made from: one link makes one record
    file        = models.FileField(upload_to=consent_record_path, max_length=255)    # the signed form as a PDF in the bucket
    recorded_by = models.ForeignKey(StaffUser, on_delete=models.SET_NULL, null=True, blank=True, related_name="u_consents_recorded")
    created_at  = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "consent_record"
        ordering = ["-id"]
        indexes = [models.Index(fields=["patient", "-id"], name="consent_record_patient_idx")]

    def __str__(self):
        return f"consent of {self.patient_id} (form v{self.form_id}, {self.channel})"
