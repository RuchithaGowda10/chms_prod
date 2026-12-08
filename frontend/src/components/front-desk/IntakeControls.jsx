/** components/front-desk/IntakeControls.jsx — how a patient came in, on the OPD queue: the triage colour (set from the row), and someone
 *  brought in dead (recorded as a finished emergency visit with the death details; medico-legal by default, which gives an MLC number). */
import { useEffect, useState } from "react";
import { Cross } from "lucide-react";
import { Dialog, Field, Section } from "../common/Dialog";
import { useToast } from "../../hooks/useToast";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import { TRIAGE, ARRIVAL_MODES } from "../../api/ipd";

export function TriageBadge({ level }) {
  const t = TRIAGE[level];
  return t ? <span className={`badge ${t.badge}`} title={t.label}>{t.short}</span> : null;
}

/** A small select on a queue row: Red / Amber / Green, saved at once (the doctor's queue then puts Red first). */
export function TriageSelect({ appt, onSaved }) {
  const { toastApiError } = useToast();
  const [busy, setBusy] = useState(false);
  async function change(level) {
    setBusy(true);
    try { await apiClient.post(API_ENDPOINTS.OPD.APPT_INTAKE(appt.appointment_id), { triage: level || null }); onSaved?.(); }
    catch (e) { toastApiError(e, "Could not save the triage."); }
    finally { setBusy(false); }
  }
  return (
    <select aria-label="Triage" className="form-input" disabled={busy} value={appt.intake?.triage || ""} onChange={e => change(e.target.value)}
      style={{ appearance: "auto", fontSize: 11, padding: "3px 6px", width: "auto", minWidth: 0 }}>
      <option value="">Triage…</option>
      {Object.entries(TRIAGE).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
    </select>
  );
}

const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

export function BroughtDeadDialog({ onClose, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const [doctors, setDoctors] = useState([]);
  const [q, setQ] = useState("");
  const [found, setFound] = useState([]);
  const [patient, setPatient] = useState(null);
  const [reg, setReg] = useState({ full_name: "", gender: "", age_years: "" });
  const [form, setForm] = useState({ doctor: "", is_mlc: true });
  const [death, setDeath] = useState({ declared_at: nowLocal(), declared_by: "", cause: "", handed_to_name: "", handed_to_relation: "", certificate_number: "" });
  const [arrival, setArrival] = useState({ mode: "ambulance", brought_by_name: "", brought_by_phone: "", brought_by_relation: "" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiClient.get(API_ENDPOINTS.ORG.DOCTORS).then(({ data }) => setDoctors(data?.data || data || [])).catch(() => setDoctors([]));
  }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return undefined; }
    const t = setTimeout(() => apiClient.get("/api/v1/patients/search/", { params: { q } })
      .then(({ data }) => setFound((data?.data || data)?.results || [])).catch(() => setFound([])), 300);
    return () => clearTimeout(t);
  }, [q]);

  async function save() {
    setBusy(true);
    try {
      const who = patient ? { patient: patient.patient_id } : { register: reg };
      await apiClient.post(API_ENDPOINTS.OPD.BROUGHT_DEAD, { ...form, ...who, arrival, death: { ...death, declared_at: new Date(death.declared_at).toISOString() } });
      toastSuccess(form.is_mlc ? "Recorded as brought dead. An MLC number was given." : "Recorded as brought dead.");
      onDone?.();
    } catch (e) { toastApiError(e, "Could not record this."); }
    finally { setBusy(false); }
  }
  const ready = (patient || reg.full_name.trim()) && form.doctor && death.declared_at && death.declared_by.trim();
  const name = (d) => `${d.first_name || ""} ${d.last_name || ""}`.trim() || d.full_name || d.email;

  return (
    <Dialog title="Brought in dead" subtitle="Recorded as a finished emergency visit with the death details. Not admitted." icon={Cross} onClose={onClose} busy={busy} size="lg"
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
               <button className="btn-primary ad-btn" onClick={save} disabled={busy || !ready}>Record</button></>}>
      <Section title="Who">
        {patient ? (
          <Field label="Patient" wide><div><b>{patient.full_name}</b> · {patient.uhid} <button className="btn-outline btn-sm" onClick={() => setPatient(null)}>Change</button></div></Field>
        ) : (
          <>
            <Field label="Find a registered patient" wide>
              <div>
                <input type="search" placeholder="Name, UHID, mobile or date of birth" value={q} onChange={e => setQ(e.target.value)} />
                {found.slice(0, 5).map(p => (
                  <button key={p.patient_id} type="button" className="btn-ghost btn-sm" style={{ display: "block", textAlign: "left", marginTop: 4 }} onClick={() => setPatient(p)}>
                    <b>{p.full_name}</b> · {p.uhid}{p.mobile ? ` · ${p.mobile}` : ""}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Or: name or description" required><input value={reg.full_name} placeholder="e.g. Unknown male, about 50" onChange={e => setReg(r => ({ ...r, full_name: e.target.value }))} /></Field>
            <Field label="Sex"><select value={reg.gender} onChange={e => setReg(r => ({ ...r, gender: e.target.value }))}><option value="">Not known</option><option value="M">Male</option><option value="F">Female</option><option value="O">Other</option></select></Field>
            <Field label="Age (years)"><input type="number" min="0" max="130" value={reg.age_years} onChange={e => setReg(r => ({ ...r, age_years: e.target.value }))} /></Field>
          </>
        )}
      </Section>
      <Section title="Death">
        <Field label="Doctor on duty" required>
          <select value={form.doctor} onChange={e => setForm(f => ({ ...f, doctor: e.target.value }))}>
            <option value="">Choose…</option>
            {doctors.map(d => <option key={d.staff_user_id} value={d.staff_user_id}>Dr. {name(d)}</option>)}
          </select>
        </Field>
        <Field label="Declared by" required><input value={death.declared_by} placeholder="Doctor's name" onChange={e => setDeath(d => ({ ...d, declared_by: e.target.value }))} /></Field>
        <Field label="Declared at" required><input type="datetime-local" value={death.declared_at} max={nowLocal()} onChange={e => setDeath(d => ({ ...d, declared_at: e.target.value }))} /></Field>
        <Field label="Certificate number"><input value={death.certificate_number} onChange={e => setDeath(d => ({ ...d, certificate_number: e.target.value }))} /></Field>
        <Field label="Cause, if known" wide><input value={death.cause} onChange={e => setDeath(d => ({ ...d, cause: e.target.value }))} /></Field>
        <Field label="Body handed to"><input value={death.handed_to_name} onChange={e => setDeath(d => ({ ...d, handed_to_name: e.target.value }))} /></Field>
        <Field label="Relation"><input value={death.handed_to_relation} onChange={e => setDeath(d => ({ ...d, handed_to_relation: e.target.value }))} /></Field>
        <Field label="Medico-legal case"><label><input type="checkbox" checked={form.is_mlc} onChange={e => setForm(f => ({ ...f, is_mlc: e.target.checked }))} /> MLC (police informed)</label></Field>
      </Section>
      <Section title="How they came">
        <Field label="Came by">
          <select value={arrival.mode} onChange={e => setArrival(a => ({ ...a, mode: e.target.value }))}>
            {Object.entries(ARRIVAL_MODES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        <Field label="Brought by"><input value={arrival.brought_by_name} onChange={e => setArrival(a => ({ ...a, brought_by_name: e.target.value }))} /></Field>
        <Field label="Their phone"><input inputMode="numeric" value={arrival.brought_by_phone} onChange={e => setArrival(a => ({ ...a, brought_by_phone: e.target.value }))} /></Field>
        <Field label="Relation"><input value={arrival.brought_by_relation} onChange={e => setArrival(a => ({ ...a, brought_by_relation: e.target.value }))} /></Field>
      </Section>
    </Dialog>
  );
}
