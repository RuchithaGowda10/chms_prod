/** components/front-desk/IntakeControls.jsx — how a patient came in, on the OPD queue: the triage colour (set from the row), and someone
 *  brought in dead (recorded as a finished emergency visit with the death details; medico-legal by default, which gives an MLC number). */
import { useEffect, useState } from "react";
import { Cross } from "lucide-react";
import { Dialog, Field, Section } from "../common/Dialog";
import { useToast } from "../../hooks/useToast";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import { TRIAGE, ARRIVAL_MODES } from "../../api/ipd";
import PatientPicker, { phoneError } from "./PatientPicker";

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
    catch (e) { toastApiError(e, "Unable to save the triage category."); }
    finally { setBusy(false); }
  }
  return (
    <select aria-label="Triage" className="form-input" disabled={busy} value={appt.intake?.triage || ""} onChange={e => change(e.target.value)}
      style={{ appearance: "auto", fontSize: 11, padding: "3px 6px", width: "auto", minWidth: 0 }}>
      <option value="">Triage category</option>
      {Object.entries(TRIAGE).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
    </select>
  );
}

const nowLocal = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

export function BroughtDeadDialog({ onClose, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const [doctors, setDoctors] = useState(null);
  const [patient, setPatient] = useState(null);
  const [reg, setReg] = useState({ full_name: "", gender: "", age_years: "" });
  const [form, setForm] = useState({ doctor: "", is_mlc: true });
  const [death, setDeath] = useState({ declared_at: nowLocal(), declared_by: "", cause: "", handed_to_name: "", handed_to_relation: "", certificate_number: "" });
  const [arrival, setArrival] = useState({ mode: "ambulance", brought_by_name: "", brought_by_phone: "", brought_by_relation: "" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiClient.get(API_ENDPOINTS.ORG.DOCTORS).then(({ data }) => setDoctors(data?.data || data || [])).catch(() => setDoctors([]));
  }, []);

  async function save() {
    setBusy(true);
    try {
      const who = patient ? { patient: patient.patient_id } : { register: reg };
      await apiClient.post(API_ENDPOINTS.OPD.BROUGHT_DEAD, { ...form, ...who, arrival, death: { ...death, declared_at: new Date(death.declared_at).toISOString() } });
      toastSuccess(form.is_mlc ? "Brought in dead recorded. MLC number issued." : "Brought in dead recorded.");
      onDone?.();
    } catch (e) { toastApiError(e, "Unable to save the record."); }
    finally { setBusy(false); }
  }
  const phoneErr = phoneError(arrival.brought_by_phone);
  const ready = (patient || reg.full_name.trim()) && form.doctor && death.declared_at && death.declared_by.trim() && !phoneErr;
  const name = (d) => `${d.first_name || ""} ${d.last_name || ""}`.trim() || d.full_name || d.email;

  return (
    <Dialog title="Brought in dead (BID)" subtitle="Recorded as a closed emergency attendance with death details. No admission is created." icon={Cross} onClose={onClose} busy={busy} size="lg"
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
               <button className="btn-primary ad-btn" onClick={save} disabled={busy || !ready}>Record</button></>}>
      <Section title="Patient identification">
        <Field label="Registered patient" wide><PatientPicker value={patient} onChange={setPatient} autoFocus /></Field>
        {!patient && <>
          <Field label="If unregistered: name or description" required><input value={reg.full_name} placeholder="e.g. Unidentified male, approx. 50 yrs" onChange={e => setReg(r => ({ ...r, full_name: e.target.value }))} /></Field>
          <Field label="Sex"><select value={reg.gender} onChange={e => setReg(r => ({ ...r, gender: e.target.value }))}><option value="">Not known</option><option value="M">Male</option><option value="F">Female</option><option value="O">Other</option></select></Field>
          <Field label="Age (years)"><input type="number" min="0" max="130" value={reg.age_years} onChange={e => setReg(r => ({ ...r, age_years: e.target.value }))} /></Field>
        </>}
      </Section>
      <Section title="Declaration of death">
        <Field label="Attending physician" required>
          <select value={form.doctor} disabled={doctors == null} onChange={e => setForm(f => ({ ...f, doctor: e.target.value }))}>
            <option value="">{doctors == null ? "Loading doctors…" : doctors.length ? "Choose…" : "No physicians configured"}</option>
            {(doctors || []).map(d => <option key={d.staff_user_id} value={d.staff_user_id}>Dr. {name(d)}</option>)}
          </select>
        </Field>
        <Field label="Declared by" required><input value={death.declared_by} placeholder="Physician's name" onChange={e => setDeath(d => ({ ...d, declared_by: e.target.value }))} /></Field>
        <Field label="Declared at" required><input type="datetime-local" value={death.declared_at} max={nowLocal()} onChange={e => setDeath(d => ({ ...d, declared_at: e.target.value }))} /></Field>
        <Field label="Death certificate no."><input value={death.certificate_number} onChange={e => setDeath(d => ({ ...d, certificate_number: e.target.value }))} /></Field>
        <Field label="Cause of death (if known)" wide><input value={death.cause} onChange={e => setDeath(d => ({ ...d, cause: e.target.value }))} /></Field>
        <Field label="Body released to"><input value={death.handed_to_name} onChange={e => setDeath(d => ({ ...d, handed_to_name: e.target.value }))} /></Field>
        <Field label="Relation"><input value={death.handed_to_relation} onChange={e => setDeath(d => ({ ...d, handed_to_relation: e.target.value }))} /></Field>
        <Field label="Medico-legal case"><label><input type="checkbox" checked={form.is_mlc} onChange={e => setForm(f => ({ ...f, is_mlc: e.target.checked }))} /> Medico-legal case (police intimated)</label></Field>
      </Section>
      <Section title="Arrival details">
        <Field label="Mode of arrival">
          <select value={arrival.mode} onChange={e => setArrival(a => ({ ...a, mode: e.target.value }))}>
            {Object.entries(ARRIVAL_MODES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        <Field label="Brought by"><input value={arrival.brought_by_name} onChange={e => setArrival(a => ({ ...a, brought_by_name: e.target.value }))} /></Field>
        <Field label="Contact number" error={phoneErr}><input inputMode="numeric" maxLength={10} value={arrival.brought_by_phone} onChange={e => setArrival(a => ({ ...a, brought_by_phone: e.target.value }))} /></Field>
        <Field label="Relation"><input value={arrival.brought_by_relation} onChange={e => setArrival(a => ({ ...a, brought_by_relation: e.target.value }))} /></Field>
      </Section>
    </Dialog>
  );
}
