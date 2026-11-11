"""Allergies and risk factors: many mentions across documents -> one current line each."""
import re
from typing import List

SEV = {"MILD": 1, "MODERATE": 2, "SEVERE": 3, "ANAPHYLAXIS": 4}


def substance_key(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


def summarise_allergies(rows: List[dict]) -> dict:
    """
    rows: [{"substance", "category", "reaction", "severity", "status", "recorded_on": date, "document_id", "id"}]
    -> {"items": [{substance, category, reaction, severity, status, first_recorded, last_recorded, document_ids}],
        "no_known_allergies": bool, "checked_on": iso|None}
    Latest statement wins for status; the most severe reaction ever recorded is kept.
    """
    items, nka_dates = {}, []
    for r in sorted(rows, key=lambda r: r["recorded_on"]):
        if (r.get("status") or "").upper() == "NONE_KNOWN":
            nka_dates.append(r["recorded_on"])
            continue
        k = substance_key(r["substance"])
        if not k:
            continue
        cur = items.get(k)
        if cur is None:
            cur = items[k] = {"substance": r["substance"], "category": r.get("category") or "OTHER",
                              "reaction": None, "severity": None, "status": "ACTIVE",
                              "first_recorded": r["recorded_on"].isoformat(), "document_ids": [], "ids": []}
        cur["last_recorded"] = r["recorded_on"].isoformat()
        cur["status"] = (r.get("status") or cur["status"]).upper()
        cur["reaction"] = r.get("reaction") or cur["reaction"]
        if SEV.get((r.get("severity") or "").upper(), 0) > SEV.get(cur["severity"] or "", 0):
            cur["severity"] = r["severity"].upper()
        if r.get("document_id"):
            cur["document_ids"].append(r["document_id"])
        if r.get("id"):
            cur["ids"].append(r["id"])
    active = [i for i in items.values() if i["status"] == "ACTIVE"]
    order = sorted(active, key=lambda i: (-SEV.get(i["severity"] or "", 0), i["substance"].lower()))
    order += [i for i in items.values() if i["status"] != "ACTIVE"]
    return {"items": order, "no_known_allergies": not active and bool(nka_dates),
            "checked_on": max(nka_dates).isoformat() if nka_dates else None}


def summarise_risk_factors(rows: List[dict], cfg=None) -> List[dict]:
    """
    rows: [{"factor", "status", "detail", "relation", "condition", "recorded_on": date, "document_id", "id"}]
    -> one line per factor (family history: per relation + condition), latest status first, with history.
    """
    from .config import load_config
    labels = (cfg or load_config()).get("risk_factors", {}).get("factors", {})
    out = {}
    for r in sorted(rows, key=lambda r: r["recorded_on"]):
        f = (r.get("factor") or "").upper()
        if not f:
            continue
        key = f if f != "FAMILY_HISTORY" else f"{f}:{(r.get('relation') or '').lower()}:{(r.get('condition') or '').lower()}"
        cur = out.setdefault(key, {"factor": f, "label": labels.get(f, {}).get("label", f.title()),
                                   "relation": r.get("relation"), "condition": r.get("condition"),
                                   "history": [], "document_ids": []})
        cur["status"] = (r.get("status") or cur.get("status") or "").upper() or None
        cur["detail"] = r.get("detail") or cur.get("detail")
        cur["recorded_on"] = r["recorded_on"].isoformat()
        cur["history"].append({"date": r["recorded_on"].isoformat(), "status": r.get("status"), "detail": r.get("detail")})
        if r.get("document_id"):
            cur["document_ids"].append(r["document_id"])
    rank = {"CURRENT": 0, "FORMER": 1, None: 2, "NEVER": 3}
    return sorted(out.values(), key=lambda x: (x["factor"] == "FAMILY_HISTORY", rank.get(x["status"], 2), x["label"]))
