"""
LLM extraction of pediatric clinical facts from already-OCR'd document text.

The LLM (DeepSeek-R1 on the shared Ollama GPU box) is used ONLY to pull facts
out of free text. It never decides chronic/acute, severity or recurrence -
those are in clinical_rules / episodes and driven by config.

Everything returned here is normalised (units, dates) and sanity-checked
before it touches the database.
"""
import json
import logging
import os
import re
from datetime import date, datetime
from django.utils import timezone
from typing import Callable, Optional

from .clinical_rules import evaluate_lab, resolve_analyte
from .config import load_config

logger = logging.getLogger(__name__)

OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434")
OLLAMA_MODEL = os.environ.get("PEDS_EXTRACTION_MODEL", "deepseek-r1:14b")
MAX_CHUNK_CHARS = 9000
EXTRACTOR_VERSION = "health-extract-2.0"

DOC_TYPE_HINTS = {
    "PRESCRIPTION": "Usually has vitals (weight; for adults BP / pulse / SpO2), a diagnosis line "
                    "(Dx / Imp / Diagnosis / c/o / K/C/O), medicines with dose and frequency, sometimes "
                    "allergies, habits (smoking, tobacco, alcohol) and vaccines.",
    "LAB": "Mostly lab values. Extract every result with its unit and collection date. "
           "Diagnoses are rare - only extract if the report states one explicitly.",
    "DISCHARGE_SUMMARY": "Has admission/discharge dates, final diagnosis, course in hospital "
                         "(ICU/PICU/NICU stay, ventilation), procedures done, discharge medicines, "
                         "and for newborns the birth history.",
    "BILL": "Use only for admission dates, ward type (ICU/PICU/NICU charges) and procedures billed. "
            "Do not infer diagnoses or medicines from billed items.",
    "VACCINATION_CARD": "A table of vaccines with dates given. Extract every row that has a date.",
    "OTHER": "Extract whatever of the schema is clearly present (histopathology, imaging, oncology notes ...).",
}

SCHEMA = """{
  "document_date": "YYYY-MM-DD or null",
  "birth_history": {"gestation_weeks": number|null, "birth_weight_kg": number|null,
                    "nicu_admission": true|false|null, "nicu_days": number|null,
                    "delivery": "NVD|LSCS|instrumental|null", "notes": "short text or null"} | null,
  "measurements": [{"measured_on": "YYYY-MM-DD|null", "weight": number|null, "weight_unit": "kg|g|lb",
                    "height": number|null, "height_unit": "cm|m|in",
                    "head_circ": number|null, "head_circ_unit": "cm|in"}],
  "vitals": [{"measured_on": "YYYY-MM-DD|null", "systolic": number|null, "diastolic": number|null,
              "pulse": number|null, "spo2": number|null, "temperature": number|null, "temperature_unit": "C|F",
              "resp_rate": number|null, "waist": number|null, "waist_unit": "cm|in"}],
  "diagnoses": [{"condition": "full name", "icd10_guess": "e.g. E11.9 or null",
                 "is_provisional": true|false, "is_current_patient_condition": true|false,
                 "is_primary": true|false, "evidence": "<= 12 words copied from the text"}],
  "oncology": {"icd10_guess": "", "site": "", "histology": "", "stage": "e.g. IIA", "tnm": "e.g. pT2N1M0",
               "disease_status": "NEW|ON_TREATMENT|STABLE|REMISSION|PROGRESSION|RECURRENCE|PALLIATIVE|null",
               "intent": "CURATIVE|PALLIATIVE|null"} | null,
  "admission": {"admitted_on": "YYYY-MM-DD|null", "discharged_on": "YYYY-MM-DD|null",
                "ward": "WARD|ICU|PICU|NICU|null", "evidence": "<= 12 words"} | null,
  "procedures": [{"name": "as written", "kind": "SURGERY|CHEMOTHERAPY|RADIOTHERAPY|DIALYSIS|CARDIAC_PROCEDURE|ENDOSCOPY|BIOPSY|OTHER",
                  "performed_on": "YYYY-MM-DD|null", "end_on": "YYYY-MM-DD|null", "cycle": number|null,
                  "for_icd10_guess": "condition it treats, or null", "details": "<= 12 words"}],
  "labs": [{"test_name": "as written", "value": number, "unit": "as written", "collected_on": "YYYY-MM-DD|null"}],
  "medications": [{"drug_text": "as written incl. strength", "generic": "lower-case generic name if sure, else null",
                   "dose": "e.g. 500 mg | 12 units", "frequency": "as written, e.g. 1-0-1, BD, HS",
                   "route": "oral|inhaled|injection|topical|null", "duration_days": number|null,
                   "status": "start|continue|change|stop|null"}],
  "allergies": [{"substance": "", "category": "DRUG|FOOD|ENVIRONMENT|OTHER", "reaction": "short or null",
                 "severity": "MILD|MODERATE|SEVERE|ANAPHYLAXIS|null", "status": "ACTIVE|RESOLVED|NONE_KNOWN"}],
  "risk_factors": [{"factor": "SMOKING|TOBACCO_CHEWING|ALCOHOL|PHYSICAL_INACTIVITY|FAMILY_HISTORY|OCCUPATIONAL",
                    "status": "CURRENT|FORMER|NEVER|null", "detail": "<= 12 words",
                    "relation": "family history only: father|mother|brother|sister|...|null",
                    "condition": "family history only: what the relative had, or null"}],
  "vaccines": [{"vaccine_text": "as written incl. dose no.", "given_on": "YYYY-MM-DD|null"}]
}"""

