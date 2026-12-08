"""
Assembles the timeline API payload from already-computed pieces.
Pure function - views.py fetches rows, converts them, and calls build_timeline().

Lane order (each lane appears only when it has data in the period):
  birth, growth (children) / weight & BMI (adults), vitals (BP), vaccines,
  chronic conditions (adults: complications nested under their parent; flare-ups, control bands, procedures and linked medicines drawn on the parent's lane),
  medicines (adults: one lane per drug class; short courses share one lane), short illnesses (recurrent first), other procedures, hospital & critical.
"""
import re
from datetime import date
from django.utils import timezone
from typing import List, Optional

from .clinical_rules import age_in_days, expand_groups, format_age, is_adult, oncology_groups
from .config import load_config
from .control import segments as control_segments
from .episodes import Episode

UNCONTROLLED = {"UNCONTROLLED", "G4", "G5", "PROGRESSION", "RECURRENCE"}


def short_label(text, cfg):
    """A row label for a condition: the diagnosis cut at the first configured separator (so "Faltering growth (failure to thrive) - R62.51 with
    inadequate breast milk intake" reads "Faltering growth"), stray ICD codes dropped, and capped at the configured length."""
    rules = cfg.get("timeline_labels", {})
    s = (text or "").strip()
    cut = min((i for i in (s.lower().find(w) for w in rules.get("cut_at", [])) if i > 0), default=len(s))
    short = re.sub(r"\b[A-Z]\d{2}(?:\.\d+)?\b", "", s[:cut]).strip(" -–—,;:")
    limit = rules.get("max_length", 34)
    if len(short) > limit:
        short = short[:max(short.rfind(" ", 0, limit), limit // 2)].rstrip(" -–—,;:") + "…"
    short = short or s
    return short[:1].upper() + short[1:]


def _overlaps(start: date, end: Optional[date], p_from: date, p_to: date) -> bool:
    return start <= p_to and (end or p_to) >= p_from


def _iso_overlaps(start: str, end: Optional[str], p_from: date, p_to: date) -> bool:
    return _overlaps(date.fromisoformat(start), date.fromisoformat(end) if end else None, p_from, p_to)


def _age_fields(dob: date, d: date) -> dict:
    days = age_in_days(dob, d)
    return {"age_days": days, "age_label": format_age(days)}


def build_timeline(*, dob: date, sex: str, p_from: date, p_to: date,
                   episodes: List[Episode], events_by_id: dict, recurrence: List[dict],
                   growth_points: List[dict], growth_alerts: List[dict],
                   immunization: dict, admissions: List[dict], critical_labs: List[dict],
                   birth_history: Optional[dict], audience: str = "guardian", cfg=None,
                   control: Optional[dict] = None, vitals: Optional[List[dict]] = None,
                   medications: Optional[List[dict]] = None, procedures: Optional[List[dict]] = None,
                   allergies: Optional[dict] = None, risk_factors: Optional[List[dict]] = None) -> dict:
    """
    events_by_id: {event_id: {"date": date, "severity": str, "document_id": int,
                              "condition_text": str, "is_verified": bool,
                              # doctor audience only (optional):
                              "icd10": str, "evidence": str, "is_provisional": bool}}

    audience="doctor" adds, without changing any guardian field:
      events[]   -> id, icd10, evidence, is_provisional   (ids drive verify / reject)
      episodes[] -> icd10_codes
      recurrence -> whatever the caller merged in (flag_id, acknowledged_at, age_max_days)
    growth_points: [{"measured_on": date, "age_months", "weight_kg": {...}, "height_cm": {...},
                     "head_circ_cm": {...}, "document_id"}]
    admissions: [{"admitted_on": date, "discharged_on": date|None, "ward": str, "document_id",
                  "reason": str|None, "is_critical": bool}]
    critical_labs: [{"date": date, "analyte", "value", "direction", "severity", "document_id"}]
    Adult inputs (all optional; a child simply has none): control {group: [assessment]}, vitals, medications (courses), procedures, allergies, risk_factors
    """
    cfg = cfg or load_config()
    labels = cfg.get("patient_labels", {})
    lbl = (lambda code: labels.get(code, code)) if audience == "guardian" else (lambda code: code)
    recurrent_groups = {r["group"]: r for r in recurrence}
    in_period = lambda d: p_from <= d <= p_to  # noqa: E731
    adult = is_adult(age_in_days(dob, p_to), cfg)
    control = control or {}
    medications = medications or []
    procedures = procedures or []
    onco = oncology_groups(cfg)
    tone_map = cfg.get("control_tone", {})

    lanes = []

    # 1. birth baseline (always shown, regardless of period)
    if birth_history:
        lanes.append({"id": "birth", "type": "birth", "label": "Birth",
                      "items": [{"date": dob.isoformat(), **birth_history}]})

    # 2. growth
    pts = [p for p in growth_points if in_period(p["measured_on"])]
    if pts:
        series = {"weight_kg": [], "height_cm": [], "head_circ_cm": []}
        if adult:
            series["bmi"] = []
        for p in pts:
            p_adult = is_adult(age_in_days(dob, p["measured_on"]), cfg)
            for k in ("weight_kg", "height_cm", "head_circ_cm"):
                m = p.get(k)
                if m and (m.get("z") is not None or (p_adult and m.get("value") is not None)):
                    series[k].append({"date": p["measured_on"].isoformat(),
                                      "age_months": p["age_months"], "value": m["value"],
                                      "z": m.get("z"), "percentile": m.get("percentile"),
                                      "flag": m.get("flag"), "document_id": p.get("document_id")})
            if adult and p.get("bmi") is not None:
                series["bmi"].append({"date": p["measured_on"].isoformat(), "value": p["bmi"],
                                      "category": p.get("bmi_category"), "document_id": p.get("document_id")})
        lanes.append({"id": "growth", "type": "growth", "label": "Weight & BMI" if adult else "Growth", "series": series,
                      "alerts": [a for a in growth_alerts
                                 if p_from.isoformat() <= a["to"] <= p_to.isoformat()]})

    # 3. vitals (blood pressure etc.)
    vit = [v for v in (vitals or []) if in_period(v["date"])]
    if vit:
        lanes.append({"id": "vitals", "type": "vitals", "label": "Blood pressure",
                      "items": [{**v, "date": v["date"].isoformat(),
                                 "bp": f"{v['systolic']}/{v['diastolic']}" if v.get("systolic") else None} for v in vit]})

    # 4. immunization
    imm_items = []
    for r in immunization.get("rows", []):
        when = r.get("given_on") or r.get("due_on")
        if not when:
            continue
        d = date.fromisoformat(when)
        if in_period(d) or r["status"] in ("OVERDUE", "DUE"):
            imm_items.append({**r, "date": d.isoformat(), "status_label": lbl(r["status"])})
    if imm_items:
        lanes.append({"id": "immunization", "type": "immunization", "label": "Vaccines",
                      "items": imm_items, "summary": immunization.get("summary"),
                      "unresolved": immunization.get("unresolved", [])})       # shots on a card whose vaccine could not be recognised: the app can say so

    # 5. conditions - chronic first, then acute groups (recurrent ones first)
    doctor = audience == "doctor"

    def episode_events(ep):
        evs = []
        for eid in ep.event_ids:
            e = events_by_id.get(eid)
            if e and in_period(e["date"]):
                ev = {"date": e["date"].isoformat(), "severity": e["severity"],
                      "severity_label": lbl(e["severity"]), "document_id": e.get("document_id"),
                      "text": e.get("condition_text"), "verified": e.get("is_verified", False),
                      **_age_fields(dob, e["date"])}
                if doctor:
                    ev.update(clinical_event_id=eid, icd10=e.get("icd10") or None, evidence=e.get("evidence") or None,
                              is_provisional=bool(e.get("is_provisional")), is_primary=e.get("is_primary", True))
                evs.append(ev)
        return evs

    def codes_of(ep):
        return sorted({events_by_id[i].get("icd10") for i in ep.event_ids if i in events_by_id and events_by_id[i].get("icd10")})

    def hover(episodes):
        """The full names and codes behind a (shortened, possibly merged) row label."""
        names = list(dict.fromkeys(e["_full"] for e in episodes))
        codes = sorted({c for e in episodes for c in e["_codes"]})
        return {"full_label": " / ".join(names), "codes": codes}

    def episode_item(ep):
        item = {**ep.as_dict(), "events": episode_events(ep),
                "onset_age": format_age(age_in_days(dob, ep.start)),
                "peak_severity_label": lbl(ep.peak_severity)}
        if adult:
            item["kind_label"] = lbl(ep.kind) if ep.kind in ("FLARE", "COMPLICATION") else None
        if doctor:
            item["icd10_codes"] = codes_of(ep)
        return item

    visible = [ep for ep in episodes if not (ep.is_provisional and audience == "guardian")
               and _overlaps(ep.start, ep.end, p_from, p_to)]
    keys = {ep.key: ep for ep in episodes}
    flares_by_parent = {}
    for ep in visible:
        if adult and ep.kind == "FLARE" and ep.parent_key in keys and keys[ep.parent_key].category == "CHRONIC":
            flares_by_parent.setdefault(ep.parent_key, []).append(ep)
    flare_keys = {e.key for es in flares_by_parent.values() for e in es}
    onco_present = [g for g in onco if g in keys]

    def proc_dict(p):
        return {**p, "date": p["date"].isoformat(), "end": p["end"].isoformat() if p.get("end") else None}

    def proc_in_period(p):
        return _overlaps(p["date"], p.get("end"), p_from, p_to)

    def linked_procedures(group, also=()):
        """Procedures for this condition, or for one of its flare-ups (a stent for a heart attack -> CAD lane)."""
        out = []
        for p in procedures:
            if not proc_in_period(p):
                continue
            hit = p.get("related_group") in ({group} | set(also)) or (
                group in onco and not p.get("related_group") and p["kind"] in ("CHEMOTHERAPY", "RADIOTHERAPY")
                and len(onco_present) == 1)
            if hit:
                out.append(proc_dict(p))
        return out

    def linked_meds(group):
        return [{"generic": c["generic"], "drug_class": c["drug_class"], "start": c["start"], "end": c["end"],
                 "active": c["active"], "dose": c["dose"]}
                for c in medications if group in expand_groups(c.get("for"), cfg)
                and _iso_overlaps(c["start"], c["end"], p_from, p_to)]

    used_procs = set()

    def adult_chronic_extras(ep):
        """Control bands, flare-ups, procedures and medicines drawn on an adult's chronic condition lane."""
        segs = control_segments(control.get(ep.group, []), min(p_to, timezone.localdate()), tone_map, labels if audience == "guardian" else {})
        segs = [s for s in segs if s["to"] >= p_from.isoformat() and s["from"] <= p_to.isoformat()]
        # control is drawn from diagnosis onwards: an LDL or eGFR taken years before the condition was diagnosed says nothing about how it was controlled
        # (the reading still sets the status at diagnosis, so the band is clipped, not dropped)
        ep_start = ep.start.isoformat()
        segs = [dict(s, **{"from": max(s["from"], ep_start)}) for s in segs if s["to"] > ep_start]
        flares = flares_by_parent.get(ep.key, [])
        flare_rec = next((recurrent_groups[f.group] for f in flares if f.group in recurrent_groups and recurrent_groups[f.group]["is_recurrent"]), None)
        procs = linked_procedures(ep.group, {f.group for f in flares})
        used_procs.update(p["id"] for p in procs if p.get("id"))
        latest = segs[-1] if segs else None
        parent = keys.get(ep.parent_key)
        return {"kind": ep.kind, "parent_lane": f"chronic:{parent.group}" if parent else None, "control": segs,
                "control_latest": ({"status": latest["status"], "label": latest["label"], "tone": latest["tone"], "value": latest["value"],
                                    "metric": latest["metric"], "since": latest["from"], "target": latest["target"]} if latest else None),
                "flares": [episode_item(f) for f in flares], "flare_recurrence": flare_rec,
                "procedures": procs, "medications": linked_meds(ep.group), "attributes": ep.attributes or None}

    chronic_by_label, acute_by_label = {}, {}
    for ep in visible:
        if ep.key in flare_keys:
            continue
        item = episode_item(ep)
        short = short_label(ep.label, cfg)
        bucket = chronic_by_label if ep.category == "CHRONIC" else acute_by_label
        lane = bucket.setdefault(short.lower(), {"label": short, "group": ep.group, "episodes": [], "recurrence": recurrent_groups.get(ep.group, {}),
                                                 "extras": adult_chronic_extras(ep) if adult and ep.category == "CHRONIC" else {},
                                                 "kind": ep.kind, "parent_lane": None})
        lane["episodes"].append({**item, "_full": ep.label, "_codes": codes_of(ep)})
        if recurrent_groups.get(ep.group, {}).get("is_recurrent"):
            lane["recurrence"] = recurrent_groups[ep.group]
        parent = keys.get(ep.parent_key)
        if adult and ep.category != "CHRONIC" and parent:
            lane["parent_lane"] = f"{'chronic' if parent.category == 'CHRONIC' else 'acute'}:{parent.group}"

    def clean(episodes):
        return [{k: v for k, v in e.items() if not k.startswith("_")} for e in episodes]

    chronic_lanes = []
    for key, data in chronic_by_label.items():
        episodes_here = sorted(data["episodes"], key=lambda e: e["start"])
        chronic_lanes.append({"id": f"chronic:{data['group']}", "type": "chronic", "label": data["label"], **hover(episodes_here),
                              "category_label": lbl("CHRONIC"), "episode": clean(episodes_here)[0], "episodes": clean(episodes_here), **data["extras"]})
    # complications directly under their parent
    ordered = []
    for lane in [l for l in chronic_lanes if not l.get("parent_lane")]:
        ordered.append(lane)
        ordered += [c for c in chronic_lanes if c.get("parent_lane") == lane["id"]]
    ordered += [l for l in chronic_lanes if l not in ordered]
    lanes.extend(ordered)

    # 6. medicines - one lane per class; short courses share one lane
    med_lanes = {}
    for c in medications:
        if not _iso_overlaps(c["start"], c["end"], p_from, p_to):
            continue
        med_lanes.setdefault("Short courses" if c["type"] == "SHORT" else c["drug_class"], []).append(c)
    for name in sorted(med_lanes, key=lambda k: (k == "Short courses", k)):
        lanes.append({"id": f"med:{name}", "type": "medication", "label": name, "items": med_lanes[name],
                      "active": any(c["active"] for c in med_lanes[name])})

    # 7. short illnesses
    acute_lanes = []
    for key, data in acute_by_label.items():
        rec = data["recurrence"]
        lane = {
            "id": f"acute:{data['group']}", "type": "acute", "label": data["label"], **hover(data["episodes"]),
            "is_recurrent": rec.get("is_recurrent", False),
            "recurrence": rec or None,
            "category_label": lbl("RECURRENT") if rec.get("is_recurrent") else lbl("ACUTE"),
            "episodes": clean(data["episodes"]),
        }
        if adult:
            lane.update(kind=data["kind"], parent_lane=data["parent_lane"])
        acute_lanes.append(lane)
    acute_lanes.sort(key=lambda l: (not l["is_recurrent"], -len(l["episodes"]), l["label"]))
    lanes.extend(acute_lanes)

    # 8. procedures not shown on a condition's lane
    other_procs = [proc_dict(p) for p in procedures if p.get("id") not in used_procs and proc_in_period(p)]
    if other_procs:
        lanes.append({"id": "procedures", "type": "procedure", "label": "Procedures", "items": other_procs})

    # 9. hospital stays + critical labs (adults: a readmission within N days of a discharge is flagged)
    readmits = set()
    if adult:
        readmit_days = cfg.get("readmission_days", 30)
        all_adm = sorted(admissions, key=lambda a: a["admitted_on"])
        for prev, cur in zip(all_adm, all_adm[1:]):
            if prev.get("discharged_on") and 0 <= (cur["admitted_on"] - prev["discharged_on"]).days <= readmit_days:
                readmits.add(cur["admitted_on"])
    stays = [a for a in admissions
             if _overlaps(a["admitted_on"], a.get("discharged_on"), p_from, p_to)]
    crit = [c for c in critical_labs if in_period(c["date"])]
    if stays or crit:
        items = [{"kind": "ADMISSION", "start": a["admitted_on"].isoformat(),
                  "end": a["discharged_on"].isoformat() if a.get("discharged_on") else None,
                  "ward": a["ward"], "reason": a.get("reason"), "is_critical": a["is_critical"],
                  **({"readmission": a["admitted_on"] in readmits} if adult else {}),
                  "label": lbl("CRITICAL") if a["is_critical"] else "Hospital stay",
                  "document_id": a.get("document_id"), **_age_fields(dob, a["admitted_on"])}
                 for a in stays]
        items += [{"kind": "LAB", "start": c["date"].isoformat(), "end": None,
                   "analyte": c["analyte"], "value": c["value"], "direction": c["direction"],
                   "label": lbl("CRITICAL_LAB"), "is_critical": True,
                   "document_id": c.get("document_id"), **_age_fields(dob, c["date"])}
                  for c in crit]
        lanes.append({"id": "hospital", "type": "hospital", "label": "Hospital & critical",
                      "items": sorted(items, key=lambda i: i["start"])})

    # summary for the count cards
    confirmed = [e for e in episodes if not e.is_provisional
                 and _overlaps(e.start, e.end, p_from, p_to)]
    latest_ctl = {g: rs[-1]["status"] for g, rs in control.items() if rs}
    summary = {
        "chronic_conditions": sum(1 for e in confirmed if e.category == "CHRONIC" and e.kind != "COMPLICATION"),
        "acute_episodes": sum(1 for e in confirmed if e.category == "ACUTE" and e.kind != "FLARE"),
        "recurrent_conditions": sum(1 for r in recurrence if r["is_recurrent"]),
        "hospital_stays": len(stays),
        "critical_events": sum(1 for a in stays if a["is_critical"]) + len(crit),
        "growth_flags": sum(1 for p in pts for k in ("weight_kg", "height_cm", "head_circ_cm")
                            if p.get(k) and p[k].get("flag")),
        "vaccines_overdue": immunization.get("summary", {}).get("overdue", 0),
        "vaccine_coverage_pct": immunization.get("summary", {}).get("coverage_pct"),
    }
    if adult:
        summary.update({
            "complications": sum(1 for e in confirmed if e.kind == "COMPLICATION"),
            "flares": sum(1 for e in confirmed if e.kind == "FLARE"),
            "readmissions": sum(1 for a in stays if a["admitted_on"] in readmits),
            "vaccines_due": immunization.get("summary", {}).get("due", 0),
            "active_medications": len([c for c in medications if c["active"] and c["type"] != "SHORT"]),
            "allergies": len([a for a in (allergies or {}).get("items", []) if a["status"] == "ACTIVE"]),
            "uncontrolled_conditions": sum(1 for g, s in latest_ctl.items() if s in UNCONTROLLED and any(e.group == g for e in confirmed)),
        })
    # reassurance notes for parents: only worth saying when the count looks high
    typical = [r for r in recurrence
               if r.get("context") == "typical for age" and r["episodes_last_12m"] >= 3]
    notes = [f"{r['episodes_last_12m']} episodes of {r['label'].lower()} in the last year "
             f"- this is typical for the child's age" for r in typical]

    payload = {
        "patient": {"dob": dob.isoformat(), "sex": sex,
                    "age_label": format_age(age_in_days(dob, p_to))},
        "profile": "adult" if adult else "pediatric",
        "period": {"from": p_from.isoformat(), "to": p_to.isoformat()},
        "audience": audience,
        "summary": summary,
        "notes": notes,
        "lanes": lanes,
    }
    if adult:
        if allergies is not None:
            payload["allergies"] = allergies
        if risk_factors is not None:
            payload["risk_factors"] = risk_factors
        if medications:
            payload["medications"] = [c for c in medications if c["active"] or _iso_overlaps(c["start"], c["end"], p_from, p_to)]
        latest_bp = next((v for v in reversed(vitals or []) if v.get("systolic")), None)
        if latest_bp:
            payload["latest_vitals"] = {**latest_bp, "date": latest_bp["date"].isoformat()}
    return payload
