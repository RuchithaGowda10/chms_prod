"""apps/hospital_master/patient_seed.py — export one patient family's existing records to a JSON file, and merge that file into another server.

export_patient_seed writes everything the databases hold for a mobile number and the family linked to it: the shared records (identity, family links, bookings, growth,
documents and what was read from them) and, for each hospital that holds them, the hospital's own records (visits, vitals, consultations, prescriptions, bills, payments).
Nothing is made up. Password hashes and login times are never written.

load_patient_seed adds what the file holds to a server that may already have data: a row that is already there (found by its natural key, such as the AWPID, the UHID or
the invoice number) is left alone, a row that is not there is created. Whatever a row points at that is not part of the file (the doctor, the branch, the department,
the price-list service) must already exist on the server and is found by name or number; if it does not, nothing is written."""
import json
import re
from collections import defaultdict

from django.apps import apps
from django.core import serializers
from datetime import date, datetime, time
from decimal import Decimal
from uuid import UUID

SHARED_APPS = {"auth", "patients", "documents", "hospital_master"}
WALK_APPS = {"patients", "documents", "hospital_patients", "opd", "billing", "hospital_setup"}

# Rows that are about a patient but are not their records: audit trails, deletion requests, share links, delivery logs.
EXCLUDE = {
    "patients.EmergencyAccessLog", "patients.PatientDeletionRequest", "patients.RecordsShareRequest",
    "hospital_setup.AuditLog", "hospital_setup.NotificationLog", "hospital_setup.RecordAmendment",
}
# Fields that are never written (a login secret) and what they are set to on the server.
SCRUB = {"patients.Patient": {"password": "", "last_login": None}}

# How a row that is already on the server is recognised (field names; a foreign key counts as the row it points at). A model with a UUID key is recognised by it.
# A model that is not listed (and has no UUID key) has no identity of its own: it is created only together with a parent that was created.
KEYS = {
    "patients.Patient": ("awpid",),
    "patients.PatientRelationship": ("guardian", "dependent"),
    "patients.PatientBooking": ("hospital", "appointment_id"),
    "patients.RecordsPrivacy": ("patient",),
    "documents.DocumentBatch": ("patient", "created_at"),
    "documents.MedicalDocument": ("patient", "file_name", "created_at"),
    "hospital_patients.HospitalPatient": ("awpid",),
    "hospital_patients.Vitals": ("appointment",),
    "billing.Invoice": ("invoice_number",),
}

# What a row that is not in the file but is pointed at (the doctor, the branch ...) is found by on the server.
REF_FIELDS = {
    "hospital_master.Hospital": ("hospital_code",),
    "hospital_setup.StaffUser": ("phone",),
    "hospital_setup.Branch": ("name",),
    "hospital_setup.Department": ("name",),
    "hospital_setup.BranchDepartment": ("branch__name", "department__name"),
    "hospital_setup.Floor": ("branch__name", "name"),
    "hospital_setup.Room": ("name",),
    "hospital_setup.UserGroup": ("name",),
    "hospital_setup.ConsentForm": ("version",),
    "billing.BillingService": ("name",),
    "auth.User": ("username",),
}

COUNTERS = (("hospital_patients.HospitalPatient", "uhid", "uhid"), ("billing.Invoice", "invoice_number", "invoice"), ("opd.Prescription", "rx_number", "prescription"))


class _Encoder(json.JSONEncoder):
    """Like Django's, but a timestamp keeps its microseconds (the importer matches some rows by their timestamp)."""
    def default(self, o):
        if isinstance(o, (datetime, date, time)):
            return o.isoformat()
        if isinstance(o, (Decimal, UUID)):
            return str(o)
        return super().default(o)


# With --journey-only: the person's own health records and timeline, and nothing about their family, bookings, privacy settings or visits.
NOT_JOURNEY = {"patients.PatientBooking", "patients.PatientRelationship", "patients.RecordsPrivacy", "patients.RecurrenceFlag"}


def label(model):
    return model._meta.label


def db_of(model, hospital_db):
    return "default" if model._meta.app_label in SHARED_APPS else hospital_db


def _dig(obj, path):
    for part in path.split("__"):
        obj = getattr(obj, part)
    return obj


# ── export ───────────────────────────────────────────────────────────────────

def collect(db, roots, shared, exclude=()):
    """Every row reachable from the roots through the relations that point at them, within the walked apps: {model: {pk: row}}.
    `shared` says whether the roots live in the shared database (patients, documents) or in a hospital's."""
    found = defaultdict(dict)
    todo = []
    for root in roots:
        if root.pk not in found[type(root)]:
            found[type(root)][root.pk] = root
            todo.append(root)
    while todo:
        obj = todo.pop()
        for rel in obj._meta.related_objects:
            if not (rel.one_to_many or rel.one_to_one):
                continue
            model = rel.related_model
            if label(model) in EXCLUDE or label(model) in exclude or model._meta.app_label not in WALK_APPS or (model._meta.app_label in SHARED_APPS) != shared:
                continue
            for child in model._default_manager.using(db).filter(**{rel.field.name: obj}):
                if child.pk not in found[model]:
                    found[model][child.pk] = child
                    todo.append(child)
    return found


