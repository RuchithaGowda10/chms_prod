"""Adult rules engine tests (no Django). Run: python -m pytest apps/documents/tests/tests_adult.py -q"""
from datetime import date, timedelta

import pytest

from apps.documents.services.clinical_rules import (classify_condition, egfr_ckd_epi_2021, evaluate_lab,
                                                      format_age, resolve_analyte)
from apps.documents.services.config import load_config
from apps.documents.services.control import assess_control, segments
from apps.documents.services.episodes import EventIn, build_episodes, detect_recurrence, recurrence_outcome
from apps.documents.services.immunization import adult_immunization_status
from apps.documents.services.medications import build_courses, resolve_drug
from apps.documents.services.records import summarise_allergies, summarise_risk_factors
from apps.documents.services.vitals import bmi, bmi_category, bp_category, evaluate_vitals

CFG = load_config()
DOB = date(1968, 5, 10)          # 58 years old in 2026
ADULT_DAYS = (date(2026, 1, 1) - DOB).days


def ev(i, d, icd, sev="NORMAL", prov=False, attrs=None):
    return EventIn(id=i, event_date=d, icd10=icd, severity=sev, is_provisional=prov, document_id=100 + i,
                   attributes=attrs or {})


# ----------------------------------------------------------------- classification
def test_adult_groups_and_links():
    assert classify_condition("E11.9", CFG)["group"] == "T2DM"
    c = classify_condition("E11.21", CFG)
    assert c["group"] == "DIABETIC_KIDNEY" and c["kind"] == "COMPLICATION" and c["parent_groups"][0] == "T2DM"
    assert classify_condition("E10.22", CFG)["parent_groups"][0] == "T1DM"          # stem decides the parent
    assert classify_condition("J44.1", CFG)["group"] == "COPD_EXACERBATION"
    assert classify_condition("I21.4", CFG)["implies"] == "CAD"
    assert classify_condition("C50.9", CFG)["group"] == "CANCER_BREAST"
    assert classify_condition("C78.0", CFG)["group"] == "METASTASIS"
    assert classify_condition("C22.0", CFG)["group"] == "CANCER_OTHER"
    assert classify_condition("O24.4", CFG)["group"] == "GESTATIONAL_DIABETES"
    assert classify_condition("H66.9", CFG)["group"] == "OTITIS_MEDIA"               # pediatric still intact
    assert format_age((date(2026, 3, 1) - DOB).days) == "57 y"


def test_sex_specific_labs_and_egfr():
    assert evaluate_lab("HEMOGLOBIN_G_DL", 12.5, ADULT_DAYS, CFG, sex="male")["severity"] == "ABNORMAL"
    assert evaluate_lab("HEMOGLOBIN_G_DL", 12.5, ADULT_DAYS, CFG, sex="female")["severity"] == "NORMAL"
    r = evaluate_lab("HEMOGLOBIN_G_DL", 12.5, ADULT_DAYS, CFG, sex="female")
    assert r["limits_key"] == "ADULT_female"
    assert evaluate_lab("HEMOGLOBIN_G_DL", 9.0, 300, CFG, sex="male")["limits_key"] == "INFANT"   # children unchanged
    assert resolve_analyte("HbA1c (Glycated Haemoglobin)", CFG) == "HBA1C_PCT"
    assert resolve_analyte("S. Creatinine", CFG) == "CREATININE_MG_DL"
    # CKD-EPI 2021 reference values: 60-year-old man, creatinine 1.0 -> ~86; woman 0.8 -> ~83
    assert egfr_ckd_epi_2021(1.0, 60, "male") == pytest.approx(86, abs=1.5)
    assert egfr_ckd_epi_2021(0.8, 60, "female") == pytest.approx(83, abs=1.5)
    assert egfr_ckd_epi_2021(1.0, 12, "male") is None


# ----------------------------------------------------------------- episodes
def test_flare_and_complication_link_to_parent():
    evs = [ev(1, date(2015, 3, 1), "E11.9"), ev(2, date(2019, 6, 1), "E11.21"),
           ev(3, date(2020, 1, 1), "J44.9"), ev(4, date(2024, 1, 5), "J44.1"), ev(5, date(2024, 11, 2), "J44.1")]
    eps = {e.key: e for e in build_episodes(evs, CFG)}
    assert eps["DIABETIC_KIDNEY"].parent_key == "T2DM" and eps["DIABETIC_KIDNEY"].kind == "COMPLICATION"
    flares = [e for e in eps.values() if e.group == "COPD_EXACERBATION"]
    assert len(flares) == 2 and all(f.parent_key == "COPD" and f.kind == "FLARE" for f in flares)
    rec = {r["group"]: r for r in detect_recurrence(list(eps.values()), DOB, date(2025, 1, 1), CFG)}
    assert rec["COPD_EXACERBATION"]["is_recurrent"]


