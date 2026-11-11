"""
Medicines: resolve what was written ("Telma 40 1-0-0") to a generic and class, then merge
mentions across documents into treatment courses ("telmisartan, Mar 2019 - today, dose raised
to 80 mg in 2023"). Pure functions; the dictionary is config["medications"]["drugs"].
"""
import re
from datetime import date, timedelta
from typing import List, Optional

from .clinical_rules import expand_groups
from .config import load_config


def _mcfg(cfg):
    return (cfg or load_config()).get("medications", {"drugs": {}, "gap_days": {}, "active_within_days": {}})


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9\- ]", " ", (s or "").lower()).strip()


def resolve_drug(drug_text: str, generic_hint: Optional[str] = None, cfg=None) -> dict:
    """
    -> {"generic": "telmisartan", "class": "BP - ARB", "for": [...], "type": "CHRONIC", "known": True}
    Order: the LLM's generic if it is in the dictionary, then the longest generic / brand alias found
    as a whole word in the written text. Unknown drugs keep the LLM generic (or the text) as class "Other".
    """
    drugs = _mcfg(cfg)["drugs"]
    hint = _norm(generic_hint)
    if hint in drugs:
        return {"generic": hint, **_spec(drugs[hint]), "known": True}
    text = f" {_norm(drug_text)} "
    best, best_len = None, 0
    for generic, spec in drugs.items():
        for name in [generic, *spec.get("aliases", [])]:
            n = _norm(name)
            if n and re.search(rf"(?<![a-z0-9]){re.escape(n)}(?![a-z0-9])", text) and len(n) > best_len:
                best, best_len = generic, len(n)
    if best:
        return {"generic": best, **_spec(drugs[best]), "known": True}
    fallback = hint or _norm(drug_text).split(" ")[0] or "unknown"
    return {"generic": fallback, "class": "Other", "for": [], "type": "CHRONIC", "known": False}


def _spec(spec):
    return {"class": spec["class"], "for": spec.get("for", []), "type": spec.get("type", "CHRONIC")}


def build_courses(mentions: List[dict], as_of: date, cfg=None) -> List[dict]:
    """
    mentions: [{"id", "seen_on": date, "generic", "drug_class", "type", "for", "drug_text", "dose",
                "frequency", "duration_days", "status", "document_id"}]
    -> courses sorted active first, then by start:
       {"generic", "drug_class", "type", "for", "start", "end", "last_seen", "active", "stopped",
        "dose", "frequency", "drug_text", "mentions", "document_ids", "dose_changes": [{"date","dose"}]}
    A written "stop" ends the course on that date.
    """
    m = _mcfg(cfg)
    gap = m.get("gap_days", {})
    active_win = m.get("active_within_days", {})
    by_generic = {}
    for x in sorted(mentions, key=lambda x: (x["seen_on"], x.get("id") or 0)):
        by_generic.setdefault(x["generic"], []).append(x)

    courses = []
    for generic, xs in by_generic.items():
        cur = None
        for x in xs:
            typ = x.get("type") or "CHRONIC"
            if cur is None or (x["seen_on"] - cur["_end"]).days > gap.get(typ, 1095) or cur["stopped"]:
                cur = {"generic": generic, "drug_class": x.get("drug_class") or "Other", "type": typ,
                       "for": x.get("for") or [], "start": x["seen_on"], "_end": x["seen_on"],
                       "last_seen": x["seen_on"], "dose": None, "frequency": None, "drug_text": x.get("drug_text"),
                       "mentions": 0, "document_ids": [], "dose_changes": [], "stopped": False, "mention_ids": []}
                courses.append(cur)
            cur["mentions"] += 1
            cur["last_seen"] = x["seen_on"]
            if x.get("id"):
                cur["mention_ids"].append(x["id"])
            end = x["seen_on"] + timedelta(days=int(x.get("duration_days") or 0))
            cur["_end"] = max(cur["_end"], end)
            if x.get("document_id"):
                cur["document_ids"].append(x["document_id"])
            if x.get("dose") and x["dose"] != cur["dose"]:
                if cur["dose"] is not None:
                    cur["dose_changes"].append({"date": x["seen_on"].isoformat(), "from": cur["dose"], "to": x["dose"]})
                cur["dose"] = x["dose"]
            cur["frequency"] = x.get("frequency") or cur["frequency"]
            cur["drug_text"] = x.get("drug_text") or cur["drug_text"]
            if (x.get("status") or "").lower() == "stop":
                cur["stopped"] = True
                cur["_end"] = x["seen_on"]

    out = []
    for c in courses:
        end = c.pop("_end")
        active = not c["stopped"] and (as_of - end).days <= active_win.get(c["type"], 365)
        out.append({**c, "start": c["start"].isoformat(), "end": None if active else end.isoformat(),
                    "last_seen": c["last_seen"].isoformat(), "active": active,
                    "document_ids": sorted(set(c["document_ids"]))})
    return sorted(out, key=lambda c: (not c["active"], c["drug_class"], c["start"]))


def courses_for_group(courses: List[dict], group: str, cfg=None) -> List[dict]:
    return [c for c in courses if group in expand_groups(c.get("for"), cfg)]
