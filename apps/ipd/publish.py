"""apps/ipd/publish.py — a signed discharge summary reaches the patient's record like any report: the PDF (from the hospital's discharge_summary template)
in the hospital's folder and the patient's, a medical_documents row (source "discharge"), an extraction row written by the system itself (engine "issued",
nothing read by the LLM) and the timeline's fact rows: the stay band, diagnoses, procedures, medicines on discharge, and the stay's readings, one per day.

The timeline shows an inpatient's readings once a day: the day's last valid reading (a ward takes them every few hours), and a child's growth once a day."""
import logging

from django.utils import timezone

logger = logging.getLogger(__name__)

FREQUENCY_TEXT = {"od": "Once daily", "bd": "Twice daily", "td": "Three times daily", "qid": "Four times daily", "sos": "As needed",
                  "stat": "Immediately", "nocte": "At night", "mane": "In the morning"}


def daily_readings(db, admission):
    """(vitals, measurements) in the extraction format, one of each per day: the day's last valid reading of the stay."""
    from apps.hospital_patients.models import Vitals

    last = {}
    for row in Vitals.objects.using(db).filter(admission=admission, visit_type=Vitals.VISIT_IP, status=Vitals.STATUS_VALID).order_by("recorded_at"):
        last[timezone.localtime(row.recorded_at).date()] = row
    vitals, measurements = [], []
    for day, row in sorted(last.items()):
        number = lambda v: float(v) if v is not None else None
        reading = {"measured_on": str(day), "systolic": number(row.systolic_bp), "diastolic": number(row.diastolic_bp), "pulse": number(row.pulse_rate),
                   "spo2": number(row.spo2), "temperature": number(row.temperature), "temperature_unit": "C", "resp_rate": number(row.respiratory_rate)}
        if any(v is not None for k, v in reading.items() if k not in ("measured_on", "temperature_unit")):
            vitals.append(reading)
        if row.weight_kg or row.height_cm or row.head_circumference_cm:
            measurements.append({"measured_on": str(day), "weight": number(row.weight_kg), "weight_unit": "kg", "height": number(row.height_cm),
                                 "height_unit": "cm", "head_circ": number(row.head_circumference_cm), "head_circ_unit": "cm"})
    return vitals, measurements


def summary_context(db, hospital_id, summary):
    """The variables of the discharge_summary template."""
    from apps.hospital_master.models import Hospital
    from apps.hospital_setup.document_templates import hospital_block, patient_block

    admission = summary.admission
    content = summary.content or {}
    hospital = Hospital.objects.using("default").filter(pk=hospital_id).first()
    when = lambda dt: timezone.localtime(dt).strftime("%d %b %Y, %I:%M %p") if dt else ""
    from apps.ipd.models import Admission
    return {
        **hospital_block(hospital.name if hospital else "", admission.branch_department.branch),
        "patient": patient_block(admission.patient),
        "admission_number": admission.admission_number or "", "department": admission.branch_department.department.name,
        "admitted_at": when(admission.admitted_at), "discharged_at": when(admission.discharged_at),
        "discharge_type": dict(Admission.DISCHARGE_CHOICES).get(admission.discharge_type, ""),
        "doctor_name": admission.attending_doctor.get_full_name(), "doctor_reg_no": getattr(admission.attending_doctor, "registration_no", "") or "",
        "reason": admission.reason,
        "diagnoses": [{"code": d.get("icd10_guess") or "", "description": d.get("condition") or "", "is_primary": bool(d.get("is_primary"))}
                      for d in content.get("diagnoses") or []],
        "procedures": [{"name": p.get("name"), "date": p.get("performed_on") or "", "details": p.get("details") or ""} for p in content.get("procedures") or []],
        "investigations": [{"name": i.get("test_name"), "date": i.get("requested_on") or ""} for i in content.get("investigations") or []],
        "medications": [{"drug_name": m.get("drug_text"), "details": " · ".join(filter(None, [m.get("dose"), FREQUENCY_TEXT.get(m.get("frequency"), m.get("frequency")),
                                                                                       m.get("route"), f"× {m['duration_days']}d" if m.get("duration_days") else ""]))}
                        for m in content.get("medications") or []],
        "sections": [{"title": x.get("title"), "text": x.get("text") or ""} for x in summary.sections if (x.get("text") or "").strip()],
        "follow_up_days": summary.follow_up_in_days or "",
        "signed_by": summary.signed_by.get_full_name() if summary.signed_by_id else "", "signed_at": when(summary.signed_at),
    }


