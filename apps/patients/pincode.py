"""Pincode lookup for address forms: a 6-digit pincode gives the state, the district and the local area names.

The data comes from India Post's All India Pincode Directory through the free public service at api.postalpincode.in (not run by India Post,
so it can be slow or down). The browser never calls it: this endpoint does, remembers each answer for 30 days, and falls back to an
"unavailable" answer so the form simply lets the person type the city and state themselves. Only the pincode is sent, never anything about the
patient. To swap in our own table later, change `lookup_pincode` only.
"""
import re
from collections import Counter

import requests
from django.core.cache import cache
from rest_framework.views import APIView

from core.api.permissions import IsPatient
from core.api.response import error, success

PINCODE_SERVICE = "https://api.postalpincode.in/pincode/{pin}"
FOUND_CACHE_SECONDS = 30 * 24 * 3600
MISSING_CACHE_SECONDS = 24 * 3600


# India Post's directory still uses the old spellings for many districts. People write the official names, so these are shown instead.
CURRENT_NAMES = {
    "Bangalore": "Bengaluru", "Belgaum": "Belagavi", "Bellary": "Ballari", "Bijapur": "Vijayapura", "Chikmagalur": "Chikkamagaluru",
    "Gulbarga": "Kalaburagi", "Mysore": "Mysuru", "Shimoga": "Shivamogga", "Tumkur": "Tumakuru", "Mangalore": "Mangaluru",
    "Bombay": "Mumbai", "Madras": "Chennai", "Calcutta": "Kolkata", "Poona": "Pune", "Gurgaon": "Gurugram", "Baroda": "Vadodara",
    "Allahabad": "Prayagraj", "Cochin": "Kochi", "Trivandrum": "Thiruvananthapuram", "Vizag": "Visakhapatnam", "Calicut": "Kozhikode",
    "Pondicherry": "Puducherry", "Ahmadnagar": "Ahilyanagar", "Aurangabad": "Chhatrapati Sambhajinagar", "Osmanabad": "Dharashiv",
}
_OLD_NAME = re.compile(r"\b(" + "|".join(map(re.escape, CURRENT_NAMES)) + r")\b")


def current_name(name):
    """The district name as it is written today ("Bangalore Rural" -> "Bengaluru Rural")."""
    return _OLD_NAME.sub(lambda m: CURRENT_NAMES[m.group(1)], name or "")


def lookup_pincode(pin):
    """{"found": bool, "pincode", "state", "district", "districts": [...], "areas": [...]}. Raises requests.RequestException if the service can't be reached."""
    key = f"pincode:v4:{pin}"
    cached = cache.get(key)
    if cached is not None:
        return cached
    resp = requests.get(PINCODE_SERVICE.format(pin=pin), timeout=4, headers={"User-Agent": "Atomwalk-HMS/1.0"})
    resp.raise_for_status()
    body = resp.json()
    offices = (body[0].get("PostOffice") if body and isinstance(body, list) else None) or []
    if not offices:
        result = {"found": False, "pincode": pin}
        cache.set(key, result, MISSING_CACHE_SECONDS)
        return result
    # Offices that deliver are the neighbourhoods people live in; the others are things like a company's own post office ("Wipro Limited").
    delivering = [o for o in offices if o.get("DeliveryStatus") == "Delivery"] or offices
    areas = list(dict.fromkeys(o["Name"].strip() for o in delivering if (o.get("Name") or "").strip()))
    blocks = [o["Block"] for o in offices if o.get("Block")]
    state = Counter(o.get("State") for o in offices if o.get("State")).most_common(1)
    districts = list(dict.fromkeys(current_name(o["District"]) for o in offices if o.get("District")))
    result = {
        "found": True,
        "pincode": pin,
        "state": state[0][0] if state else "",
        "district": Counter(current_name(o.get("District")) for o in offices if o.get("District")).most_common(1)[0][0] if districts else "",
        "districts": districts,
        "block": current_name(Counter(blocks).most_common(1)[0][0]) if blocks else "",
        "areas": areas,
    }
    cache.set(key, result, FOUND_CACHE_SECONDS)
    return result


class PortalPincodeLookupView(APIView):
    """GET /api/v1/portal/pincode/<pin>/ -> the state, district and area names for that pincode."""
    permission_classes = [IsPatient]

    def get(self, request, pin):
        if not re.match(r"^\d{6}$", pin or ""):
            return error("Enter a 6-digit pincode.", errors={"pincode": "Invalid format."})
        try:
            return success(data=lookup_pincode(pin))
        except (requests.RequestException, ValueError):
            return error("The pincode service isn't reachable right now. You can type the city and state yourself.", status=503)
