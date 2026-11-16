"""Personal details a patient (or their guardian) may edit: blood group, marital status, nationality, occupation, alternate mobile, address.
They live on the shared Patient record, so every hospital sees a change. Used by the portal profile and the family-member edit."""
import re

from core.api.response import error

PROFILE_DETAIL_FIELDS = ("blood_group", "marital_status", "nationality", "occupation", "alternate_mobile",
                         "address_line1", "address_line2", "city", "state", "pincode")
BLOOD_GROUPS = ("A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-")
MARITAL = ("Single", "Married", "Widowed", "Divorced")
_DETAIL_MAX = {"address_line1": 255, "address_line2": 255, "city": 100, "state": 100, "nationality": 50, "occupation": 100}


def profile_details_from(d):
    """{field: cleaned value} for the personal-detail fields present in the request data `d`. If one is invalid the result is
    {field: error Response}: the caller checks for a Response and returns it."""
    out = {}
    for key in PROFILE_DETAIL_FIELDS:
        if key not in d:
            continue
        raw = d.get(key)
        value = (raw or "").strip() if isinstance(raw, (str, type(None))) else str(raw).strip()
        if key == "blood_group" and value not in ("",) + BLOOD_GROUPS:
            return {key: error("Choose a blood group from the list.", errors={key: "Invalid."})}
        if key == "marital_status" and value not in ("",) + MARITAL:
            return {key: error("Choose a marital status from the list.", errors={key: "Invalid."})}
        if key == "alternate_mobile" and value and not re.match(r"^\d{10}$", value):
            return {key: error("Enter a valid 10-digit alternate mobile number.", errors={key: "Invalid format."})}
        if key == "pincode" and value and not re.match(r"^\d{6}$", value):
            return {key: error("Enter a valid 6-digit pincode.", errors={key: "Invalid format."})}
        if key in _DETAIL_MAX and len(value) > _DETAIL_MAX[key]:
            return {key: error("That is too long (at most %d characters)." % _DETAIL_MAX[key], errors={key: "Too long."})}
        out[key] = value
    return out