def summary_text(context):
    """The summary as plain text, kept as the extraction's text so search and the record read it like any report."""
    lines = [f"Discharge summary {context['admission_number']}", f"Admitted {context['admitted_at']}; discharged {context['discharged_at']}",
             "Diagnoses: " + "; ".join(d["description"] for d in context["diagnoses"])]
    lines += [f"{x['title']}: {x['text']}" for x in context["sections"]]
    lines += ["Medicines on discharge: " + "; ".join(f"{m['drug_name']} {m['details']}" for m in context["medications"])]
    return "\n".join(lines)


def publish_discharge_summary(db, hospital_id, summary_id):
    """Publish a signed summary of a discharged stay once (a second call finds the document and stops). Returns the shared document."""
    from apps.documents import integration as ig
    from apps.documents.lib_processing import _jsonable, persist_extraction, rebuild_patient
    from apps.documents.models import DocumentExtraction, MedicalDocument
    from apps.documents.services.config import load_config
    from apps.documents.services.extraction import normalise
    from apps.hospital_setup.document_templates import render_document
    from apps.ipd.models import DischargeSummary
    from apps.opd.archive import store_issued_pdf

    summary = (DischargeSummary.objects.using(db).select_related("admission__patient", "admission__branch_department__branch",
                                                                  "admission__branch_department__department", "admission__attending_doctor", "signed_by")
               .get(pk=summary_id))
    admission = summary.admission
    if not summary.is_signed or admission.discharged_at is None or not admission.patient.awpid:
        return None
    source_id = f"{db}:discharge:{summary.pk}"
    from apps.documents.lib_documents import source_uuid
    existing = MedicalDocument.objects.using("default").filter(source_type=MedicalDocument.Source.DISCHARGE, source_id=source_uuid(source_id)).first()
    if existing is not None:
        return existing

    # the readings and the stay's end are final now: refresh what the system gathered, keep what the doctor wrote
    from apps.ipd.services import gather_content
    content = {**gather_content(db, admission), **{k: v for k, v in (summary.content or {}).items() if k in ("diagnoses", "medications")}}
    DischargeSummary.objects.using(db).filter(pk=summary.pk).update(content=content)
    summary.content = content

    context = summary_context(db, hospital_id, summary)
    pdf = render_document(db, "discharge_summary", context)
    discharged_on = timezone.localtime(admission.discharged_at).date()
    _row, shared = store_issued_pdf(
        pdf, db, admission.patient, hospital_id, folder="discharge-summaries", category="discharge-summary", doc_type="discharge_summary",
        event_type="discharge", event_at=admission.discharged_at, source_type=MedicalDocument.Source.DISCHARGE, source_id=source_id,
        name=f"Discharge Summary {admission.admission_number} — {discharged_on:%d %b %Y}.pdf", document_date=discharged_on, read_facts=False)

    cfg = load_config()
    dob, _ = ig.patient_dob_sex(shared.patient)
    raw = {**content, "document_date": str(discharged_on)}
    result = normalise(raw, dob, discharged_on, cfg)
    text = summary_text(context)
    if dob is not None:
        persist_extraction(shared, dob, "DISCHARGE_SUMMARY", text, result, cfg, sex=ig.patient_sex(shared.patient))
    DocumentExtraction.objects.using("default").update_or_create(document=shared, defaults={
        "extracted_text": text, "engine": DocumentExtraction.Engine.ISSUED, "status": DocumentExtraction.Status.DONE,
        "normalised": {**_jsonable(result), "doc_type": "DISCHARGE_SUMMARY", "issued": True}, "processed_at": timezone.now()})
    try:
        rebuild_patient(shared.patient_id)
    except Exception:
        logger.exception("ipd: rebuilding the timeline of patient %s failed", shared.patient_id)
    return shared
