/** The vitals form the nurse fills in, shared by the nurse's Vitals page and the doctor's Vitals tab in a consultation.
 *  The fields come from the visit's department (Hospital Setup → Branches → a department's vitals); until that list arrives, or if it cannot be
 *  read, the standard fields are shown, so the form always works. */
import { useEffect, useState } from "react";
import { useToast } from "../../hooks/useToast";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";

// The standard readings, sent as their own fields (apps/hospital_setup/vitals_config.py CORE); anything else goes in extra_values.
const CORE = ["systolic_bp", "diastolic_bp", "pulse_rate", "spo2", "temperature", "respiratory_rate", "weight_kg", "height_cm", "head_circumference_cm", "blood_sugar_rbs"];

// What the form showed before departments could set their own list; used until the department's list is loaded.
const STANDARD = [
  { code: "bp", label: "Blood Pressure", unit: "mmHg", type: "bp", enabled: true, system: true },
  { code: "pulse_rate", label: "Pulse Rate", unit: "bpm", type: "integer", placeholder: "72", enabled: true, system: true },
  { code: "spo2", label: "SpO₂", unit: "%", type: "integer", placeholder: "98", enabled: true, system: true },
  { code: "temperature", label: "Temperature", unit: "°F", type: "decimal", placeholder: "98.6", enabled: true, system: true },
  { code: "weight_kg", label: "Weight", unit: "kg", type: "decimal", placeholder: "70", enabled: true, system: true },
  { code: "height_cm", label: "Height", unit: "cm", type: "decimal", placeholder: "170", enabled: true, system: true },
  { code: "blood_sugar_rbs", label: "Blood Sugar (RBS)", unit: "mg/dL", type: "integer", placeholder: "90", enabled: true, system: true },
  { code: "head_circumference_cm", label: "Head Circumference", unit: "cm", type: "decimal", placeholder: "43", minors_only: true, enabled: true, system: true },
];

const labelStyle = { fontSize: 12, fontWeight: 600, color: "var(--color-text-muted)" };

export function VitalInput({ label, unit, name, value, onChange, placeholder, required = false }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <label style={labelStyle}>
        {label}{required && <span style={{ color: "var(--color-danger, #c0392b)" }}> *</span>} {unit && <span style={{ fontWeight: 400 }}>({unit})</span>}
      </label>
      <input className="form-input" type="number" step="any" name={name} value={value} onChange={onChange}
        placeholder={placeholder || "—"} style={{ textAlign: "center" }} />
    </div>
  );
}

