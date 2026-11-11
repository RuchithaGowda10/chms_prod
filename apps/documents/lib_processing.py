"""The database side of the health timeline (children and adults): the services folder judges, this saves and reads."""
import re
from datetime import date, datetime, timedelta

from django.db import transaction
from django.utils import timezone

from . import integration as ig
from .lib_documents import confirmed_q
from .models import (
    Admission,
    Allergy,
    BirthHistory,
    ClinicalEvent,
    ConditionControl,
    DocumentExtraction,
    GrowthMeasurement,
    ImmunizationRecord,
    LabResult,
    Medication,
    Procedure,
    RiskFactor,
    VitalSign,
)
from .services.clinical_rules import (
    age_band,
    classify_condition,
    egfr_ckd_epi_2021,
    evaluate_lab,
    find_critical_keywords,
    is_adult,
    max_severity,
    oncology_groups,
)
from .services.config import load_config
from .services.control import assess_control
from .services.episodes import EventIn, build_episodes, detect_recurrence, recurrence_outcome
from .services.extraction import EXTRACTOR_VERSION, extract_document, parse_date
from .services.growth import detect_faltering, score_measurement
from .services.immunization import adult_immunization_status, immunization_status, resolve_vaccines
from .services.medications import build_courses
from .services.records import substance_key, summarise_allergies, summarise_risk_factors
from .services.timeline import build_timeline
from .services.vitals import bmi as calc_bmi, bmi_category, evaluate_vitals
from apps.patients.models import Patient, RecurrenceFlag

CORRECTED_AGE_UNTIL_MONTHS = 24
ICU_WARDS = ("ICU", "PICU", "NICU")


def clean_ward(raw, default="WARD"):
    """The model may answer with a phrase ("Paediatric ward, bed 22"); the column keeps one short code: ICU, PICU, NICU or WARD."""
    for code in ("NICU", "PICU", "ICU"):
        if re.search("(?<![A-Z])" + code + "(?![A-Z])", str(raw or "").upper()):          # the code as a word of its own
            return code
    return default
DELIVERY = {"NVD": "normal", "LSCS": "c_section", "INSTRUMENTAL": "assisted"}
SHOWN_VACCINES = (ImmunizationRecord.STATUS_VERIFIED, ImmunizationRecord.STATUS_PENDING)
GROWTH_COLUMNS = (("weight_kg", "weight_z", "weight_pct"), ("height_cm", "height_z", "height_pct"),
                  ("head_circumference_cm", "head_circ_z", "head_circ_pct"))
SCORED_AS = {"head_circumference_cm": "head_circ_cm"}
READ_ROWS = (VitalSign, Medication, Allergy, RiskFactor, Procedure)         # adult rows read from a document


def limits_used(judged):
    """What was applied to a lab value, as kept on the row: the limits and the key they were found under (for example ADULT_female)."""
    return {"key": judged.get("limits_key"), **(judged.get("limits") or {})}


def growth_dob(dob, birth_history):
    """A baby born early is plotted on its corrected age until 24 months: the date of birth moves forward by the weeks"""
    weeks = birth_history.gestational_age_weeks if birth_history else None
    return dob + timedelta(weeks=40 - weeks) if weeks and weeks < 37 else dob


def _growth_dob_on(on, dob, corrected):
    return corrected if (on - dob).days < CORRECTED_AGE_UNTIL_MONTHS * 30.4375 else dob


def _measures(row):
    return {SCORED_AS.get(name, name): float(getattr(row, name)) if getattr(row, name) is not None else None
            for name, _, _ in GROWTH_COLUMNS}