def test_heart_attack_implies_cad_and_is_critical():
    eps = build_episodes([ev(1, date(2023, 8, 14), "I21.0")], CFG)
    cad = next(e for e in eps if e.group == "CAD")
    mi = next(e for e in eps if e.group == "HEART_ATTACK")
    assert cad.implied and cad.start == date(2023, 8, 14) and cad.end is None
    assert mi.parent_key == "CAD" and mi.peak_severity == "CRITICAL"


def test_oncology_attributes_latest_wins():
    evs = [ev(1, date(2024, 2, 1), "C50.4", attrs={"site": "Left breast", "stage": "IIA", "disease_status": "NEW"}),
           ev(2, date(2024, 9, 1), "C50.4", attrs={"disease_status": "ON_TREATMENT"}),
           ev(3, date(2025, 6, 1), "C50.4", attrs={"disease_status": "REMISSION"}),
           ev(4, date(2025, 7, 1), "C78.0")]
    eps = {e.group: e for e in build_episodes(evs, CFG)}
    bc = eps["CANCER_BREAST"]
    assert bc.attributes == {"site": "Left breast", "stage": "IIA", "disease_status": "REMISSION"}
    assert eps["METASTASIS"].parent_key == "CANCER_BREAST"
    ctl = assess_control(list(eps.values()), [], [], CFG)["CANCER_BREAST"]
    assert [c["status"] for c in ctl] == ["NEW", "ON_TREATMENT", "REMISSION"]


def test_recurrence_outcome_led_to_asthma():
    dob = date(2024, 2, 1)
    evs = [ev(1, date(2025, 10, 22), "R06.2"), ev(2, date(2026, 1, 14), "R06.2"), ev(3, date(2026, 4, 3), "R06.2"),
           ev(4, date(2026, 6, 12), "J45.909")]
    eps = build_episodes(evs, CFG)
    rec = next(r for r in detect_recurrence(eps, dob, date(2026, 10, 1), CFG) if r["group"] == "WHEEZE")
    out = recurrence_outcome(rec, eps, CFG)
    assert out == {"group": "ASTHMA", "label": "Asthma", "diagnosed_on": "2026-06-12", "episode_key": "ASTHMA"}


# ----------------------------------------------------------------- control
def test_control_from_labs_bp_and_flares():
    eps = build_episodes([ev(1, date(2015, 3, 1), "E11.9"), ev(2, date(2015, 3, 1), "I10"),
                          ev(3, date(2020, 1, 1), "N18.3"), ev(4, date(2020, 1, 1), "J44.9"),
                          ev(5, date(2024, 1, 5), "J44.1"), ev(6, date(2024, 3, 2), "J44.1")], CFG)
    labs = [{"analyte": "HBA1C_PCT", "value": v, "date": d, "id": i} for i, (d, v) in enumerate(
        [(date(2023, 1, 1), 9.4), (date(2023, 7, 1), 8.1), (date(2024, 1, 1), 6.8)])]
    labs += [{"analyte": "EGFR_ML_MIN", "value": 52, "date": date(2024, 1, 1)}]
    vitals = [{"date": date(2024, 1, 1), "systolic": 152, "diastolic": 94}, {"date": date(2024, 6, 1), "systolic": 132, "diastolic": 84}]
    ctl = assess_control(eps, labs, vitals, CFG)
    assert [c["status"] for c in ctl["T2DM"]] == ["UNCONTROLLED", "PARTIAL", "CONTROLLED"]
    assert [c["status"] for c in ctl["HYPERTENSION"]] == ["PARTIAL", "CONTROLLED"]
    assert ctl["CKD"][0]["status"] == "G3a"
    copd = [c["status"] for c in ctl["COPD"]]
    assert copd[:3] == ["CONTROLLED", "PARTIAL", "UNCONTROLLED"]
    segs = segments(ctl["T2DM"], date(2025, 1, 1), CFG["control_tone"], CFG["patient_labels"])
    assert segs[-1] == {**segs[-1], "from": "2024-01-01", "to": "2025-01-01", "tone": "good", "label": "On target"}


# ----------------------------------------------------------------- vitals
def test_bp_bmi_and_vitals():
    assert bp_category(150, 85, ADULT_DAYS, CFG)["code"] == "STAGE1"
    assert bp_category(185, 95, ADULT_DAYS, CFG)["severity"] == "CRITICAL"
    assert bp_category(118, 76, ADULT_DAYS, CFG)["code"] == "NORMAL"
    assert bp_category(130, 80, 3000, CFG) is None                       # child: not flagged
    assert bmi(72, 165) == 26.4 and bmi_category(26.4, ADULT_DAYS, CFG)["code"] == "OBESE"   # Asian cut-offs
    assert bmi_category(23.5, ADULT_DAYS, CFG)["code"] == "OVERWEIGHT"
    v = evaluate_vitals({"systolic": 128, "diastolic": 82, "pulse": 112, "spo2": 89}, ADULT_DAYS, CFG)
    assert v["pulse"] == "ABNORMAL" and v["spo2"] == "CRITICAL" and v["severity"] == "CRITICAL"


