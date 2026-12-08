"""
How well each chronic condition is controlled over time.

One assessment per measurement (each HbA1c, each BP reading, each oncology status statement);
a status stays valid until the next assessment, so the timeline draws coloured segments along
the condition's bar. Rules live in config["control_rules"] - nothing here is model judgement.
"""
from datetime import date, timedelta
from django.utils import timezone
from typing import Dict, List

from .clinical_rules import band_status, oncology_groups
from .config import load_config


def _bp_status(sys_, dia, bands):
    for b in bands:
        if ("sys_max" not in b or sys_ <= b["sys_max"]) and ("dia_max" not in b or dia <= b["dia_max"]):
            return b["status"]
    return None


def assess_control(episodes, labs: List[dict], vitals: List[dict], cfg=None) -> Dict[str, List[dict]]:
    """
    episodes: services.episodes.Episode list (chronic ones are assessed)
    labs:     [{"analyte", "value", "date", "id", "document_id"}]  (sorted or not)
    vitals:   [{"date", "systolic", "diastolic", "id", "document_id"}]
    -> {"T2DM": [{"date", "status", "metric", "value", "unit", "target", "source", "source_id", "document_id"}], ...}
    """
    cfg = cfg or load_config()
    rules = {k: v for k, v in cfg.get("control_rules", {}).items() if not k.startswith("_")}
    onco = oncology_groups(cfg)
    out: Dict[str, List[dict]] = {}
    by_group = {e.group: e for e in episodes if e.category == "CHRONIC"}

    for group, ep in by_group.items():
        rule = rules.get(group) or (rules.get("@ONCOLOGY") if group in onco else None)
        if not rule:
            continue
        rows = []
        metric = rule["metric"]
        if metric.startswith("lab:"):
            analyte = metric[4:]
            for l in sorted((x for x in labs if x["analyte"] == analyte), key=lambda x: x["date"]):
                st = band_status(l["value"], rule["bands"])
                if st:
                    rows.append({"date": l["date"], "status": st, "metric": analyte, "value": l["value"],
                                 "source": "lab", "source_id": l.get("id"), "document_id": l.get("document_id")})
        elif metric == "bp":
            for v in sorted((x for x in vitals if x.get("systolic") and x.get("diastolic")), key=lambda x: x["date"]):
                st = _bp_status(v["systolic"], v["diastolic"], rule["bands"])
                if st:
                    rows.append({"date": v["date"], "status": st, "metric": "BP",
                                 "value": f"{int(v['systolic'])}/{int(v['diastolic'])}",
                                 "source": "vital", "source_id": v.get("id"), "document_id": v.get("document_id")})
        elif metric == "flares":
            flares = sorted((e.start for e in episodes if e.group == rule["flare_group"] and not e.is_provisional))
            window = timedelta(days=rule.get("window_days", 365))
            # re-assess at each flare and 12 months after it (when it drops out of the window)
            points = sorted({ep.start, *flares, *(f + window for f in flares)})
            today = timezone.localdate()
            for p in points:
                if p < ep.start or p > today:
                    continue
                n = sum(1 for f in flares if p - window < f <= p)
                st = band_status(n, rule["bands"])
                if st and (not rows or rows[-1]["status"] != st):
                    rows.append({"date": p, "status": st, "metric": "FLARES_12M", "value": n,
                                 "source": "episodes", "source_id": None, "document_id": None})
        elif metric == "oncology":
            for h in ep.attribute_history:
                st = (h.get("disease_status") or "").upper() or None
                if st:
                    rows.append({"date": date.fromisoformat(h["date"]), "status": st, "metric": "DISEASE_STATUS",
                                 "value": h.get("stage"), "source": "document", "source_id": None, "document_id": None})
        for r in rows:
            r["target"] = rule.get("target")
            r["kind"] = rule.get("kind", "control")
        if rows:
            out[group] = rows
    return out


def segments(rows: List[dict], until: date, tone_map: dict, labels: dict = None) -> List[dict]:
    """Assessment points -> [{"from", "to", "status", "tone", "label", "value", "metric"}] for drawing."""
    segs = []
    rows = sorted(rows, key=lambda r: r["date"])
    for i, r in enumerate(rows):
        d = r["date"] if isinstance(r["date"], date) else date.fromisoformat(r["date"])
        nxt = rows[i + 1]["date"] if i + 1 < len(rows) else until
        nxt = nxt if isinstance(nxt, date) else date.fromisoformat(nxt)
        segs.append({"from": d.isoformat(), "to": max(d, nxt).isoformat(), "status": r["status"],
                     "tone": tone_map.get(r["status"], "acute"),
                     "label": (labels or {}).get(r["status"], r["status"]),
                     "value": r.get("value"), "metric": r.get("metric"), "target": r.get("target"),
                     "document_id": r.get("document_id")})
    return segs