COMMON_RULES = """Rules:
- Indian dates are DD/MM/YYYY. Convert to YYYY-MM-DD.
- "?", "r/o", "suspected", "probable", "provisional" => is_provisional true.
- "K/C/O", "known case of", "h/o" (of the patient) list existing conditions: include them as diagnoses.
- EXCLUDE negated findings ("no h/o seizures") and ruled-out conditions. Family history ("mother diabetic",
  "F/H of MI") is NOT a diagnosis: put it in risk_factors as FAMILY_HISTORY with relation and condition.
- Mark the main reason for this visit / admission is_primary true; other diagnoses false.
- Medicines: copy what is written; frequency patterns like 1-0-1, OD, BD, TDS, HS, SOS stay as written.
  Give the generic only when you are sure of the brand (Telma -> telmisartan, Glycomet -> metformin).
  "Stop", "discontinue", "omit" => status stop. Do not list medicines that were only advised to avoid.
- "NKDA" / "no known drug allergy" => one allergy with status NONE_KNOWN and substance "No known drug allergies".
- Habits: smoker / bidi / cigarettes => SMOKING; gutkha, khaini, zarda, paan masala => TOBACCO_CHEWING.
  "Ex-smoker", "quit" => FORMER; "non-smoker", "denies" => NEVER.
- Cancer: fill "oncology" only when the document states a cancer diagnosis, stage or status. Chemotherapy
  cycles, surgery and radiotherapy go in procedures (one entry per cycle when cycles are listed).
- Do NOT classify chronic/acute, control or severity. Do NOT add facts not present in the text.
- Use empty arrays / null when absent."""

CHILD_RULES = """Child-specific:
- Expand abbreviations: URTI, LRTI, AGE (acute gastroenteritis), AOM, WALRI, BA (bronchial asthma),
  UTI, TOF, VSD, ASD, PDA, CP, NS (nephrotic syndrome), FTT, IDA, SAM/MAM.
- Febrile seizure / febrile convulsion is NOT epilepsy. Wheeze / WALRI is NOT asthma unless asthma is written.
- Extract weight / height / head circumference into measurements; birth history from newborn discharge summaries."""

ADULT_RULES = """Adult-specific:
- Expand abbreviations: DM / T2DM (type 2 diabetes), HTN, CAD / IHD, CKD, COPD, CVA (stroke), MI / STEMI / NSTEMI,
  ACS, HF / CCF, AF, DKA, PTCA / PCI (coronary stent), CABG, MRM (mastectomy), Ca (carcinoma), TB / Koch's.
- Put BP (e.g. 150/90 mmHg), pulse, SpO2, temperature in vitals; weight / height in measurements.
- birth_history is null for adults."""

SYSTEM_PROMPT_TEMPLATE = """You extract structured clinical facts from Indian medical documents about {who}.
Return ONLY one JSON object, no prose, matching exactly this schema:
{schema}
{common}
{specific}"""


