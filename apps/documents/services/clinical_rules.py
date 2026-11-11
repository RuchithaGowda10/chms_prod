"""
Deterministic clinical rules: age bands, condition grouping, lab thresholds,
critical-keyword detection. No Django imports - unit-testable on its own.

The LLM only *extracts* facts. Every judgement (chronic vs acute, critical or
not, recurrent or not) is made here from the reviewed config, so the numbers
on the timeline are reproducible and auditable.
"""
import re
from datetime import date
from typing import Optional

from .config import load_config

SEVERITY_ORDER = {"NORMAL": 0, "MILD": 1, "ABNORMAL": 2, "CRITICAL": 3}


# --------------------------------------------------------------------------- age
def age_in_days(dob: date, on: date) -> int:
    return (on - dob).days


def age_in_months(dob: date, on: date) -> float:
    """Fractional months using the WHO convention (30.4375 days per month)."""
    return age_in_days(dob, on) / 30.4375


def age_band(age_days: int, cfg=None) -> str:
    cfg = cfg or load_config()
    for band in cfg["age_bands"]:
        if band["min_days"] <= age_days <= band["max_days"]:
            return band["code"]
    return cfg["age_bands"][-1]["code"]


def is_adult(age_days: int, cfg=None) -> bool:
    cfg = cfg or load_config()
    return age_days >= cfg.get("adult_from_days", 6575)


def format_age(age_days: int) -> str:
    """Human label as pediatricians say it: '12 days', '7 months', '2 y 3 m'."""
    if age_days < 0:
        return "before birth"
    if age_days == 0:
        return "Birth"
    if age_days <= 28:
        return f"{age_days} day{'s' if age_days != 1 else ''}"
    if age_days < 16 * 7 and age_days % 7 == 0:   # vaccine-style "6 weeks", "14 weeks"
        return f"{age_days // 7} weeks"
    months = int(age_days / 30.4375)
    if months < 24:
        return f"{months} month{'s' if months != 1 else ''}"
    years, rem = divmod(months, 12)
    if years >= 18:                       # adults: whole years only
        return f"{years} y"
    return f"{years} y {rem} m" if rem else f"{years} y"


# ------------------------------------------------------------ condition groups
def _group_items(cfg):
    return {k: v for k, v in cfg["condition_groups"].items() if not k.startswith("_")}


def normalise_icd(code: Optional[str]) -> str:
    if not code:
        return ""
    code = code.strip().upper().replace(" ", "")
    # "J069" -> "J06.9"
    if re.fullmatch(r"[A-Z]\d{3,4}", code):
        code = f"{code[:3]}.{code[3:]}"
    return code


def condition_group_for_icd(icd10: Optional[str], cfg=None) -> Optional[str]:
    """Longest matching ICD prefix wins (so 'K90.0' beats a broader 'K')."""
    cfg = cfg or load_config()
    code = normalise_icd(icd10)
    if not code:
        return None
    best, best_len = None, -1
    for group, spec in _group_items(cfg).items():
        for prefix in spec["icd_prefixes"]:
            p = prefix.upper()
            if code.startswith(p) and len(p) > best_len:
                best, best_len = group, len(p)
    return best


def classify_condition(icd10: Optional[str], cfg=None) -> dict:
    """
    -> {"group": "ASTHMA", "label": "Asthma", "category": "CHRONIC", "merge_days": None}
    Unknown codes default to ACUTE with their own ICD 3-char stem as the group,
    so they still get episode grouping; they are surfaced for config review.
    """
    cfg = cfg or load_config()
    group = condition_group_for_icd(icd10, cfg)
    if group:
        spec = cfg["condition_groups"][group]
        parents = list(spec.get("parent_groups", []))
        if spec.get("parent_from_stem"):
            # E11.2 -> parent is whatever group the 3-character stem belongs to (E11 -> T2DM)
            stem_group = condition_group_for_icd(normalise_icd(icd10)[:3], cfg)
            if stem_group and stem_group != group:
                parents = [stem_group] + [p for p in parents if p != stem_group]
        return {
            "group": group,
            "label": spec["label"],
            "category": spec["category"],
            "merge_days": spec.get("merge_days", cfg.get("default_acute_merge_days", 14)),
            "known": True,
            "kind": spec.get("kind", "ILLNESS"),
            "parent_groups": parents,
            "implies": spec.get("implies"),
            "severity_floor": spec.get("severity_floor"),
        }
    stem = normalise_icd(icd10)[:3] or "UNCODED"
    return {
        "group": f"ICD_{stem}",
        "label": None,
        "category": "ACUTE",
        "merge_days": cfg.get("default_acute_merge_days", 14),
        "known": False,
        "kind": "ILLNESS", "parent_groups": [], "implies": None, "severity_floor": None,
    }