def export_block(db, found, hospital_db, codes):
    """The rows of one database as plain data, plus how every row they point at (that is not in the file) is found again."""
    rows, needed = [], defaultdict(set)
    for model, objs in found.items():
        for data in serializers.serialize("python", list(objs.values())):
            fields = dict(data["fields"])
            for name, value in SCRUB.get(label(model), {}).items():
                fields[name] = value
            if label(model) == "patients.Patient":                       # hospital ids differ between servers: keep the hospital codes
                fields["hospital_counts"] = [codes.get(h, h) for h in fields.get("hospital_counts") or []]
            rows.append({"model": label(model), "pk": data["pk"], "fields": fields})
        for f in model._meta.concrete_fields:
            if f.is_relation and f.related_model not in found:
                for obj in objs.values():
                    value = getattr(obj, f.attname)
                    if value is not None:
                        needed[f.related_model].add(value)
    refs = {}
    for model, pks in needed.items():
        if label(model) not in REF_FIELDS:
            raise ValueError(f"The records point at {label(model)}, which has no way of being found again on another server. Add it to REF_FIELDS.")
        refs[label(model)] = {}
        for obj in model._default_manager.using(db_of(model, hospital_db)).filter(pk__in=pks):
            refs[label(model)][str(obj.pk)] = {path: str(_dig(obj, path)) for path in REF_FIELDS[label(model)]}
    return {"rows": rows, "refs": refs}


# ── load ─────────────────────────────────────────────────────────────────────

class SeedError(Exception):
    pass


def _kwargs(model, fields, remap, codes_to_pk):
    out = {}
    if label(model) == "hospital_patients.Vitals" and "values" not in fields:      # a seed written when the readings were separate columns
        from apps.hospital_setup.vitals_config import legacy_values
        fields = {**fields, "values": legacy_values(fields)}
    for f in model._meta.concrete_fields:
        if f.primary_key or f.name not in fields:
            continue
        value = fields[f.name]
        if f.is_relation:
            out[f.attname] = None if value is None else remap(f, value)
            if out[f.attname] is None and value is not None and not f.null:
                raise SeedError(f"{label(model)}.{f.name} cannot be left blank, so the hospital it points at has to exist on this server.")
        elif label(model) == "patients.Patient" and f.name == "hospital_counts":
            out[f.name] = [codes_to_pk.get(c) for c in value if codes_to_pk.get(c)]
        else:
            out[f.name] = f.to_python(value)
    return out


def resolve_refs(refs, hospital_db, allow_missing_hospitals=False, left_blank=None):
    """{(model label, exported pk): server pk}. Raises SeedError listing everything that is missing on this server.
    With allow_missing_hospitals a hospital that is not here resolves to None (the field is left blank) and its code is added to `left_blank`."""
    resolved, missing = {}, []
    for lab, items in refs.items():
        model = apps.get_model(lab)
        qs = model._default_manager.using(db_of(model, hospital_db))
        for old, natural in items.items():
            hits = list(qs.filter(**natural)[:2])
            if len(hits) == 1:
                resolved[(lab, old)] = hits[0].pk
            elif allow_missing_hospitals and lab == "hospital_master.Hospital" and not hits:
                resolved[(lab, old)] = None
                if left_blank is not None:
                    left_blank.add(natural["hospital_code"])
            else:
                missing.append(f"{lab} {natural}: {'not found' if not hits else 'more than one match'}")
    if missing:
        raise SeedError("These are not on this server (or are not unique), so nothing was written:\n  " + "\n  ".join(missing))
    return resolved


def _order(models):
    """Models ordered so that what a model points at (within the file) comes before it."""
    pending, ordered = set(models), []
    while pending:
        ready = [m for m in pending if all(f.related_model not in pending or f.related_model is m
                                            for f in m._meta.concrete_fields if f.is_relation)]
        if not ready:
            raise SeedError("The records point at each other in a circle: " + ", ".join(label(m) for m in pending))
        for m in sorted(ready, key=label):
            ordered.append(m)
            pending.discard(m)
    return ordered