def system_prompt(adult: bool) -> str:
    return SYSTEM_PROMPT_TEMPLATE.format(who="an adult patient" if adult else "a child",
                                         schema=SCHEMA, common=COMMON_RULES,
                                         specific=ADULT_RULES if adult else CHILD_RULES)


SYSTEM_PROMPT = system_prompt(adult=False)   # kept for backwards compatibility


def build_user_prompt(doc_type: str, text: str, patient_dob: Optional[date]) -> str:
    hint = DOC_TYPE_HINTS.get(doc_type, DOC_TYPE_HINTS["OTHER"])
    dob = patient_dob.isoformat() if patient_dob else "unknown"
    return (f"Document type: {doc_type}\nHint: {hint}\nPatient's date of birth: {dob}\n"
            f"--- DOCUMENT TEXT ---\n{text}\n--- END ---")


# ------------------------------------------------------------------ LLM call
def ollama_chat(system: str, user: str, timeout: int = 180) -> str:
    import requests  # local import: services stay importable without requests in tests
    resp = requests.post(
        f"{OLLAMA_URL}/api/chat",
        json={"model": OLLAMA_MODEL, "stream": False, "format": "json",
              "options": {"temperature": 0, "num_ctx": 8192},
              "messages": [{"role": "system", "content": system},
                           {"role": "user", "content": user}]},
        timeout=timeout,
    )
    resp.raise_for_status()
    return resp.json()["message"]["content"]


def _parse_json(raw: str) -> dict:
    raw = re.sub(r"<think>.*?</think>", "", raw or "", flags=re.S).strip()
    raw = re.sub(r"^```(?:json)?|```$", "", raw, flags=re.M).strip()
    start, end = raw.find("{"), raw.rfind("}")
    if start < 0 or end < 0:
        raise ValueError("LLM returned no JSON object")
    return json.loads(raw[start:end + 1])


def _chunks(text: str, size: int = MAX_CHUNK_CHARS):
    if len(text) <= size:
        return [text]
    parts, buf = [], ""
    for para in re.split(r"\n\s*\n", text):
        if len(buf) + len(para) > size and buf:
            parts.append(buf)
            buf = ""
        buf += para + "\n\n"
    if buf.strip():
        parts.append(buf)
    return parts


def _merge(results):
    lists = ("measurements", "vitals", "diagnoses", "procedures", "labs", "medications",
             "allergies", "risk_factors", "vaccines")
    merged = {"document_date": None, "birth_history": None, "admission": None, "oncology": None,
              **{k: [] for k in lists}}
    for r in results:
        for k in ("document_date", "birth_history", "admission", "oncology"):
            merged[k] = merged[k] or r.get(k)
        for k in lists:
            merged[k].extend(r.get(k) or [])
    return merged


# ------------------------------------------------------------ normalisation
_DATE_FORMATS = ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%d/%m/%y", "%d-%b-%Y", "%d %b %Y")


def parse_date(value) -> Optional[date]:
    if not value or not isinstance(value, str):
        return None
    v = value.strip()
    for fmt in _DATE_FORMATS:
        try:
            return datetime.strptime(v, fmt).date()
        except ValueError:
            continue
    return None


def _num(v) -> Optional[float]:
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    m = re.search(r"-?\d+(\.\d+)?", str(v).replace(",", ""))
    return float(m.group()) if m else None


def normalise_weight(value, unit) -> Optional[float]:
    v = _num(value)
    if v is None:
        return None
    unit = (unit or "kg").lower()
    if unit.startswith("g") or v > 200:          # 3250 -> grams
        v = v / 1000
    elif unit.startswith("lb"):
        v = v * 0.45359237
    return round(v, 3)


def normalise_length(value, unit) -> Optional[float]:
    v = _num(value)
    if v is None:
        return None
    unit = (unit or "cm").lower()
    if unit in ("m", "mtr", "metre", "meter") or (v < 2.5 and unit != "in"):
        v = v * 100
    elif unit in ("in", "inch", "inches"):
        v = v * 2.54
    return round(v, 1)


