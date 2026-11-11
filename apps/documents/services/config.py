"""
Config loader for the health timeline.

Two reviewed files, loaded once at process start (Atomwalk convention):
  config/pediatric_health_config.json   children (age bands, growth, IAP schedule, ...)
  config/adult_rules.json               adults (chronic disease, control, medicines, cancer, ...)
The adult file is merged on top: condition_groups / recurrence_rules / patient_labels are merged
key by key, lab_thresholds per analyte and age band; any other key is added.

Path resolution for the base file:
  1. explicit argument   2. settings.PEDIATRIC_HEALTH_CONFIG   3. env PEDIATRIC_HEALTH_CONFIG
  4. <package>/config/pediatric_health_config.json
The adult file is looked up next to the base file (or settings / env ADULT_RULES_CONFIG).
"""
import json
import os
from functools import lru_cache
from pathlib import Path

PACKAGE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_CONFIG_PATH = PACKAGE_DIR / "config" / "pediatric_health_config.json"
GROWTH_REFERENCE_DIR = PACKAGE_DIR / "config" / "growth_reference"
MERGE_BY_KEY = ("condition_groups", "recurrence_rules", "patient_labels")


def _setting(name):
    try:
        from django.conf import settings  # noqa: WPS433
        if settings.configured:
            return getattr(settings, name, None)
    except Exception:  # Django not installed / not configured (unit tests)
        pass
    return None


def _resolve_path(path=None):
    if path:
        return Path(path)
    p = _setting("PEDIATRIC_HEALTH_CONFIG") or os.environ.get("PEDIATRIC_HEALTH_CONFIG")
    return Path(p) if p else DEFAULT_CONFIG_PATH


def _adult_path(base: Path):
    p = _setting("ADULT_RULES_CONFIG") or os.environ.get("ADULT_RULES_CONFIG")
    return Path(p) if p else base.parent / "adult_rules.json"


def merge_config(base: dict, extra: dict) -> dict:
    out = dict(base)
    for key, val in extra.items():
        if key == "_meta":
            continue
        if key in MERGE_BY_KEY and isinstance(out.get(key), dict):
            out[key] = {**out[key], **val}
        elif key == "lab_thresholds" and isinstance(out.get(key), dict):
            labs = dict(out[key])
            for analyte, spec in val.items():
                if analyte in labs and isinstance(labs[analyte], dict):
                    merged = {**labs[analyte], **spec}
                    if "aliases" in labs[analyte] and "aliases" in spec:
                        merged["aliases"] = sorted(set(labs[analyte]["aliases"]) | set(spec["aliases"]))
                    labs[analyte] = merged
                else:
                    labs[analyte] = spec
            out[key] = labs
        else:
            out[key] = val
    return out


@lru_cache(maxsize=4)
def load_config(path=None, with_adult=True):
    base_path = _resolve_path(path)
    with open(base_path, encoding="utf-8") as fh:
        cfg = json.load(fh)
    adult = _adult_path(base_path)
    if with_adult and adult.exists():
        with open(adult, encoding="utf-8") as fh:
            cfg = merge_config(cfg, json.load(fh))
    _validate(cfg)
    return cfg


def _validate(cfg):
    required = ["age_bands", "lab_thresholds", "condition_groups",
                "recurrence_rules", "growth", "immunization_schedule"]
    missing = [k for k in required if k not in cfg]
    if missing:
        raise ValueError(f"health config missing keys: {missing}")
    groups = {k for k in cfg["condition_groups"] if not k.startswith("_")}
    unknown = [k for k in cfg["recurrence_rules"] if not k.startswith("_") and k not in groups]
    if unknown:
        raise ValueError(f"recurrence_rules reference unknown condition groups: {unknown}")
    for g, spec in cfg["condition_groups"].items():
        if g.startswith("_"):
            continue
        for p in spec.get("parent_groups", []):
            if p != "@ONCOLOGY" and p not in groups:
                raise ValueError(f"condition group {g}: unknown parent group {p}")
        if spec.get("implies") and spec["implies"] not in groups:
            raise ValueError(f"condition group {g}: implies unknown group {spec['implies']}")
    for g in cfg.get("control_rules", {}):
        if not g.startswith("_") and g != "@ONCOLOGY" and g not in groups:
            raise ValueError(f"control_rules: unknown condition group {g}")