def _jsonable(obj):
    if isinstance(obj, dict):
        return {k: _jsonable(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_jsonable(v) for v in obj]
    return obj.isoformat() if isinstance(obj, date) else obj


def _event_in(row):
    return EventIn(id=row.pk, event_date=row.event_date, icd10=row.icd10, condition_text=row.condition_text, severity=row.severity,
                   is_provisional=row.is_provisional and not row.is_verified, document_id=row.document_id,
                   attributes=row.attributes or {})


# ── one document ───────────────────────────────────────────────────────────────

def process_document(document, llm=None, force=False):
    cfg = load_config()
    patient = document.patient
    dob, _sex = ig.patient_dob_sex(patient)
    sex = ig.patient_sex(patient)
    extraction, _ = DocumentExtraction.objects.get_or_create(document=document)
    if extraction.status == DocumentExtraction.Status.DONE and extraction.normalised.get("extractor_version") == EXTRACTOR_VERSION and not force:
        return {"status": "SKIPPED", "reason": "already processed"}

    text = ig.doc_text(document)
    extraction.refresh_from_db()
    reason = ("no date of birth" if dob is None else "outside the configured age scope" if ig.MAX_AGE_DAYS and (date.today() - dob).days > ig.MAX_AGE_DAYS
              else "no extracted text" if len(text.strip()) < 20 else "")
    if reason:
        extraction.status, extraction.normalised = DocumentExtraction.Status.SKIPPED, {"extractor_version": EXTRACTOR_VERSION, "skipped": reason}
        extraction.save()
        return {"status": "SKIPPED", "reason": reason}

    dtype = ig.doc_type(document)
    result = extract_document(text, dtype, dob, ig.doc_date(document), llm=llm or ig.ask_llm, cfg=cfg)
    counts = persist_extraction(document, dob, dtype, text, result, cfg, sex=sex)
    extraction.status = DocumentExtraction.Status.DONE
    extraction.normalised = {**_jsonable(result), "doc_type": dtype, "extractor_version": EXTRACTOR_VERSION}
    extraction.processed_at = timezone.now()
    extraction.save()
    return {"status": "DONE", "patient_id": patient.pk, "counts": counts, "warnings": result["warnings"]}


_TEXT_DATE = re.compile(r"\b(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}[ -][A-Za-z]{3,9}[ -]\d{4})\b")


def _read_date(raw):
    d = parse_date(raw)
    if d:
        return d
    for fmt in ("%d %B %Y", "%d-%B-%Y"):
        try:
            return datetime.strptime(raw, fmt).date()
        except ValueError:
            continue
    return None


def any_date_in(text, dob=None):
    """The first date written anywhere in the text that could be this report's (not in the future, not before the child was born), or None."""
    today = date.today()
    for raw in _TEXT_DATE.findall(text or ""):
        d = _read_date(raw)
        if d and d <= today and (not dob or d >= dob):
            return d
    return None


@transaction.atomic
def persist_extraction(document, dob, dtype, text, result, cfg, sex=None):
    patient, hospital_id, doc_date = document.patient, document.source_hospital_id, result["document_date"]
    # The date read from the report itself (not the upload-date fallback) is what the report list shows.
    # A discharge summary has no single date of its own: it is dated by the day the child went home (or came in).
    shown = doc_date if result.get("date_source") == "DOCUMENT" else None
    adm = result.get("admission") or {}
    if shown is None and dtype == "DISCHARGE_SUMMARY":
        shown = next((d for d in (adm.get("discharged_on"), adm.get("admitted_on")) if d and d != doc_date), None)
    if shown is None:
        shown = any_date_in(text, dob)      # no date of its own: any date written in the report will do
    if shown and document.document_date != shown:
        document.document_date = shown
        document.save(update_fields=["document_date", "updated_at"])
    ClinicalEvent.objects.filter(document=document, source="EXTRACTED", verification_status="pending").delete()
    Admission.objects.filter(document=document).delete()
    GrowthMeasurement.objects.filter(document=document, source="extracted", is_rejected=False).delete()
    ImmunizationRecord.objects.filter(document=document, source=ImmunizationRecord.SOURCE_EXTRACTED,
                                      verification_status=ImmunizationRecord.STATUS_PENDING).delete()
    LabResult.objects.filter(document=document, delivered_at__isnull=True).delete()
    for model in READ_ROWS:                      # adult rows read from this document; a row a clinician rejected stays
        model.objects.filter(document=document, source="EXTRACTED", is_rejected=False).delete()
    here = {"patient": patient, "document": document, "source_hospital_id": hospital_id}
    adult = is_adult((doc_date - dob).days, cfg)

    severity, admission = "NORMAL", result.get("admission")
    critical_terms = find_critical_keywords(text, cfg) if dtype in ("DISCHARGE_SUMMARY", "BILL") else []
    if admission or critical_terms:
        ward = clean_ward((admission or {}).get("ward"))
        is_critical = bool(critical_terms) or ward in ICU_WARDS
        severity = "CRITICAL" if is_critical else "ABNORMAL"
        first = next((d["condition_text"] for d in result["diagnoses"] if d.get("is_primary") and not d["is_provisional"]),
                     next((d["condition_text"] for d in result["diagnoses"] if not d["is_provisional"]), ""))
        Admission.objects.create(
            patient=patient, document=document, admitted_on=(admission or {}).get("admitted_on") or doc_date,
            discharged_on=(admission or {}).get("discharged_on"), ward=ward if (admission or {}).get("ward") else ("ICU" if is_critical else "WARD"),
            is_critical=is_critical, critical_terms=critical_terms, reason=first[:255])

    kept = {(ext or icd, d) for ext, icd, d in ClinicalEvent.objects.filter(document=document).values_list("extracted_icd10", "icd10", "event_date")}
    kept |= set(ClinicalEvent.objects.filter(document=document).values_list("icd10", "event_date"))
    onco = oncology_groups(cfg)
    oncology = result.get("oncology")
    diagnoses = [] if dtype == "BILL" else list(result["diagnoses"])
    if oncology and oncology.get("icd10") and dtype != "BILL" and not any(classify_condition(d["icd10"], cfg)["group"] in onco for d in diagnoses):
        diagnoses.append({"condition_text": " ".join(filter(None, [oncology.get("histology"), oncology.get("site")])) or "Cancer",
                          "icd10": oncology["icd10"], "is_provisional": False, "is_primary": not diagnoses,
                          "evidence": f"Stage {oncology['stage']}" if oncology.get("stage") else ""})
    events = 0
    for d in diagnoses:
        if (d["icd10"] or "", doc_date) in kept:
            continue
        cls = classify_condition(d["icd10"], cfg)
        # Adults: only the main diagnosis carries the whole visit's severity (an ICU stay for a heart attack is not critical diabetes).
        # Children keep the severity of the visit on every diagnosis, as before.
        sev = severity if (not adult or d.get("is_primary", True)) else ("ABNORMAL" if severity == "CRITICAL" else severity)
        attrs = {}
        if oncology and cls["group"] in onco:
            attrs = {k: oncology.get(k) for k in ("site", "histology", "stage", "tnm", "disease_status", "intent") if oncology.get(k)}
        ClinicalEvent.objects.create(
            **here, event_date=doc_date, event_type="DIAGNOSIS", condition_text=d["condition_text"], icd10=d["icd10"] or "",
            extracted_icd10=d["icd10"] or "", is_primary=bool(d.get("is_primary", True)), attributes=attrs,
            condition_group=cls["group"], category=cls["category"], severity=max_severity(sev, cls.get("severity_floor")),
            is_provisional=d["is_provisional"], evidence=d["evidence"], source="EXTRACTED")
        events += 1

    for m in result["measurements"]:
        GrowthMeasurement.objects.create(**here, source="extracted", measured_on=m["measured_on"], weight_kg=m["weight_kg"],
                                         height_cm=m["height_cm"], head_circumference_cm=m["head_circ_cm"])

    for v in result.get("vitals", []):
        judged = evaluate_vitals(v, (v["measured_on"] - dob).days, cfg)
        VitalSign.objects.create(**here, severity=judged["severity"], bp_category=(judged["bp"] or {}).get("code", ""),
                                 **{k: v[k] for k in ("measured_on", "systolic", "diastolic", "pulse", "spo2", "temperature_c", "resp_rate", "waist_cm")})

    for v in result["vaccines"]:
        ImmunizationRecord.objects.create(
            **here, vaccine_name=v["vaccine_text"], vaccines=resolve_vaccines(v["vaccine_text"], cfg), administered_date=v["given_on"],
            source=ImmunizationRecord.SOURCE_EXTRACTED, verification_status=ImmunizationRecord.STATUS_PENDING)

    for lab in result["labs"]:
        judged = evaluate_lab(lab["analyte"], lab["value"], (lab["collected_on"] - dob).days, cfg, sex=sex)
        LabResult.objects.create(**here, analyte=lab["analyte"], test_name=lab["test_name"], value=lab["value"], unit_raw=lab["unit_raw"],
                                 collected_on=lab["collected_on"], age_band=judged["band"] or "", severity=judged["severity"],
                                 direction=judged["direction"] or "", limits_used=limits_used(judged))

    rejected_drugs = set(Medication.objects.filter(document=document, is_rejected=True).values_list("generic_name", flat=True))
    for m in result.get("medications", []):
        if m["generic_name"] not in rejected_drugs:
            Medication.objects.create(**here, seen_on=doc_date, **m)

    rejected_allergies = {substance_key(s) for s in Allergy.objects.filter(document=document, is_rejected=True).values_list("substance", flat=True)}
    for a in result.get("allergies", []):
        if substance_key(a["substance"]) not in rejected_allergies:
            Allergy.objects.create(**here, recorded_on=doc_date, **a)

    for r in result.get("risk_factors", []):
        RiskFactor.objects.create(**here, recorded_on=doc_date, **r)

    for p in result.get("procedures", []):
        rel = classify_condition(p["related_icd10"], cfg) if p["related_icd10"] else None
        Procedure.objects.create(**here, related_group=rel["group"] if rel and rel["known"] else "", **p)

    birth = result.get("birth_history")
    if birth and not adult and any(birth.get(k) for k in ("gestation_weeks", "birth_weight_kg", "nicu_admission", "nicu_days", "delivery", "notes")):
        existing = BirthHistory.objects.filter(patient=patient).first()
        if not existing or existing.source == "EXTRACTED":
            weeks = birth["gestation_weeks"]
            BirthHistory.objects.update_or_create(patient=patient, defaults={
                "document": document, "source": "EXTRACTED", "source_hospital_id": hospital_id,
                "gestational_age_weeks": round(weeks) if weeks else None, "birth_weight_kg": birth["birth_weight_kg"],
                "delivery_mode": DELIVERY.get((birth["delivery"] or "").upper(), "unknown") if birth["delivery"] else "",
                "nicu_admission": bool(birth["nicu_admission"]), "nicu_days": birth["nicu_days"], "notes": birth["notes"] or ""})

    return {"events": events, "measurements": len(result["measurements"]), "vaccines": len(result["vaccines"]),
            "labs": len(result["labs"]), "admission": bool(admission or critical_terms), "birth_history": bool(birth) and not adult,
            "vitals": len(result.get("vitals", [])), "medications": len(result.get("medications", [])),
            "allergies": len(result.get("allergies", [])), "risk_factors": len(result.get("risk_factors", [])),
            "procedures": len(result.get("procedures", []))}


# ── one patient ────────────────────────────────────────────────────────────────

@transaction.atomic
def rebuild_patient(patient_id):
    cfg = load_config()
    patient = Patient.objects.get(pk=patient_id)
    dob, sex = ig.patient_dob_sex(patient)
    known_sex = ig.patient_sex(patient)          # None when the patient's sex is not recorded: no sex-specific limits and no eGFR are guessed
    if dob is None:
        return {"episodes": 0, "recurrent": [], "growth_points": 0}

    rows = list(ClinicalEvent.objects.filter(confirmed_q(), patient=patient, event_type="DIAGNOSIS", event_date__isnull=False).exclude(verification_status="rejected"))
    for row in rows:
        cls = classify_condition(row.icd10, cfg)
        row.condition_group, row.category = cls["group"], cls["category"]
    episodes = build_episodes([_event_in(r) for r in rows], cfg)

    ClinicalEvent.objects.bulk_update(rows, ["condition_group", "category"])

    recurrent = {r["group"]: r for r in detect_recurrence(episodes, dob, date.today(), cfg) if r["is_recurrent"]}
    RecurrenceFlag.objects.filter(patient=patient).exclude(condition_group__in=recurrent).delete()
    for group, r in recurrent.items():
        RecurrenceFlag.objects.update_or_create(patient=patient, condition_group=group, defaults={
            "label": r["label"][:255], "triggered_on": r["triggered_on"], "rule": r["rule"],
            "episodes_last_12m": r["episodes_last_12m"], "clinical_hint": r["clinical_hint"] or ""})

    corrected = growth_dob(dob, BirthHistory.objects.filter(patient=patient).first())
    measurements = list(GrowthMeasurement.objects.filter(patient=patient, is_rejected=False).order_by("measured_on", "pk"))
    last_height = None
    for g in measurements:
        scored = score_measurement(_growth_dob_on(g.measured_on, dob, corrected), sex, g.measured_on, _measures(g), cfg)
        g.flags = {}
        for column, z_column, pct_column in GROWTH_COLUMNS:
            m = scored.get(SCORED_AS.get(column, column)) or {}
            setattr(g, z_column, m.get("z"))
            setattr(g, pct_column, m.get("percentile"))
            if m.get("flag"):
                g.flags[column] = m["flag"]
            if m.get("source"):
                g.reference_source = m["source"]
        # adults: height rarely changes, so the last known height gives the BMI
        last_height = float(g.height_cm) if g.height_cm is not None else last_height
        age_days = (g.measured_on - dob).days
        if is_adult(age_days, cfg) and g.weight_kg is not None:
            value = calc_bmi(float(g.weight_kg), last_height)
            g.bmi, g.bmi_category = value, (bmi_category(value, age_days, cfg) or {}).get("code", "")
    GrowthMeasurement.objects.bulk_update(measurements, ["weight_z", "height_z", "head_circ_z", "weight_pct", "height_pct",
                                                         "head_circ_pct", "flags", "reference_source", "bmi", "bmi_category"])

    # adults: eGFR from creatinine, then how well each chronic condition is controlled
    derived = derive_egfr(patient, dob, known_sex, cfg)
    control = assess_control(episodes, lab_inputs(patient), vital_inputs(patient), cfg)
    ConditionControl.objects.filter(patient=patient).delete()
    ConditionControl.objects.bulk_create([
        ConditionControl(patient=patient, condition_group=group, assessed_on=r["date"], status=r["status"], metric=r["metric"],
                         value=str(r["value"] if r["value"] is not None else "")[:24], target=(r.get("target") or "")[:80], document_id=r.get("document_id"))
        for group, rs in control.items() for r in rs])
    return {"episodes": len(episodes), "recurrent": list(recurrent), "growth_points": len(measurements),
            "egfr_derived": derived, "control": {group: rs[-1]["status"] for group, rs in control.items()}}


def derive_egfr(patient, dob, sex, cfg):
    """eGFR (CKD-EPI 2021) from every adult creatinine result, as calculated rows; earlier calculated rows are replaced."""
    LabResult.objects.filter(patient=patient, is_derived=True).delete()
    made = 0
    if sex not in ("male", "female"):
        return made
    for c in LabResult.objects.filter(patient=patient, analyte="CREATININE_MG_DL", is_derived=False, value__isnull=False, collected_on__isnull=False):
        age_days = (c.collected_on - dob).days
        egfr = egfr_ckd_epi_2021(c.value, age_days / 365.25, sex)
        if egfr is None:
            continue
        judged = evaluate_lab("EGFR_ML_MIN", egfr, age_days, cfg, sex=sex)
        LabResult.objects.create(patient=patient, document_id=c.document_id, source_hospital_id=c.source_hospital_id, analyte="EGFR_ML_MIN",
                                 test_name="eGFR (CKD-EPI 2021, calculated)", value=egfr, unit_raw="mL/min/1.73m²", collected_on=c.collected_on,
                                 age_band=judged["band"] or "", severity=judged["severity"], direction=judged["direction"] or "",
                                 limits_used=limits_used(judged), is_derived=True)
        made += 1
    return made


def lab_inputs(patient):
    return [{"analyte": lab.analyte, "value": lab.value, "date": lab.collected_on, "id": lab.pk, "document_id": lab.document_id}
            for lab in LabResult.objects.filter(confirmed_q(), patient=patient, collected_on__isnull=False, value__isnull=False)]


def vital_inputs(patient):
    return [{"date": v.measured_on, "systolic": v.systolic, "diastolic": v.diastolic, "id": v.pk, "document_id": v.document_id}
            for v in VitalSign.objects.filter(confirmed_q(), patient=patient, is_rejected=False)]


# ── the timeline ───────────────────────────────────────────────────────────────

def chronic_groups_of(patient, cfg=None):
    """The chronic condition groups this patient has (confirmed diagnoses only): what adult vaccine reminders and medicine indications depend on."""
    cfg = cfg or load_config()
    rows = ClinicalEvent.objects.filter(confirmed_q(), patient=patient, event_type="DIAGNOSIS", event_date__isnull=False).exclude(verification_status="rejected")
    return {e.group for e in build_episodes([_event_in(r) for r in rows], cfg) if e.category == "CHRONIC" and not e.is_provisional}


def medication_courses(patient, as_of, cfg, own):
    mentions = [{"id": m.pk, "seen_on": m.seen_on, "generic": m.generic_name, "drug_class": m.drug_class, "type": m.course_type, "for": m.for_groups,
                 "drug_text": m.drug_text, "dose": m.dose, "frequency": m.frequency, "duration_days": m.duration_days, "status": m.status,
                 "document_id": m.document_id, "known": m.is_known_drug}
                for m in Medication.objects.filter(confirmed_q(), patient=patient, is_rejected=False, **own)]
    return build_courses(mentions, as_of, cfg)


def build_timeline_payload(patient, p_from, p_to, audience="guardian", hospital_id=None):
    """`hospital_id`: only what that hospital wrote or read (for a patient who has not agreed to share across hospitals)."""
    cfg = load_config()
    dob, sex = ig.patient_dob_sex(patient)
    known_sex = ig.patient_sex(patient)
    own = {"source_hospital_id": hospital_id} if hospital_id is not None else {}
    own_admission = {"document__source_hospital_id": hospital_id} if hospital_id is not None else {}
    today = date.today()
    adult_now = is_adult((today - dob).days, cfg)

    event_rows = list(ClinicalEvent.objects.filter(confirmed_q(), patient=patient, event_type="DIAGNOSIS", event_date__isnull=False, **own).exclude(verification_status="rejected"))
    episodes = build_episodes([_event_in(r) for r in event_rows], cfg)
    events_by_id = {r.pk: {"date": r.event_date, "severity": r.severity, "document_id": r.document_id,
                           "condition_text": r.condition_text, "is_verified": r.is_verified, "icd10": r.icd10,
                           "evidence": r.evidence, "is_primary": r.is_primary, "attributes": r.attributes,
                           "is_provisional": r.is_provisional and not r.is_verified} for r in event_rows}
    recurrence = detect_recurrence(episodes, dob, min(p_to, today), cfg)
    flag_ids = dict(RecurrenceFlag.objects.filter(patient=patient).values_list("condition_group", "pk"))
    for r in recurrence:
        r["recurrence_flag_id"] = flag_ids.get(r["group"])
        r["outcome"] = recurrence_outcome(r, episodes, cfg)           # "wheezing led to asthma"
    if audience == "doctor":                       # the stored flag (id, acknowledgement) and the age limits of its rule
        flags = {f.condition_group: f for f in RecurrenceFlag.objects.filter(patient=patient)}
        for r in recurrence:
            f = flags.get(r["group"])
            r["flag_id"] = f.pk if f else None
            r["acknowledged_at"] = f.acknowledged_at.isoformat() if f and f.acknowledged_at else None
            r["age_max_days"] = cfg["recurrence_rules"].get(r["group"], {}).get("age_max_days")
            r["age_min_days"] = cfg["recurrence_rules"].get(r["group"], {}).get("age_min_days")

    birth_row = BirthHistory.objects.filter(confirmed_q(), patient=patient).first()
    corrected = growth_dob(dob, birth_row)
    growth_points = []
    seen_readings = set()
    for g in GrowthMeasurement.objects.filter(confirmed_q(), patient=patient, is_rejected=False, **own).order_by("measured_on", "pk"):
        if (g.measured_on, g.weight_kg, g.height_cm, g.head_circumference_cm) in seen_readings:
            continue                  # the same reading quoted by two reports is one point
        seen_readings.add((g.measured_on, g.weight_kg, g.height_cm, g.head_circumference_cm))
        scored = score_measurement(_growth_dob_on(g.measured_on, dob, corrected), sex, g.measured_on, _measures(g), cfg)
        scored.update(measured_on=g.measured_on, document_id=g.document_id,
                      bmi=float(g.bmi) if g.bmi is not None else None, bmi_category=g.bmi_category or None)
        growth_points.append(scored)

    given = [{"vaccine_text": v.vaccine_name, "given_on": v.administered_date, "document_id": v.document_id, "immunization_record_id": v.pk}
            for v in ImmunizationRecord.objects.filter(confirmed_q(), patient=patient, verification_status__in=SHOWN_VACCINES,
                                                       administered_date__isnull=False, **own)]
    chronic_groups = {e.group for e in episodes if e.category == "CHRONIC" and not e.is_provisional}
    immunization = (adult_immunization_status(dob, given, today, chronic_groups, cfg) if adult_now
                    else immunization_status(dob, given, today, cfg))
    admissions = [{"admitted_on": a.admitted_on, "discharged_on": a.discharged_on, "ward": a.ward, "is_critical": a.is_critical,
                   "reason": a.reason, "document_id": a.document_id}
                  for a in Admission.objects.filter(confirmed_q(), patient=patient, **own_admission)]
    critical_labs = [{"date": lab.collected_on, "analyte": lab.analyte, "value": lab.value, "direction": lab.direction,
                      "severity": lab.severity, "document_id": lab.document_id}
                     for lab in LabResult.objects.filter(confirmed_q(), patient=patient, severity="CRITICAL", collected_on__isnull=False, **own)]
    birth = None
    if birth_row:
        weeks = birth_row.gestational_age_weeks
        birth = {"gestation_weeks": weeks, "birth_weight_kg": float(birth_row.birth_weight_kg) if birth_row.birth_weight_kg else None,
                 "nicu_admission": birth_row.nicu_admission, "nicu_days": birth_row.nicu_days, "delivery": birth_row.delivery_mode,
                 "preterm": bool(weeks and weeks < 37),
                 "low_birth_weight": bool(birth_row.birth_weight_kg and birth_row.birth_weight_kg < 2.5), "document_id": birth_row.document_id}

    # adults (a child simply has none of these)
    control = {}
    for c in ConditionControl.objects.filter(confirmed_q(), patient=patient).order_by("assessed_on"):
        control.setdefault(c.condition_group, []).append({"date": c.assessed_on, "status": c.status, "metric": c.metric, "value": c.value,
                                                           "target": c.target, "document_id": c.document_id})
    vitals = [{"date": v.measured_on, "systolic": v.systolic, "diastolic": v.diastolic, "pulse": v.pulse, "spo2": v.spo2,
               "temperature_c": float(v.temperature_c) if v.temperature_c is not None else None, "bp_category": v.bp_category or None,
               "severity": v.severity, "document_id": v.document_id}
              for v in VitalSign.objects.filter(confirmed_q(), patient=patient, is_rejected=False, **own).order_by("measured_on", "pk")]
    procedures = [{"date": p.performed_on, "end": p.end_on, "kind": p.kind, "name": p.name, "cycle": p.cycle, "related_group": p.related_group or None,
                   "details": p.details, "document_id": p.document_id, "id": p.pk}
                  for p in Procedure.objects.filter(confirmed_q(), patient=patient, is_rejected=False, **own).order_by("performed_on", "pk")]
    allergies = summarise_allergies([
        {"substance": a.substance, "category": a.category, "reaction": a.reaction, "severity": a.severity, "status": a.status,
         "recorded_on": a.recorded_on, "document_id": a.document_id, "id": a.pk}
        for a in Allergy.objects.filter(confirmed_q(), patient=patient, is_rejected=False, **own)])
    risk = summarise_risk_factors([
        {"factor": r.factor, "status": r.status, "detail": r.detail, "relation": r.relation, "condition": r.condition,
         "recorded_on": r.recorded_on, "document_id": r.document_id, "id": r.pk}
        for r in RiskFactor.objects.filter(confirmed_q(), patient=patient, is_rejected=False, **own)], cfg)

    payload = build_timeline(
        dob=dob, sex=sex, p_from=p_from, p_to=p_to, episodes=episodes, events_by_id=events_by_id, recurrence=recurrence,
        growth_points=growth_points, growth_alerts=detect_faltering(growth_points, cfg),
        immunization=immunization, admissions=admissions, critical_labs=critical_labs,
        birth_history=birth, audience=audience, cfg=cfg,
        control=control, vitals=vitals, medications=medication_courses(patient, today, cfg, own), procedures=procedures,
        allergies=allergies, risk_factors=risk)
    payload["patient"]["uses_corrected_age"] = corrected != dob
    payload["patient"]["age_band"] = age_band((today - dob).days, cfg)
    payload["pending_documents"] = DocumentExtraction.objects.filter(document__patient=patient, status=DocumentExtraction.Status.PENDING).count()
    earlier = _earlier_than(patient, p_from, own, audience)
    if earlier:
        payload["notes"] = [*payload["notes"], f"{earlier} earlier record(s) fall before {p_from.strftime('%d %b %Y')}. Choose 'Since birth' to see the whole history."]
    if hospital_id is not None:
        # The patient has not agreed to share records between hospitals: this is only what this hospital wrote, so it says so and claims nothing about vaccines
        payload["sharing_limited"] = True
        payload["summary"]["vaccine_coverage_pct"] = None
        payload["summary"]["vaccines_overdue"] = 0
        payload["lanes"] = [lane for lane in payload["lanes"] if lane["type"] != "immunization"]
    if audience == "doctor":
        payload["clinical"] = _clinical_extras(patient, dob, p_from, p_to, cfg, own, known_sex)
    return payload


def _earlier_than(patient, p_from, own, audience):
    """How many diagnoses, stays, measurements and results lie before the chosen period, so a short period never looks like an empty record."""
    events = ClinicalEvent.objects.filter(patient=patient, event_type="DIAGNOSIS", event_date__lt=p_from, **own).exclude(verification_status="rejected")
    if audience == "guardian":
        events = events.exclude(is_provisional=True, verification_status__in=["pending", "unverified"])
    return (events.count() + Admission.objects.filter(patient=patient, admitted_on__lt=p_from).count()
            + GrowthMeasurement.objects.filter(patient=patient, is_rejected=False, measured_on__lt=p_from, **own).count()
            + LabResult.objects.filter(patient=patient, collected_on__lt=p_from, **own).count())


def _clinical_extras(patient, dob, p_from, p_to, cfg, own, sex=None):
    """Doctor-only detail: every out-of-range lab with the limits applied, how many documents were read, and medicines not in the drug dictionary."""
    labs = []
    for lab in LabResult.objects.filter(patient=patient, collected_on__gte=p_from, collected_on__lte=p_to,
                                        severity__in=["ABNORMAL", "CRITICAL"], **own).order_by("-collected_on"):
        limits = {k: v for k, v in (lab.limits_used or {}).items() if k != "key"} or \
            evaluate_lab(lab.analyte, lab.value, (lab.collected_on - dob).days, cfg, sex=sex)["limits"]
        labs.append({"date": lab.collected_on.isoformat(), "analyte": lab.analyte, "test_name": lab.test_name, "value": lab.value,
                     "unit_raw": lab.unit_raw, "severity": lab.severity, "direction": lab.direction, "age_band": lab.age_band,
                     "limits": limits, "limits_key": (lab.limits_used or {}).get("key"), "is_derived": lab.is_derived,
                     "document_id": lab.document_id})
    extractions = DocumentExtraction.objects.filter(document__patient=patient)
    unknown = sorted(set(Medication.objects.filter(patient=patient, is_known_drug=False, is_rejected=False, **own).values_list("drug_text", flat=True)))[:20]
    return {"labs": labs, "documents": {s: extractions.filter(status=getattr(DocumentExtraction.Status, s)).count()
                                        for s in ("DONE", "PENDING", "FAILED", "SKIPPED")},
            "unknown_drugs": unknown}