def normalise_lab_value(analyte: str, value, unit: str) -> Optional[float]:
    v = _num(value)
    if v is None:
        return None
    u = (unit or "").lower().replace(" ", "")
    if analyte in ("PLATELETS_PER_UL", "WBC_PER_UL"):
        if "lakh" in u:
            v *= 100000
        elif any(t in u for t in ("10^3", "10³", "x10e3", "thou", "k/")) or (v < 1000 and analyte == "PLATELETS_PER_UL"):
            v *= 1000
    elif analyte == "HEMOGLOBIN_G_DL" and ("g/l" in u and "dl" not in u):
        v /= 10
    elif analyte == "GLUCOSE_MG_DL" and "mmol" in u:
        v *= 18.016
    elif analyte == "CREATININE_MG_DL" and ("mol" in u):          # µmol/L
        v /= 88.42
    elif analyte in ("LDL_MG_DL", "HDL_MG_DL", "TOTAL_CHOLESTEROL_MG_DL") and "mmol" in u:
        v *= 38.67
    elif analyte == "TRIGLYCERIDES_MG_DL" and "mmol" in u:
        v *= 88.57
    elif analyte == "HBA1C_PCT" and "mmol" in u:                  # IFCC mmol/mol -> NGSP %
        v = v / 10.929 + 2.15
    elif analyte == "TROPONIN_NG_L" and ("ng/ml" in u or "µg/l" in u or "ug/l" in u):
        v *= 1000
    return round(v, 2)


_KINDS = {"SURGERY", "CHEMOTHERAPY", "RADIOTHERAPY", "DIALYSIS", "CARDIAC_PROCEDURE", "ENDOSCOPY", "BIOPSY", "OTHER"}
_ONC_STATUS = {"NEW", "ON_TREATMENT", "STABLE", "REMISSION", "PROGRESSION", "RECURRENCE", "PALLIATIVE"}
_RF = {"SMOKING", "TOBACCO_CHEWING", "ALCOHOL", "PHYSICAL_INACTIVITY", "FAMILY_HISTORY", "OCCUPATIONAL"}


def _enum(v, allowed, default=None):
    v = (v or "").strip().upper().replace(" ", "_") if isinstance(v, str) else None
    return v if v in allowed else default


def _short(v, n):
    return (v or "").strip()[:n] if isinstance(v, str) else ""


def _in_range(v, rng):
    return v is not None and rng[0] <= v <= rng[1]


