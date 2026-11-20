/** The vitals form the nurse fills in, shared by the nurse's Vitals page and the doctor's Vitals tab in a consultation. */
import { useState } from "react";
import { useToast } from "../../hooks/useToast";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";

const NUM_FIELDS = ["systolic_bp", "diastolic_bp", "pulse_rate", "spo2", "temperature", "weight_kg", "height_cm", "head_circumference_cm", "blood_sugar_rbs"];

export function VitalInput({ label, unit, name, value, onChange, placeholder }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <label style={{ fontSize: 12, fontWeight: 600, color: "var(--color-text-muted)" }}>
        {label} {unit && <span style={{ fontWeight: 400 }}>({unit})</span>}
      </label>
      <input className="form-input" type="number" step="any" name={name} value={value} onChange={onChange}
        placeholder={placeholder || "—"} style={{ textAlign: "center" }} />
    </div>
  );
}

const blank = (initial = {}) => Object.fromEntries([...NUM_FIELDS, "chief_complaint", "nurse_notes"].map((k) => [k, initial[k] ?? ""]));

/** appointmentId: the visit the readings belong to. initial: values to start from. isMinor: also asks for head circumference.
 *  extra: anything to show between the readings and the notes. onSaved(): called after a successful save. */
export default function VitalsEntryForm({ appointmentId, initial, isMinor = false, extra = null, notesLabel = "Notes", notesPlaceholder = "Any observations (optional)…", submitLabel = "Save vitals", onSaved, onCancel }) {
  const { toastSuccess, toastApiError } = useToast();
  const [form, setForm] = useState(() => blank(initial));
  const [saving, setSaving] = useState(false);

  const handleChange = (e) => { const { name, value } = e.target; setForm((f) => ({ ...f, [name]: value })); };
  const bpValid = !form.systolic_bp || !form.diastolic_bp || parseInt(form.systolic_bp, 10) > parseInt(form.diastolic_bp, 10);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const vitals = {};
      NUM_FIELDS.forEach((f) => { if (form[f] !== "" && form[f] !== null) vitals[f] = parseFloat(form[f]); });
      if (form.chief_complaint) vitals.chief_complaint = form.chief_complaint;
      if (form.nurse_notes) vitals.nurse_notes = form.nurse_notes;
      await apiClient.post(API_ENDPOINTS.OPD.APPT_VITALS(appointmentId), vitals);
      toastSuccess("Vitals saved.");
      onSaved?.();
    } catch (err) {
      toastApiError(err, "Failed to save vitals.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSave}>
      <div className="card" style={{ padding: 20, marginBottom: 16 }}>
        <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 12 }}>Chief Complaint</div>
        <textarea className="form-input" name="chief_complaint" value={form.chief_complaint} onChange={handleChange}
          placeholder="Patient's main complaint in their own words…" rows={2} style={{ resize: "vertical" }} />
      </div>

      <div className="card" style={{ padding: 20, marginBottom: 16 }}>
        <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 16 }}>Vitals</div>
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--color-text-muted)", marginBottom: 8 }}>Blood Pressure (mmHg)</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", gap: 8, maxWidth: 240 }}>
            <input className="form-input" type="number" name="systolic_bp" value={form.systolic_bp} onChange={handleChange} placeholder="Systolic" style={{ textAlign: "center" }} />
            <span style={{ fontWeight: 700, color: "var(--color-text-muted)" }}>/</span>
            <input className="form-input" type="number" name="diastolic_bp" value={form.diastolic_bp} onChange={handleChange} placeholder="Diastolic" style={{ textAlign: "center" }} />
          </div>
          {!bpValid && <div className="field-error" style={{ marginTop: 4 }}>Systolic must be greater than diastolic.</div>}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 16 }}>
          <VitalInput label="Pulse Rate" unit="bpm" name="pulse_rate" value={form.pulse_rate} onChange={handleChange} placeholder="72" />
          <VitalInput label="SpO₂" unit="%" name="spo2" value={form.spo2} onChange={handleChange} placeholder="98" />
          <VitalInput label="Temperature" unit="°F" name="temperature" value={form.temperature} onChange={handleChange} placeholder="98.6" />
          <VitalInput label="Weight" unit="kg" name="weight_kg" value={form.weight_kg} onChange={handleChange} placeholder="70" />
          <VitalInput label="Height" unit="cm" name="height_cm" value={form.height_cm} onChange={handleChange} placeholder="170" />
          <VitalInput label="Blood Sugar (RBS)" unit="mg/dL" name="blood_sugar_rbs" value={form.blood_sugar_rbs} onChange={handleChange} placeholder="90" />
          {isMinor && <VitalInput label="Head Circumference" unit="cm" name="head_circumference_cm" value={form.head_circumference_cm} onChange={handleChange} placeholder="43" />}
        </div>
      </div>

      {extra}

      <div className="card" style={{ padding: 20, marginBottom: 16 }}>
        <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 12 }}>{notesLabel}</div>
        <textarea className="form-input" name="nurse_notes" value={form.nurse_notes} onChange={handleChange}
          placeholder={notesPlaceholder} rows={2} style={{ resize: "vertical" }} />
      </div>

      <div style={{ display: "flex", gap: 10 }}>
        {onCancel && (
          <button type="button" onClick={onCancel}
            style={{ flex: 1, padding: "10px 0", borderRadius: 8, border: "1.5px solid var(--color-border)", background: "none", cursor: "pointer", fontSize: 14, fontWeight: 600 }}>
            Cancel
          </button>
        )}
        <button type="submit" disabled={saving || !bpValid} className="btn-primary" style={{ flex: 2 }}>
          {saving ? "Saving…" : submitLabel}
        </button>
      </div>
    </form>
  );
}