/** A department's own reading: a number, a pick-list, yes/no or short text. */
function ExtraInput({ item, value, onChange }) {
  const name = item.code;
  const head = (
    <label style={labelStyle}>
      {item.label}{item.required && <span style={{ color: "var(--color-danger, #c0392b)" }}> *</span>} {item.unit && <span style={{ fontWeight: 400 }}>({item.unit})</span>}
    </label>
  );
  let input;
  if (item.type === "choice") {
    input = (
      <select className="form-input" name={name} value={value} onChange={onChange}>
        <option value="">—</option>
        {(item.choices || []).map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
    );
  } else if (item.type === "yesno") {
    input = (
      <select className="form-input" name={name} value={value} onChange={onChange}>
        <option value="">—</option><option value="true">Yes</option><option value="false">No</option>
      </select>
    );
  } else if (item.type === "text") {
    input = <input className="form-input" name={name} value={value} onChange={onChange} maxLength={200} placeholder="—" />;
  } else {
    const range = item.min != null && item.max != null ? `${item.min}–${item.max}` : "—";
    input = <input className="form-input" type="number" step={item.type === "integer" ? 1 : "any"} name={name} value={value} onChange={onChange} placeholder={range} style={{ textAlign: "center" }} />;
  }
  return <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>{head}{input}</div>;
}

const extraOf = (initial, code) => {
  const entry = initial?.extra_values?.[code];
  const v = entry && typeof entry === "object" ? entry.v : entry;
  return v === undefined || v === null ? "" : String(v);
};

const blank = (initial = {}) => Object.fromEntries([...CORE, "chief_complaint", "nurse_notes"].map((k) => [k, initial[k] ?? ""]));

/** appointmentId: the visit the readings belong to. initial: values to start from. isMinor: also asks for the readings marked "under 18 only".
 *  extra: anything to show between the readings and the notes. onSaved(): called after a successful save. */
export default function VitalsEntryForm({ appointmentId, initial, isMinor = false, extra = null, notesLabel = "Notes", notesPlaceholder = "Any observations (optional)…", submitLabel = "Save vitals", onSaved, onCancel }) {
  const { toastSuccess, toastApiError } = useToast();
  const [config, setConfig] = useState(STANDARD);
  const [form, setForm] = useState(() => blank(initial));
  const [extras, setExtras] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    apiClient.get(API_ENDPOINTS.OPD.APPT_VITALS(appointmentId))
      .then(({ data }) => {
        if (!live || !Array.isArray(data?.config)) return;
        setConfig(data.config);
        setExtras(Object.fromEntries(data.config.filter((i) => !i.system).map((i) => [i.code, extraOf(initial, i.code)])));
      })
      .catch(() => {});                                   // keep the standard fields
    return () => { live = false; };
  }, [appointmentId]);   // eslint-disable-line react-hooks/exhaustive-deps

  const shown = config.filter((i) => i.enabled !== false && (!i.minors_only || isMinor));
  const bp = shown.find((i) => i.code === "bp");
  const others = shown.filter((i) => i.code !== "bp");
  const customs = shown.filter((i) => !i.system);

  const handleChange = (e) => { const { name, value } = e.target; setForm((f) => ({ ...f, [name]: value })); };
  const handleExtra = (e) => { const { name, value } = e.target; setExtras((x) => ({ ...x, [name]: value })); };
  const bpValid = !form.systolic_bp || !form.diastolic_bp || parseInt(form.systolic_bp, 10) > parseInt(form.diastolic_bp, 10);
  const missing = shown.filter((i) => i.required).filter((i) => (i.code === "bp" ? !form.systolic_bp || !form.diastolic_bp : i.system ? form[i.code] === "" || form[i.code] == null : !extras[i.code]));

  async function handleSave(e) {
    e.preventDefault();
    if (missing.length) { toastApiError(null, `Enter ${missing.map((i) => i.label).join(", ")}.`); return; }
    setSaving(true);
    try {
      const vitals = {};
      CORE.forEach((f) => { if (form[f] !== "" && form[f] !== null && form[f] !== undefined) vitals[f] = parseFloat(form[f]); });
      if (form.chief_complaint) vitals.chief_complaint = form.chief_complaint;
      if (form.nurse_notes) vitals.nurse_notes = form.nurse_notes;
      if (config.some((i) => !i.system)) {                // only send the department's own readings when it has any
        vitals.extra_values = Object.fromEntries(Object.entries(extras).filter(([code, v]) => v !== "" && config.some((i) => i.code === code && i.enabled !== false)));
      }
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
        <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 12 }}>Chief complaint</div>
        <textarea aria-label="Patient's main complaint in their own words" className="form-input" name="chief_complaint" value={form.chief_complaint} onChange={handleChange}
          placeholder="Patient's main complaint in their own words…" rows={2} style={{ resize: "vertical" }} />
      </div>

      <div className="card" style={{ padding: 20, marginBottom: 16 }}>
        <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 16 }}>Vitals</div>
        {bp && (
          <div style={{ marginBottom: 16 }}>
            <div style={{ ...labelStyle, marginBottom: 8 }}>{bp.label} ({bp.unit || "mmHg"}){bp.required && <span style={{ color: "var(--color-danger, #c0392b)" }}> *</span>}</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", gap: 8, maxWidth: 240 }}>
              <input aria-label="Systolic" className="form-input" type="number" name="systolic_bp" value={form.systolic_bp} onChange={handleChange} placeholder="Systolic" style={{ textAlign: "center" }} />
              <span style={{ fontWeight: 700, color: "var(--color-text-muted)" }}>/</span>
              <input aria-label="Diastolic" className="form-input" type="number" name="diastolic_bp" value={form.diastolic_bp} onChange={handleChange} placeholder="Diastolic" style={{ textAlign: "center" }} />
            </div>
            {!bpValid && <div className="field-error" style={{ marginTop: 4 }}>Systolic must be greater than diastolic.</div>}
          </div>
        )}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 16 }}>
          {others.map((i) => (i.system
            ? <VitalInput key={i.code} label={i.label} unit={i.unit} name={i.code} value={form[i.code]} onChange={handleChange} placeholder={i.placeholder} required={i.required} />
            : <ExtraInput key={i.code} item={i} value={extras[i.code] ?? ""} onChange={handleExtra} />))}
        </div>
        {customs.length > 0 && missing.length > 0 && <div className="br-muted" style={{ fontSize: 12, marginTop: 8 }}>* required</div>}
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