def load_block(db, hospital_db, block, codes_to_pk, stats, allow_missing_hospitals=False):
    """Add one database's rows. The caller holds a transaction on `db`."""
    refs = resolve_refs(block["refs"], hospital_db, allow_missing_hospitals, stats.setdefault("blank", set()))
    by_model = defaultdict(list)
    for row in block["rows"]:
        by_model[apps.get_model(row["model"])].append(row)
    mapped = {}                                   # (label, exported pk) -> server pk (None: left out)
    exists = set()                                # (label, exported pk): the server already had it

    def remap(f, value):
        target = f.related_model
        key = (label(target), str(value))
        if key in refs_by_str:
            return refs_by_str[key]
        if key in mapped:
            return mapped[key]
        raise SeedError(f"{label(f.model)}.{f.name} points at {label(target)} {value}, which is neither in the file nor found on the server.")
    refs_by_str = {(lab, str(old)): pk for (lab, old), pk in refs.items()}

    for model in _order(list(by_model)):
        lab = label(model)
        uuid_pk = model._meta.pk.get_internal_type() == "UUIDField"
        selfref = [f for f in model._meta.concrete_fields if f.is_relation and f.related_model is model]
        deferred = []
        for row in by_model[model]:
            fields, old = row["fields"], str(row["pk"])
            parents = [(label(f.related_model), str(fields[f.name])) for f in model._meta.concrete_fields
                       if f.is_relation and fields.get(f.name) is not None and f.related_model is not model and (label(f.related_model), str(fields[f.name])) not in refs_by_str]
            unknown = [p for p in parents if p not in mapped]
            if unknown:
                raise SeedError(f"{lab} {old} points at {unknown[0][0]} {unknown[0][1]}, which is neither in the file nor found on the server.")
            if any(mapped[p] is None for p in parents):                   # a parent was left out, so this row is too
                mapped[(lab, old)] = None
                stats["skipped"][lab] += 1
                continue
            try:
                kw = _kwargs(model, {k: v for k, v in fields.items() if not any(f.name == k for f in selfref)}, remap, codes_to_pk)
            except SeedError:
                raise
            found = None
            if uuid_pk:
                found = model._default_manager.using(db).filter(pk=row["pk"]).first()
            elif lab in KEYS:
                lookup = {}
                for name in KEYS[lab]:
                    f = model._meta.get_field(name)
                    lookup[f.attname if f.is_relation else name] = kw[f.attname] if f.is_relation else kw[name]
                found = model._default_manager.using(db).filter(**lookup).first()
            if found is not None:
                mapped[(lab, old)] = found.pk
                exists.add((lab, old))
                stats["existing"][lab] += 1
                continue
            if not uuid_pk and lab not in KEYS and parents and any((p in exists) for p in parents):
                mapped[(lab, old)] = None                                 # no identity of its own and its parent was already there
                stats["skipped"][lab] += 1
                continue
            obj = model(**kw)
            if uuid_pk:
                obj.pk = row["pk"]
            obj.save(using=db)
            mapped[(lab, old)] = obj.pk
            stats["created"][lab] += 1
            if selfref and any(fields.get(f.name) for f in selfref):
                deferred.append((obj, {f.attname: fields[f.name] for f in selfref if fields.get(f.name)}))
        for obj, pointers in deferred:                                    # a row that points at another row of its own kind (a corrected bill)
            for attname, value in pointers.items():
                new = mapped.get((lab, str(value)))
                if new:
                    setattr(obj, attname, new)
            obj.save(using=db)
    if hospital_db is not None:                    # the counters live in a hospital's database
        bump_counters(db, by_model, mapped)


def bump_counters(db, by_model, mapped):
    """The server's next UHID, invoice and prescription numbers must come after the ones that were just brought in."""
    from apps.hospital_setup.models import Branch, NextNumber
    first = Branch.objects.using(db).order_by("pk").values_list("pk", flat=True).first()
    for lab, field, entity in COUNTERS:
        model = apps.get_model(lab)
        for row in by_model.get(model, []):
            new = mapped.get((lab, str(row["pk"])))
            value = row["fields"].get(field) or ""
            digits = re.search(r"(\d+)$", value)
            if new is None or not digits:
                continue
            obj = model._default_manager.using(db).get(pk=new)
            branch = getattr(obj, "branch_id", None)
            if branch is None and hasattr(obj, "encounter_id"):
                from apps.opd.models import OPDEncounter
                branch = OPDEncounter.objects.using(db).select_related("appointment__branch_department").get(pk=obj.encounter_id).appointment.branch_department.branch_id
            if branch is None:
                other = re.search(r"-B(\d+)-", value)
                branch = int(other.group(1)) if other else first
            counter, _ = NextNumber.objects.using(db).get_or_create(branch_id=branch, entity=entity, defaults={
                "prefix": NextNumber.DEFAULTS[entity][0], "pad_length": NextNumber.DEFAULTS[entity][1], "last_number": 0})
            if counter.last_number < int(digits.group(1)):
                counter.last_number = int(digits.group(1))
                counter.save(using=db, update_fields=["last_number"])


def dumps(data):
    return json.dumps(data, cls=_Encoder, indent=1, ensure_ascii=False)
