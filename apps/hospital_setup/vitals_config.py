"""apps/hospital_setup/vitals_config.py — which vitals a department captures, and the checks on what is entered.

Every department keeps its list in Department.vitals_config. A new or existing department starts with STANDARD (the readings the nurse form
has always shown). The standard readings are "system" items: their code, unit, type and limits are fixed here, because BMI, growth charts and
the colour flags read them; the admin can rename them, reorder them, switch them off or make them required. Anything else the admin adds is a
"custom" item, stored on the visit in Vitals.values under its own code with its unit and label copied in, so old readings keep their meaning
even if the setup changes later."""

import copy
import re
from decimal import Decimal, InvalidOperation

# The readings stored under their own code in Vitals.values and read as Vitals.<code> (unit, whole number or one decimal place).
CORE = {
    "systolic_bp":           ("mmHg", False),
    "diastolic_bp":          ("mmHg", False),
    "pulse_rate":            ("bpm", False),
    "temperature":           ("°F", True),
    "spo2":                  ("%", False),
    "respiratory_rate":      ("/min", False),
    "blood_sugar_rbs":       ("mg/dL", False),
    "weight_kg":             ("kg", True),
    "height_cm":             ("cm", True),
    "head_circumference_cm": ("cm", True),
}

TYPES = ("integer", "decimal", "choice", "yesno", "text")     # what an admin can pick for a custom reading ("bp" is the standard pair only)

# The standard list, in the order the form has always shown it. Respiratory rate was never on the form, so it starts switched off.
STANDARD = [
    {"code": "bp",                    "label": "Blood Pressure",     "unit": "mmHg",  "type": "bp"},
    {"code": "pulse_rate",            "label": "Pulse Rate",         "unit": "bpm",   "type": "integer", "min": 20, "max": 300, "placeholder": "72"},
    {"code": "spo2",                  "label": "SpO₂",               "unit": "%",     "type": "integer", "min": 30, "max": 100, "placeholder": "98"},
    {"code": "temperature",           "label": "Temperature",        "unit": "°F",    "type": "decimal", "min": 80, "max": 115, "placeholder": "98.6"},
    {"code": "weight_kg",             "label": "Weight",             "unit": "kg",    "type": "decimal", "min": 0.3, "max": 500, "placeholder": "70"},
    {"code": "height_cm",             "label": "Height",             "unit": "cm",    "type": "decimal", "min": 20, "max": 260, "placeholder": "170"},
    {"code": "blood_sugar_rbs",       "label": "Blood Sugar (RBS)",  "unit": "mg/dL", "type": "integer", "min": 10, "max": 1500, "placeholder": "90"},
    {"code": "head_circumference_cm", "label": "Head Circumference", "unit": "cm",    "type": "decimal", "min": 15, "max": 80, "placeholder": "43", "minors_only": True},
    {"code": "respiratory_rate",      "label": "Respiratory Rate",   "unit": "/min",  "type": "integer", "min": 4, "max": 90, "placeholder": "16", "enabled": False},
]
for _item in STANDARD:
    _item.setdefault("enabled", True)
    _item.update(system=True, required=False)
_STANDARD_BY_CODE = {i["code"]: i for i in STANDARD}
_LOCKED = ("unit", "type", "min", "max", "minors_only", "placeholder", "system")        # what the admin cannot change on a standard item
_CODE = re.compile(r"^[a-z][a-z0-9_]{1,29}$")
_RESERVED = set(CORE) | {"bp", "bmi", "nurse_notes", "chief_complaint", "extra_values"}


def default_vitals_config():
    """The list a department starts with (also the model field default, so existing departments are filled with it by the migration)."""
    return copy.deepcopy(STANDARD)


def department_config(department):
    """The department's list, with any standard item it lacks added at the end switched off (so a newer standard reading appears in the setup)."""
    items = copy.deepcopy(getattr(department, "vitals_config", None) or default_vitals_config())
    have = {i.get("code") for i in items}
    items += [{**copy.deepcopy(s), "enabled": False} for s in STANDARD if s["code"] not in have]
    return items


def appointment_config(appointment):
    """The list that applies to a visit: its department's."""
    place = getattr(appointment, "branch_department", None)
    return department_config(place.department if place is not None else None)


def clean_config(items):
    """Check the list an admin sends. Returns (clean list, {index: error}). Standard items keep their fixed settings whatever is sent."""
    if not isinstance(items, list):
        return None, {"items": "Send a list of vitals."}
    out, errors, seen = [], {}, set()
    for n, raw in enumerate(items):
        if not isinstance(raw, dict):
            errors[n] = "Each vital must be an object."
            continue
        code = str(raw.get("code") or "").strip().lower()
        label = str(raw.get("label") or "").strip()[:60]
        if code in seen:
            errors[n] = f"'{code}' is listed twice."
            continue
        seen.add(code)
        if code in _STANDARD_BY_CODE:
            item = copy.deepcopy(_STANDARD_BY_CODE[code])
            item.update(label=label or item["label"], enabled=bool(raw.get("enabled", True)), required=bool(raw.get("required", False)))
            out.append(item)
            continue
        if not _CODE.match(code) or code in _RESERVED:
            errors[n] = "Use a short code of lower-case letters, digits and _ (for example pain_score), not one the system uses."
            continue
        if not label:
            errors[n] = "Give the vital a name."
            continue
        kind = raw.get("type")
        if kind not in TYPES:
            errors[n] = f"Pick a type: {', '.join(TYPES)}."
            continue
        item = {"code": code, "label": label, "unit": str(raw.get("unit") or "").strip()[:20], "type": kind,
                "enabled": bool(raw.get("enabled", True)), "required": bool(raw.get("required", False)), "system": False}
        if kind in ("integer", "decimal"):
            try:
                low = _num(raw.get("min")); high = _num(raw.get("max"))
                normal = raw.get("normal") or []
                normal = [_num(normal[0]), _num(normal[1])] if len(normal) == 2 else []
            except (InvalidOperation, ValueError, TypeError, IndexError):
                errors[n] = "Limits must be numbers."
                continue
            if low is not None and high is not None and low >= high:
                errors[n] = "The lowest allowed value must be below the highest."
                continue
            if normal and None not in normal and normal[0] > normal[1]:
                errors[n] = "The normal range must run from low to high."
                continue
            item.update(min=low, max=high)
            if normal and normal != [None, None]:
                item["normal"] = normal
        if kind == "choice":
            choices = [str(c).strip()[:40] for c in (raw.get("choices") or []) if str(c).strip()]
            if len(choices) < 2:
                errors[n] = "A choice needs at least two options."
                continue
            item["choices"] = list(dict.fromkeys(choices))
        out.append(item)
    missing = [s for s in STANDARD if s["code"] not in seen]              # standard items cannot be deleted, only switched off
    out += [{**copy.deepcopy(s), "enabled": False} for s in missing]
    return out, errors