def normalise(raw: dict, dob: Optional[date], upload_date: date, cfg=None) -> dict:
    """Clean LLM output. Drops implausible values and records why in `warnings`."""
    cfg = cfg or load_config()
    ranges = cfg["growth"]["plausible_ranges"]
    warnings = []
    today = timezone.localdate()

    def valid_date(d):
        if d is None:
            return None
        if d > today or (dob and d < dob):
            warnings.append(f"date out of range: {d}")
            return None
        return d

    doc_date = valid_date(parse_date(raw.get("document_date")))
    date_source = "DOCUMENT" if doc_date else "UPLOAD"
    doc_date = doc_date or upload_date

    out = {"document_date": doc_date, "date_source": date_source, "birth_history": None,
           "measurements": [], "vitals": [], "diagnoses": [], "oncology": None, "admission": None,
           "procedures": [], "labs": [], "medications": [], "allergies": [], "risk_factors": [],
           "vaccines": [], "warnings": warnings}

    bh = raw.get("birth_history") or None
    if bh and any(bh.get(k) is not None for k in ("gestation_weeks", "birth_weight_kg", "nicu_admission")):
        gw = _num(bh.get("gestation_weeks"))
        bw = normalise_weight(bh.get("birth_weight_kg"), "kg")
        out["birth_history"] = {
            "gestation_weeks": gw if gw and 22 <= gw <= 44 else None,
            "birth_weight_kg": bw if bw and 0.4 <= bw <= 6.5 else None,
            "nicu_admission": bh.get("nicu_admission"),
            "nicu_days": int(_num(bh.get("nicu_days"))) if _num(bh.get("nicu_days")) is not None else None,
            "delivery": bh.get("delivery"),
            "notes": (bh.get("notes") or "")[:250] or None,
        }

    for m in raw.get("measurements") or []:
        rec = {
            "measured_on": valid_date(parse_date(m.get("measured_on"))) or doc_date,
            "weight_kg": normalise_weight(m.get("weight"), m.get("weight_unit")),
            "height_cm": normalise_length(m.get("height"), m.get("height_unit")),
            "head_circ_cm": normalise_length(m.get("head_circ"), m.get("head_circ_unit")),
        }
        for k in ("weight_kg", "height_cm", "head_circ_cm"):
            if rec[k] is not None and not _in_range(rec[k], ranges[k]):
                warnings.append(f"implausible {k}={rec[k]} dropped")
                rec[k] = None
        if any(rec[k] is not None for k in ("weight_kg", "height_cm", "head_circ_cm")):
            out["measurements"].append(rec)

    for d in raw.get("diagnoses") or []:
        if not d.get("is_current_patient_condition", True):
            continue
        cond = (d.get("condition") or "").strip()
        if not cond:
            continue
        out["diagnoses"].append({
            "condition_text": cond[:255],
            "icd10": (d.get("icd10_guess") or "").strip().upper()[:10] or None,
            "is_provisional": bool(d.get("is_provisional")),
            "is_primary": d.get("is_primary"),
            "evidence": (d.get("evidence") or "")[:255],
        })
    # exactly one primary per document: the first marked one, else the first diagnosis
    prim = next((i for i, d in enumerate(out["diagnoses"]) if d["is_primary"]), 0)
    for i, d in enumerate(out["diagnoses"]):
        d["is_primary"] = i == prim

    onc = raw.get("oncology") or None
    if isinstance(onc, dict) and any(onc.get(k) for k in ("icd10_guess", "site", "stage", "disease_status")):
        out["oncology"] = {
            "icd10": (onc.get("icd10_guess") or "").strip().upper()[:10] or None,
            "site": _short(onc.get("site"), 60) or None, "histology": _short(onc.get("histology"), 80) or None,
            "stage": _short(onc.get("stage"), 12) or None, "tnm": _short(onc.get("tnm"), 30) or None,
            "disease_status": _enum(onc.get("disease_status"), _ONC_STATUS),
            "intent": _enum(onc.get("intent"), {"CURATIVE", "PALLIATIVE"}),
        }

    from .vitals import plausible
    for v in raw.get("vitals") or []:
        t = _num(v.get("temperature"))
        if t is not None and ((v.get("temperature_unit") or "").upper() == "F" or t > 50):
            t = round((t - 32) * 5 / 9, 1)
        w = _num(v.get("waist"))
        if w is not None and (v.get("waist_unit") or "cm").lower().startswith("in"):
            w = round(w * 2.54, 1)
        rec = {"measured_on": valid_date(parse_date(v.get("measured_on"))) or doc_date,
               "systolic": _num(v.get("systolic")), "diastolic": _num(v.get("diastolic")),
               "pulse": _num(v.get("pulse")), "spo2": _num(v.get("spo2")), "temperature_c": t,
               "resp_rate": _num(v.get("resp_rate")), "waist_cm": w}
        for k in ("systolic", "diastolic", "pulse", "spo2", "temperature_c", "resp_rate", "waist_cm"):
            if not plausible(k, rec[k], cfg):
                warnings.append(f"implausible {k}={rec[k]} dropped")
                rec[k] = None
        if (rec["systolic"] is None) != (rec["diastolic"] is None):   # half a BP is not a BP
            rec["systolic"] = rec["diastolic"] = None
        if any(rec[k] is not None for k in rec if k != "measured_on"):
            out["vitals"].append(rec)

    for pr in raw.get("procedures") or []:
        name = _short(pr.get("name"), 150)
        if not name:
            continue
        cyc = _num(pr.get("cycle"))
        out["procedures"].append({
            "name": name, "kind": _enum(pr.get("kind"), _KINDS, "OTHER"),
            "performed_on": valid_date(parse_date(pr.get("performed_on"))) or doc_date,
            "end_on": valid_date(parse_date(pr.get("end_on"))),
            "cycle": int(cyc) if cyc and 0 < cyc < 100 else None,
            "related_icd10": (pr.get("for_icd10_guess") or "").strip().upper()[:10] or "",
            "details": _short(pr.get("details"), 150),
        })

    from .medications import resolve_drug
    for m in raw.get("medications") or []:
        text = _short(m.get("drug_text"), 120)
        if not text:
            continue
        r = resolve_drug(text, m.get("generic"), cfg)
        dur = _num(m.get("duration_days"))
        out["medications"].append({
            "drug_text": text, "generic_name": r["generic"][:80], "drug_class": r["class"][:60],
            "course_type": r["type"], "for_groups": r["for"], "is_known_drug": r["known"],
            "dose": _short(m.get("dose"), 40), "frequency": _short(m.get("frequency"), 40),
            "route": _short(m.get("route"), 20).lower(),
            "duration_days": int(dur) if dur and 0 < dur < 3650 else None,
            "status": (m.get("status") or "").lower() if (m.get("status") or "").lower() in ("start", "continue", "change", "stop") else "",
        })

    for a in raw.get("allergies") or []:
        status = _enum(a.get("status"), {"ACTIVE", "RESOLVED", "NONE_KNOWN"}, "ACTIVE")
        sub = _short(a.get("substance"), 100) or ("No known drug allergies" if status == "NONE_KNOWN" else "")
        if not sub:
            continue
        out["allergies"].append({
            "substance": sub, "category": _enum(a.get("category"), {"DRUG", "FOOD", "ENVIRONMENT", "OTHER"}, "OTHER"),
            "reaction": _short(a.get("reaction"), 120), "status": status,
            "severity": _enum(a.get("severity"), {"MILD", "MODERATE", "SEVERE", "ANAPHYLAXIS"}, ""),
        })

    for rf in raw.get("risk_factors") or []:
        factor = _enum(rf.get("factor"), _RF)
        if not factor:
            continue
        out["risk_factors"].append({
            "factor": factor, "status": _enum(rf.get("status"), {"CURRENT", "FORMER", "NEVER"}, ""),
            "detail": _short(rf.get("detail"), 120), "relation": _short(rf.get("relation"), 30).lower(),
            "condition": _short(rf.get("condition"), 120),
        })

    adm = raw.get("admission") or None
    if adm and (adm.get("admitted_on") or adm.get("ward")):
        out["admission"] = {
            "admitted_on": valid_date(parse_date(adm.get("admitted_on"))) or doc_date,
            "discharged_on": valid_date(parse_date(adm.get("discharged_on"))),
            "ward": (adm.get("ward") or "WARD").upper(),
            "evidence": (adm.get("evidence") or "")[:255],
        }

    for lab in raw.get("labs") or []:
        analyte = resolve_analyte(lab.get("test_name", ""), cfg)
        if not analyte:
            continue  # only configured analytes matter for the timeline
        val = normalise_lab_value(analyte, lab.get("value"), lab.get("unit"))
        if val is None:
            continue
        out["labs"].append({
            "analyte": analyte, "test_name": (lab.get("test_name") or "")[:100],
            "value": val, "unit_raw": (lab.get("unit") or "")[:30],
            "collected_on": valid_date(parse_date(lab.get("collected_on"))) or doc_date,
        })

    for v in raw.get("vaccines") or []:
        given = valid_date(parse_date(v.get("given_on")))
        if v.get("vaccine_text") and given:
            out["vaccines"].append({"vaccine_text": v["vaccine_text"][:100], "given_on": given})

    return out


def extract_document(text: str, doc_type: str, dob: Optional[date], upload_date: date,
                     llm: Optional[Callable[[str, str], str]] = None, cfg=None) -> dict:
    from .clinical_rules import is_adult
    cfg = cfg or load_config()
    llm = llm or ollama_chat
    adult = bool(dob) and is_adult((timezone.localdate() - dob).days, cfg)
    prompt = system_prompt(adult)
    results = []
    for chunk in _chunks(text or ""):
        raw = llm(prompt, build_user_prompt(doc_type, chunk, dob))
        try:
            results.append(_parse_json(raw))
        except (ValueError, json.JSONDecodeError) as exc:
            logger.warning("extraction JSON parse failed: %s", exc)
    if not results:
        raise ValueError("no parseable extraction output")
    return normalise(_merge(results), dob, upload_date, cfg)


def lab_severity(lab: dict, dob: date, cfg=None, sex=None) -> dict:
    age_days = (lab["collected_on"] - dob).days
    return evaluate_lab(lab["analyte"], lab["value"], age_days, cfg, sex=sex)
