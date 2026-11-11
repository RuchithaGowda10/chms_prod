"""Blood pressure, pulse, SpO2 and BMI classification (adults). Pure functions, config driven."""
from typing import Optional

from .clinical_rules import SEVERITY_ORDER, is_adult
from .config import load_config


def _vcfg(cfg):
    return (cfg or load_config()).get("vitals", {})


def bp_category(systolic: Optional[float], diastolic: Optional[float], age_days: int, cfg=None) -> Optional[dict]:
    """-> {"code": "STAGE1", "label": "Raised", "severity": "ABNORMAL"}; None for children or missing values."""
    cfg = cfg or load_config()
    if systolic is None or diastolic is None or not is_adult(age_days, cfg):
        return None
    for c in _vcfg(cfg).get("bp_categories", []):
        hit_s = "sys_min" in c and systolic >= c["sys_min"]
        hit_d = "dia_min" in c and diastolic >= c["dia_min"]
        if hit_s or hit_d or ("sys_min" not in c and "dia_min" not in c):
            return {"code": c["code"], "label": c["label"], "severity": c["severity"]}
    return None


def _limit_severity(value, limits):
    if value is None or not limits:
        return None
    if "critical_low" in limits and value < limits["critical_low"]:
        return "CRITICAL"
    if "critical_high" in limits and value > limits["critical_high"]:
        return "CRITICAL"
    if ("low" in limits and value < limits["low"]) or ("high" in limits and value > limits["high"]):
        return "ABNORMAL"
    return "NORMAL"


def evaluate_vitals(v: dict, age_days: int, cfg=None) -> dict:
    """
    v: {"systolic", "diastolic", "pulse", "spo2", ...}
    -> {"bp": {...}|None, "pulse": "NORMAL"|..., "spo2": ..., "severity": worst}
    Pulse / SpO2 limits are adult values; children are not flagged here.
    """
    cfg = cfg or load_config()
    vc = _vcfg(cfg)
    adult = is_adult(age_days, cfg)
    bp = bp_category(v.get("systolic"), v.get("diastolic"), age_days, cfg)
    pulse = _limit_severity(v.get("pulse"), vc.get("pulse")) if adult else None
    spo2 = _limit_severity(v.get("spo2"), vc.get("spo2"))
    sev = [s for s in (bp and bp["severity"], pulse, spo2) if s]
    worst = max(sev, key=lambda s: SEVERITY_ORDER[s]) if sev else "NORMAL"
    return {"bp": bp, "pulse": pulse, "spo2": spo2, "severity": worst}


def bmi(weight_kg: Optional[float], height_cm: Optional[float]) -> Optional[float]:
    if not weight_kg or not height_cm or height_cm < 50:
        return None
    return round(weight_kg / (height_cm / 100) ** 2, 1)


def bmi_category(value: Optional[float], age_days: int, cfg=None) -> Optional[dict]:
    """Asian-Indian adult cut-offs (overweight from 23, obese from 25). Children use growth charts instead."""
    cfg = cfg or load_config()
    if value is None or not is_adult(age_days, cfg):
        return None
    for c in _vcfg(cfg).get("bmi_categories_asian", []):
        if "max" not in c or value <= c["max"]:
            return {"code": c["code"], "label": c["label"]}
    return None


def plausible(field: str, value, cfg=None) -> bool:
    rng = _vcfg(cfg).get("plausible", {}).get(field)
    return value is None or rng is None or rng[0] <= value <= rng[1]