def _num(value):
    if value in (None, ""):
        return None
    number = Decimal(str(value))
    return int(number) if number == number.to_integral_value() else float(number)


def clean_extra(config, values):
    """Check the custom readings a visit sends ({code: value}) against the department's list. Returns ({code: stored entry}, {code: error}).
    An empty value is simply left out."""
    by_code = {i["code"]: i for i in config if not i.get("system")}
    out, errors = {}, {}
    if not isinstance(values, dict):
        return out, {"extra_values": "Send the readings as {code: value}."}
    for code, value in values.items():
        item = by_code.get(code)
        if item is None:
            errors[code] = "This reading is not set up for the department."
            continue
        if value in (None, "") or (isinstance(value, str) and not value.strip()):
            continue
        kind, label = item["type"], item["label"]
        if kind in ("integer", "decimal"):
            try:
                number = Decimal(str(value))
            except InvalidOperation:
                errors[code] = f"{label} must be a number."
                continue
            if kind == "integer" and number != number.to_integral_value():
                errors[code] = f"{label} must be a whole number."
                continue
            if item.get("min") is not None and number < Decimal(str(item["min"])) or item.get("max") is not None and number > Decimal(str(item["max"])):
                errors[code] = f"{label} must be between {item.get('min', '…')} and {item.get('max', '…')}."
                continue
            stored = int(number) if kind == "integer" else float(number)
        elif kind == "choice":
            if value not in item.get("choices", []):
                errors[code] = f"Pick one of the options for {label}."
                continue
            stored = value
        elif kind == "yesno":
            if not isinstance(value, bool) and str(value).lower() not in ("true", "false", "yes", "no"):
                errors[code] = f"{label} must be yes or no."
                continue
            stored = value if isinstance(value, bool) else str(value).lower() in ("true", "yes")
        else:
            stored = str(value).strip()[:200]
        out[code] = {"v": stored, "unit": item.get("unit", ""), "label": label}
    return out, errors


def missing_required(config, core_data, extra, *, is_minor):
    """The names of the required readings left empty."""
    missing = []
    for item in config:
        if not (item.get("enabled") and item.get("required")) or (item.get("minors_only") and not is_minor):
            continue
        code = item["code"]
        if code == "bp":
            filled = core_data.get("systolic_bp") is not None and core_data.get("diastolic_bp") is not None
        elif item.get("system"):
            filled = core_data.get(code) not in (None, "")
        else:
            filled = code in extra
        if not filled:
            missing.append(item["label"])
    return missing


def _reading(code):
    """vitals.<code> for a standard reading: read from and written to Vitals.values, as a whole number or a one-place Decimal like the old column."""
    unit, decimal = CORE[code]

    def get(self):
        entry = (self.values or {}).get(code)
        value = entry.get("v") if isinstance(entry, dict) else None
        if value is None:
            return None
        return Decimal(str(value)).quantize(Decimal("0.1")) if decimal else int(value)

    def set(self, value):
        values = dict(self.values or {})
        if value in (None, ""):
            values.pop(code, None)
        else:
            values[code] = {"v": float(value) if decimal else int(value), "unit": unit}
        self.values = values

    return property(get, set)


class VitalsReadings:
    """Mixed into apps.hospital_patients.models.Vitals. These are NOT database columns: each reads and writes one entry of Vitals.values, so the
    code that read the old columns (vitals.weight_kg, vitals.pulse_rate, ...) works unchanged."""
    systolic_bp           = _reading("systolic_bp")
    diastolic_bp          = _reading("diastolic_bp")
    pulse_rate            = _reading("pulse_rate")
    temperature           = _reading("temperature")
    spo2                  = _reading("spo2")
    respiratory_rate      = _reading("respiratory_rate")
    blood_sugar_rbs       = _reading("blood_sugar_rbs")
    weight_kg             = _reading("weight_kg")
    height_cm             = _reading("height_cm")
    head_circumference_cm = _reading("head_circumference_cm")

    @property
    def extra_values(self):
        """The department's own readings (everything that is not a standard one)."""
        return {code: entry for code, entry in (self.values or {}).items() if code not in CORE}

    @extra_values.setter
    def extra_values(self, entries):
        self.values = {**{c: e for c, e in (self.values or {}).items() if c in CORE}, **(entries or {})}


def legacy_values(fields):
    """Vitals.values from a row in the old column format (seed files written before the columns became one field)."""
    out = {}
    for code, (unit, decimal) in CORE.items():
        value = fields.get(code)
        if value not in (None, ""):
            out[code] = {"v": float(value) if decimal else int(float(value)), "unit": unit}
    return out