def oncology_groups(cfg=None) -> set:
    cfg = cfg or load_config()
    return {g for g, s in cfg["condition_groups"].items() if not g.startswith("_") and s.get("kind") == "ONCOLOGY"}


def expand_groups(groups, cfg=None) -> set:
    """['T2DM', '@ONCOLOGY'] -> {'T2DM', 'CANCER_BREAST', ...}"""
    out = set()
    for g in groups or []:
        out |= oncology_groups(cfg) if g == "@ONCOLOGY" else {g}
    return out


# ------------------------------------------------------------------ lab values
def resolve_analyte(test_name: str, cfg=None) -> Optional[str]:
    cfg = cfg or load_config()
    name = re.sub(r"[^a-z0-9 .\-]", "", (test_name or "").lower()).strip()
    if not name:
        return None
    best, best_len = None, 0
    for analyte, spec in cfg["lab_thresholds"].items():
        if analyte.startswith("_"):
            continue
        for alias in spec.get("aliases", []):
            a = alias.lower()
            # whole-word match; longest alias wins ("total bilirubin" over "bilirubin")
            if re.search(rf"(^|\b){re.escape(a)}(\b|$)", name) and len(a) > best_len:
                best, best_len = analyte, len(a)
    return best


def evaluate_lab(analyte: str, value: float, age_days: int, cfg=None, sex: Optional[str] = None) -> dict:
    """
    -> {"severity": "CRITICAL"|"ABNORMAL"|"NORMAL", "direction": "LOW"|"HIGH"|None,
        "band": "INFANT", "limits": {...}, "limits_key": "ADULT_female"}
    Lookup order: <BAND>_<sex>, <BAND>, DEFAULT_<sex>, DEFAULT.
    """
    cfg = cfg or load_config()
    spec = cfg["lab_thresholds"].get(analyte)
    if spec is None or value is None:
        return {"severity": "NORMAL", "direction": None, "band": None, "limits": {}, "limits_key": None}
    band = age_band(age_days, cfg)
    keys = [f"{band}_{sex}" if sex else None, band, f"DEFAULT_{sex}" if sex else None, "DEFAULT"]
    limits_key = next((k for k in keys if k and isinstance(spec.get(k), dict)), None)
    limits = spec.get(limits_key, {}) if limits_key else {}
    sev, direction = "NORMAL", None
    if "critical_low" in limits and value < limits["critical_low"]:
        sev, direction = "CRITICAL", "LOW"
    elif "critical_high" in limits and value > limits["critical_high"]:
        sev, direction = "CRITICAL", "HIGH"
    elif "low" in limits and value < limits["low"]:
        sev, direction = "ABNORMAL", "LOW"
    elif "high" in limits and value > limits["high"]:
        sev, direction = "ABNORMAL", "HIGH"
    return {"severity": sev, "direction": direction, "band": band, "limits": limits, "limits_key": limits_key}


def egfr_ckd_epi_2021(creatinine_mg_dl: float, age_years: float, sex: str) -> Optional[float]:
    """CKD-EPI 2021 (race-free) eGFR in mL/min/1.73m². Adults only."""
    if not creatinine_mg_dl or creatinine_mg_dl <= 0 or age_years < 18 or sex not in ("male", "female"):
        return None
    female = sex == "female"
    k, a = (0.7, -0.241) if female else (0.9, -0.302)
    r = creatinine_mg_dl / k
    egfr = 142 * min(r, 1) ** a * max(r, 1) ** -1.200 * 0.9938 ** age_years * (1.012 if female else 1)
    return round(egfr, 1)


def band_status(value, bands):
    """First band whose min/max (inclusive, missing = open) contains value -> its status."""
    if value is None:
        return None
    for b in bands:
        if ("min" not in b or value >= b["min"]) and ("max" not in b or value <= b["max"]):
            return b["status"]
    return None


# ----------------------------------------------------------- critical keywords
def find_critical_keywords(text: str, cfg=None) -> list:
    """Whole-word, case-insensitive. Skips negated mentions ('no ICU stay', 'not intubated')."""
    cfg = cfg or load_config()
    if not text:
        return []
    lowered = text.lower()
    hits = []
    for term in cfg["critical_keywords"]["terms"]:
        for m in re.finditer(rf"\b{re.escape(term.lower())}\b", lowered):
            window = lowered[max(0, m.start() - 25):m.start()]
            if re.search(r"\b(no|not|without|nil|denies|never)\b[^.;]*$", window):
                continue
            hits.append(term)
            break
    return sorted(set(hits))


def max_severity(*severities) -> str:
    vals = [s for s in severities if s]
    return max(vals, key=lambda s: SEVERITY_ORDER.get(s, 0)) if vals else "NORMAL"