# ----------------------------------------------------------------- medicines
def test_drug_resolution_and_courses():
    assert resolve_drug("Tab. Telma 40 1-0-0")["generic"] == "telmisartan"
    assert resolve_drug("Inj Lantus 12 U HS")["class"] == "Insulin"
    assert resolve_drug("Glycomet GP 1", None)["generic"] == "metformin"
    assert resolve_drug("Zentel 400", "albendazole")["known"] is False
    mk = lambda i, d, g, dose=None, status=None, dur=None: {"id": i, "seen_on": d, "generic": g, "drug_class": resolve_drug(g)["class"],  # noqa: E731
                                                             "type": resolve_drug(g)["type"], "for": resolve_drug(g)["for"],
                                                             "dose": dose, "status": status, "duration_days": dur, "document_id": i}
    ms = [mk(1, date(2019, 3, 1), "telmisartan", "40 mg"), mk(2, date(2019, 8, 1), "telmisartan", "40 mg"),
          mk(3, date(2023, 4, 1), "telmisartan", "80 mg"), mk(4, date(2026, 9, 1), "telmisartan", "80 mg"),
          mk(5, date(2024, 1, 5), "azithromycin", "500 mg", dur=5),
          mk(6, date(2020, 1, 1), "glimepiride", "1 mg"), mk(7, date(2020, 5, 1), "glimepiride", "2 mg", status="stop")]
    cs = {(c["generic"], c["start"]): c for c in build_courses(ms, date(2026, 10, 1), CFG)}
    telma = [c for k, c in cs.items() if k[0] == "telmisartan"]
    assert len(telma) == 3          # gap Aug 2019 -> Apr 2023 > 180 days, and Apr 2023 -> Sep 2026 also > 180 days
    last = cs[("telmisartan", "2026-09-01")]
    assert last["active"] and last["end"] is None
    assert cs[("azithromycin", "2024-01-05")]["end"] == "2024-01-10" and not cs[("azithromycin", "2024-01-05")]["active"]
    glim = cs[("glimepiride", "2020-01-01")]
    assert glim["stopped"] and glim["end"] == "2020-05-01" and glim["dose_changes"][0]["to"] == "2 mg"


# ----------------------------------------------------------------- records
def test_allergies_and_risk_factors():
    a = summarise_allergies([
        {"substance": "Penicillin", "category": "DRUG", "reaction": "rash", "severity": "MODERATE", "status": "ACTIVE", "recorded_on": date(2020, 1, 1)},
        {"substance": "penicillin", "category": "DRUG", "reaction": "swelling of lips", "severity": "SEVERE", "status": "ACTIVE", "recorded_on": date(2023, 1, 1)},
        {"substance": "No known drug allergies", "status": "NONE_KNOWN", "recorded_on": date(2024, 1, 1)},
    ])
    assert len(a["items"]) == 1 and a["items"][0]["severity"] == "SEVERE" and not a["no_known_allergies"]
    assert summarise_allergies([{"substance": "NKDA", "status": "NONE_KNOWN", "recorded_on": date(2024, 1, 1)}])["no_known_allergies"]
    rf = summarise_risk_factors([
        {"factor": "SMOKING", "status": "CURRENT", "detail": "10 bidis/day", "recorded_on": date(2018, 1, 1)},
        {"factor": "SMOKING", "status": "FORMER", "detail": "quit 2023", "recorded_on": date(2024, 1, 1)},
        {"factor": "FAMILY_HISTORY", "relation": "father", "condition": "heart attack at 52", "recorded_on": date(2024, 1, 1)},
        {"factor": "TOBACCO_CHEWING", "status": "CURRENT", "detail": "gutkha", "recorded_on": date(2024, 1, 1)},
    ], CFG)
    assert [r["factor"] for r in rf] == ["TOBACCO_CHEWING", "SMOKING", "FAMILY_HISTORY"]
    assert rf[1]["status"] == "FORMER" and len(rf[1]["history"]) == 2


# ----------------------------------------------------------------- adult vaccines
def test_adult_vaccine_reminders():
    given = [{"vaccine_text": "Influvac 2025", "given_on": date(2025, 10, 1)},
             {"vaccine_text": "Td vaccine", "given_on": date(2012, 5, 1)},
             {"vaccine_text": "Prevenar 13", "given_on": date(2022, 2, 1)}]
    st = adult_immunization_status(DOB, given, date(2026, 11, 7), ["T2DM", "COPD"], CFG)
    rows = {r["code"]: r for r in st["rows"]}
    assert rows["FLU_ANNUAL"]["status"] == "DUE"                     # due 1 Oct 2026, within 90-day grace
    assert rows["TD_10Y"]["status"] == "OVERDUE"
    assert rows["PNEUMO"]["status"] == "GIVEN"                       # once, because of diabetes / COPD
    assert rows["ZOSTER"]["status"] == "DUE" and rows["ZOSTER"]["reason"] == "age"
    assert "HEPB_ADULT" not in rows                                  # no CKD / liver disease
