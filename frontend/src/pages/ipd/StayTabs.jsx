/** pages/ipd/StayTabs.jsx — the tabs of the stay page. Each loads its own data and reloads after a change. */
import { useCallback, useEffect, useState } from "react";
import { useListPager } from "../../components/common/PaginationControls";
import { askConfirm, askReason } from "../../components/common/ConfirmHost";
import { FlaskConical, Pill } from "lucide-react";
import { Dialog, Field } from "../../components/common/Dialog";
import { useToast } from "../../hooks/useToast";
import { ipdApi, fmtDateTime, fmtTime } from "../../api/ipd";
import { formatDate, todayLocal } from "../../utils/dates";
import { humanize, labelOf, money, openPdf, useIpdRole } from "./common";
import { ProcedureCard, ScheduleProcedureDialog } from "./TheatrePage";

function useLoad(fn, deps) {
  const { toastApiError } = useToast();
  const [data, setData] = useState(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const load = useCallback(() => fn().then(setData).catch(e => toastApiError(e, "Could not load.")), deps);
  useEffect(() => { load(); }, [load]);
  return [data, load];
}

function useAct() {
  const { toastSuccess, toastApiError } = useToast();
  const [busy, setBusy] = useState(false);
  const act = async (call, after, fallback = "Could not save.") => {
    setBusy(true);
    try { const r = await call(); if (r?.message) toastSuccess(r.message); await after?.(r); return r; }
    catch (e) { toastApiError(e, fallback); return null; }
    finally { setBusy(false); }
  };
  return [act, busy];
}

// ── notes ──

const NOTE_LABEL = { AN: "Admission note", DR: "Doctor's note", NS: "Nursing note", HO: "Handover", CN: "Consent" };
const CONSENT_KINDS = { GN: "Admission and treatment", PR: "Procedure", AN: "Anaesthesia", BL: "Blood transfusion", HR: "High-risk", EX: "Emergency exception (consent not obtainable)", RF: "Refused", WD: "Withdrawn" };
const AN_REQUIRED = ["chief_complaints", "general_examination"];

export function NotesTab({ stay, open, options }) {
  const role = useIpdRole();
  const [filter, setFilter] = useState("");
  const [notes, load] = useLoad(() => ipdApi.notes(stay.admission_id, filter), [stay.admission_id, filter]);
  const hasAdmissionNote = (notes || []).some(n => n.note_type === "AN" && n.status === "OK");
  const mayWrite = [role.isDoctor && !hasAdmissionNote && "AN", role.isDoctor && "DR", role.isNurse && "NS", role.isNurse && "HO", (role.isDoctor || role.isNurse) && "CN"].filter(Boolean);
  const [type, setType] = useState(role.isDoctor ? "DR" : "NS");
  const [text, setText] = useState("");
  const [sections, setSections] = useState({});
  const [act, busy] = useAct();
  const headings = options?.admission_note_sections || [];
  const writing = mayWrite.includes(type) ? type : mayWrite[0];
  const [pageNotes, notesPager] = useListPager(notes || [], 10, "notes");
  const cs = (k) => (sections[k] || "").trim();
  const ready = writing === "AN" ? AN_REQUIRED.every(k => (sections[k] || "").trim())
    : writing === "CN" ? !!cs("kind") && (cs("kind") === "EX" ? !!(cs("decided_by") && cs("reason")) : !!cs("given_by")) && (!["RF", "WD"].includes(cs("kind")) || !!cs("reason"))
    : !!text.trim();

  return (
    <div>
      {open && stay.status !== "RQ" && mayWrite.length > 0 && (
        <div className="card ipd-compose">
          <div className="ipd-toolbar">
            <label className="ipd-inline-label" htmlFor="note-type">Write a</label>
            <select id="note-type" className="form-input" value={writing} onChange={e => setType(e.target.value)}>
              {mayWrite.map(t => <option key={t} value={t}>{NOTE_LABEL[t]}</option>)}
            </select>
            {role.isDoctor && !hasAdmissionNote && writing !== "AN" && <span className="ipd-warn">This stay has no admission note yet.</span>}
          </div>
          {writing === "AN" && (
            <div className="ipd-form">
              {headings.map(h => (
                <label key={h.key} className="ipd-wide">{h.label}{AN_REQUIRED.includes(h.key) ? " *" : ""}
                  <textarea className="form-input" rows={2} value={sections[h.key] || ""} onChange={e => setSections(x => ({ ...x, [h.key]: e.target.value }))} />
                </label>
              ))}
            </div>
          )}
          {writing === "CN" && (
            <div className="ipd-form">
              <label>For *<select className="form-input" value={sections.kind || ""} onChange={e => setSections(x => ({ ...x, kind: e.target.value }))}>
                <option value="">Choose…</option>{Object.entries(CONSENT_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
              {[["given_by", sections.kind === "EX" ? "Signed by (if anyone)" : "Signed by *"], ["relation", "Relation to patient"], ["witness", "Witness"],
                ["procedure", "Procedure"], ["decided_by", sections.kind === "EX" ? "Doctor who decided *" : "Doctor"], ["reason", ["EX", "RF", "WD"].includes(sections.kind) ? "Reason *" : "Reason"]].map(([k, l]) => (
                <label key={k}>{l}<input className="form-input" value={sections[k] || ""} onChange={e => setSections(x => ({ ...x, [k]: e.target.value }))} /></label>
              ))}
            </div>
          )}
          <label className="ipd-block-label" htmlFor="note-text">{writing === "AN" ? "Anything else (optional)" : NOTE_LABEL[writing]}</label>
          <textarea id="note-text" className="form-input ipd-full" rows={writing === "AN" ? 2 : 3} value={text} onChange={e => setText(e.target.value)} />
          <div className="ipd-row-end">
            {!ready && <span className="ipd-muted">{writing === "AN" ? "Fill in the starred sections to save." : "Write the note to save it."}</span>}
            <button className="btn-primary" disabled={busy || !ready} aria-busy={busy || undefined}
              onClick={() => act(() => ipdApi.addNote(stay.admission_id, { note_type: writing, text, sections: ["AN", "CN"].includes(writing) ? sections : undefined }),
                () => { setText(""); setSections({}); return load(); })}>Save note</button>
          </div>
        </div>
      )}
      <div className="ipd-chips" role="group" aria-label="Show notes of one kind">
        {["", "AN", "DR", "NS", "HO"].map(t => (
          <button key={t || "all"} className={`ipd-chip ${filter === t ? "is-on" : ""}`} aria-pressed={filter === t} onClick={() => setFilter(t)}>{t ? NOTE_LABEL[t] + "s" : "All notes"}</button>
        ))}
      </div>
      <div className="ipd-list">
        {!notes && <div className="ipd-muted" aria-busy="true">Loading notes…</div>}
        {notes?.length === 0 && <div className="card ipd-muted">{filter ? `No ${NOTE_LABEL[filter].toLowerCase()}s yet.` : "No notes yet."}</div>}
        {pageNotes.map(n => (
          <div key={n.ipd_note_id} className={`ipd-item${n.status === "EE" ? " ipd-item--void" : ""}`}>
            <header>
              <span className={`badge ${n.note_type === "DR" || n.note_type === "AN" ? "badge--primary" : n.note_type === "HO" ? "badge--warning" : "badge--info"}`}>{n.note_type_label}</span>
              <span>{n.written_by} · {fmtDateTime(n.written_at)}</span>
              {n.status === "EE" && <span className="ipd-void-why">Marked as entered in error: {n.error_reason}</span>}
              {n.status === "OK" && n.written_by_id === role.userId && (
                <button className="btn-ghost btn-sm ipd-push" disabled={busy}
                  onClick={async () => { const r = await askReason({ title: "Mark this note as entered in error?", message: "It stays on the record, struck through, with your reason. Write a new note with the right details.", label: "What is wrong with it", confirmLabel: "Mark as error", danger: true }); if (r) act(() => ipdApi.voidNote(n.ipd_note_id, r), load); }}>Mark as error</button>
              )}
            </header>
            {(n.sections || []).map(x => <p key={x.key} className="ipd-note-sec"><b>{x.label}:</b> {x.text}</p>)}
            {n.text && <p>{n.text}</p>}
          </div>
        ))}
      </div>
      {notesPager}
    </div>
  );
}

// ── readings ──

const READINGS = [
  ["systolic_bp", "BP top (mmHg)"], ["diastolic_bp", "BP bottom (mmHg)"], ["pulse_rate", "Pulse (/min)"], ["temperature", "Temp (°C)"], ["spo2", "SpO₂ (%)"],
  ["respiratory_rate", "Breaths (/min)"], ["blood_sugar_rbs", "Sugar, random (mg/dL)"], ["weight_kg", "Weight (kg)"],
];
const value = (row, code) => row.values?.[code]?.v ?? "";

export function VitalsTab({ stay, open }) {
  const role = useIpdRole();
  const [rows, load] = useLoad(() => ipdApi.vitals(stay.admission_id), [stay.admission_id]);
  const [form, setForm] = useState({});
  const [act, busy] = useAct();
  const [pageReadings, readingsPager] = useListPager(rows || [], 10, "readings");
  const save = () => {
    const body = Object.fromEntries(Object.entries(form).filter(([, v]) => v !== "" && v != null));
    return act(() => ipdApi.addVitals(stay.admission_id, body), () => { setForm({}); return load(); });
  };
  return (
    <div>
      {open && stay.status !== "RQ" && (role.isNurse || role.isDoctor) && (
        <form className="card ipd-compose" onSubmit={e => { e.preventDefault(); save(); }}>
          <h3 className="ipd-card-title">Record new readings</h3>
          <div className="ipd-form">
            {READINGS.map(([code, label]) => (
              <label key={code}>{label}<input className="form-input" type="number" step="any" inputMode="decimal" value={form[code] ?? ""} onChange={e => setForm(f => ({ ...f, [code]: e.target.value }))} /></label>
            ))}
            <label className="ipd-wide">Note (optional)<input className="form-input" value={form.nurse_notes ?? ""} onChange={e => setForm(f => ({ ...f, nurse_notes: e.target.value }))} /></label>
          </div>
          <div className="ipd-row-end">
            {READINGS.every(([c]) => (form[c] ?? "") === "") && <span className="ipd-muted">Fill in at least one reading.</span>}
            <button type="submit" className="btn-primary" disabled={busy || READINGS.every(([c]) => (form[c] ?? "") === "")} aria-busy={busy || undefined}>Save readings</button>
          </div>
        </form>
      )}
      <div className="card ipd-table-card">
        <table className="data-table">
          <caption className="sr-only">Readings taken during the stay</caption>
          <thead><tr><th scope="col">Time</th>{READINGS.map(([c, l]) => <th key={c} scope="col">{l}</th>)}<th scope="col">Note</th><th scope="col">By</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {!rows && <tr><td colSpan={READINGS.length + 4} className="ipd-muted">Loading…</td></tr>}
            {rows?.length === 0 && <tr><td colSpan={READINGS.length + 4} className="ipd-muted">No readings yet.</td></tr>}
            {pageReadings.map(r => (
              <tr key={r.vitals_id} className={r.status === "EE" ? "ipd-row-void" : undefined} title={r.status === "EE" ? "Marked as wrong" : undefined}>
                <td>{fmtDateTime(r.recorded_at)}</td>
                {READINGS.map(([c]) => <td key={c}>{value(r, c)}</td>)}
                <td>{r.nurse_notes}</td><td>{r.recorded_by}</td>
                <td>{r.status === "OK" && open && <button className="btn-ghost btn-sm" disabled={busy} aria-label={`Mark the reading of ${fmtDateTime(r.recorded_at)} as wrong`}
                  onClick={async () => { const why = await askReason({ title: "Mark this reading as wrong?", message: "It stays on the record, struck through, with your reason.", label: "What is wrong with it", confirmLabel: "Mark as wrong", danger: true }); if (why) act(() => ipdApi.voidVitals(r.vitals_id, why), load); }}>Mark wrong</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {readingsPager}
      </div>
      <p className="ipd-muted">After discharge, the patient's timeline shows the last reading of each day.</p>
    </div>
  );
}

// ── medicines: orders, the chart and issues ──

export function MedicinesTab({ stay, open, options }) {
  const role = useIpdRole();
  const [date, setDate] = useState(todayLocal());
  const [chart, loadChart] = useLoad(() => ipdApi.chart(stay.admission_id, date), [stay.admission_id, date]);
  const [issues, loadIssues] = useLoad(() => ipdApi.issues(stay.admission_id), [stay.admission_id]);
  const [ordering, setOrdering] = useState(false);
  const [charting, setCharting] = useState(null);
  const [act, busy] = useAct();
  const reload = () => Promise.all([loadChart(), loadIssues()]);
  const [pageIssues, issuesPager] = useListPager(issues || [], 10, "issues");

  return (
    <div>
      <div className="ipd-toolbar">
        <label className="ipd-inline-label" htmlFor="chart-day">Chart for</label>
        <input id="chart-day" type="date" className="form-input" value={date} onChange={e => e.target.value && setDate(e.target.value)} />
        {date !== todayLocal() && <button className="btn-ghost btn-sm" onClick={() => setDate(todayLocal())}>Today</button>}
        {open && role.isDoctor && <button className="btn-primary ipd-push" onClick={() => setOrdering(true)}><Pill size={15} aria-hidden="true" /> Order a medicine</button>}
      </div>
      <h3 className="ipd-section-title">Medicine chart</h3>
      {role.isNurse && open && <p className="ipd-muted ipd-hint">Choose a due dose to record it as given, held, refused or missed. Red doses are late.</p>}
      <div className="card ipd-table-card">
        <table className="data-table">
          <caption className="sr-only">Medicines ordered and their doses on {formatDate(date)}</caption>
          <thead><tr><th scope="col">Medicine</th><th scope="col">Dose · how often · route</th><th scope="col">Doses on {date === todayLocal() ? "today" : formatDate(date)}</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {!chart && <tr><td colSpan={4} className="ipd-muted">Loading…</td></tr>}
            {chart?.orders?.length === 0 && <tr><td colSpan={4} className="ipd-muted">No medicines ordered.</td></tr>}
            {(chart?.orders || []).map(o => (
              <tr key={o.medication_order_id} className={o.status !== "AC" ? "ipd-row-dim" : undefined}>
                <td><b>{o.drug_name}</b>{o.status !== "AC" && <span className="badge badge--neutral ipd-gap-l">{o.status === "ST" ? "Stopped" : "Completed"}</span>}
                  <div className="ipd-muted">Dr. {o.ordered_by}{o.instructions ? ` · ${o.instructions}` : ""}</div></td>
                <td>{o.dosage} · {o.frequency_label} · {labelOf(options?.routes, o.route)}</td>
                <td>
                  {o.doses.length === 0 && <span className="ipd-muted">{o.frequency === "sos" ? "As needed" : "None"}</span>}
                  {o.doses.map(d => (
                    <button key={d.medication_dose_id} type="button" className={`ipd-dose ipd-dose--${d.status}${d.overdue ? " ipd-dose--late" : ""}`}
                      disabled={d.status !== "DU" || !role.isNurse || !open} title={d.status === "GV" ? `Given by ${d.given_by} at ${fmtTime(d.given_at)}` : d.skip_reason || ""}
                      aria-label={`${o.drug_name}, ${fmtTime(d.due_at)}: ${d.status === "DU" ? (d.overdue ? "late, record it" : "due, record it") : DOSE_WORD[d.status]}`}
                      onClick={() => setCharting({ dose: d, order: o })}>
                      {fmtTime(d.due_at)} {d.status === "DU" ? (d.overdue ? "· late" : "") : `· ${{ GV: "given", HD: "held", MS: "missed", RF: "refused" }[d.status]}`}
                    </button>
                  ))}
                </td>
                <td className="ipd-nowrap">
                  {open && o.status === "AC" && o.frequency === "sos" && role.isNurse && <button className="btn-outline btn-sm" disabled={busy}
                    onClick={async () => { if (await askConfirm({ title: `Give ${o.drug_name} now?`, message: `A dose of ${o.dosage} is recorded as given by you, now.`, confirmLabel: "Record dose given" })) act(() => ipdApi.giveAsNeeded(o.medication_order_id), reload); }}>Give now</button>}{" "}
                  {open && o.status === "AC" && role.isDoctor && <button className="btn-ghost btn-sm" disabled={busy} aria-label={`Stop ${o.drug_name}`}
                    onClick={async () => { const why = await askReason({ title: `Stop ${o.drug_name}?`, message: "No more doses are put on the chart. Doses already given stay on the record.", label: "Why stop it", required: false, confirmLabel: "Stop medicine", danger: true }); if (why !== null) act(() => ipdApi.stopOrder(o.medication_order_id, why), reload); }}>Stop</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3 className="ipd-section-title">Medicines issued to the ward</h3>
      <p className="ipd-muted ipd-hint">Each issue is charged on the patient's bill; a return takes the charge off.</p>
      {open && (role.isNurse || role.isDesk) && <IssueForm stay={stay} orders={chart?.orders || []} onDone={reload} />}
      <div className="card ipd-table-card">
        <table className="data-table">
          <caption className="sr-only">Medicines issued and returned</caption>
          <thead><tr><th scope="col">When</th><th scope="col">Medicine</th><th scope="col">Units</th><th scope="col">By</th><th scope="col">On the bill</th></tr></thead>
          <tbody>
            {issues?.length === 0 && <tr><td colSpan={5} className="ipd-muted">Nothing issued yet.</td></tr>}
            {pageIssues.map(i => (
              <tr key={i.medicine_issue_id}><td>{fmtDateTime(i.issued_at)}</td><td>{i.medicine}</td>
                <td>{i.quantity < 0 ? `${-i.quantity} returned` : i.quantity}</td><td>{i.issued_by}</td><td>{i.quantity < 0 ? "—" : i.billed ? "Yes" : "Returned"}</td></tr>
            ))}
          </tbody>
        </table>
        {issuesPager}
      </div>
      {ordering && <OrderDialog stay={stay} options={options} onClose={() => setOrdering(false)} onDone={() => { setOrdering(false); reload(); }} />}
      {charting && <DoseDialog {...charting} options={options} onClose={() => setCharting(null)} onDone={() => { setCharting(null); reload(); }} />}
    </div>
  );
}

function IssueForm({ stay, orders, onDone }) {
  const [medicines, setMedicines] = useState([]);
  const [form, setForm] = useState({ medicine: "", quantity: "", ret: false });
  const [act, busy] = useAct();
  useEffect(() => { ipdApi.medicines().then(setMedicines).catch(() => setMedicines([])); }, []);
  const order = orders.find(o => String(o.medicine_id) === String(form.medicine) && o.status === "AC");
  const save = () => act(() => ipdApi.issue(stay.admission_id, { medicine: form.medicine, quantity: (form.ret ? -1 : 1) * Number(form.quantity), order: order?.medication_order_id }),
    () => { setForm({ medicine: "", quantity: "", ret: false }); return onDone(); });
  return (
    <form className="ipd-form card ipd-compose" onSubmit={e => { e.preventDefault(); save(); }}>
      <fieldset className="ipd-fieldset ipd-wide ipd-radios">
        <legend className="sr-only">Issue or return</legend>
        <label className="ipd-check"><input type="radio" name="issue-kind" checked={!form.ret} onChange={() => setForm(f => ({ ...f, ret: false }))} /> Issue to the ward</label>
        <label className="ipd-check"><input type="radio" name="issue-kind" checked={form.ret} onChange={() => setForm(f => ({ ...f, ret: true }))} /> Return unused</label>
      </fieldset>
      <label className="ipd-span2">Medicine
        <select className="form-input" value={form.medicine} onChange={e => setForm(f => ({ ...f, medicine: e.target.value }))}>
          <option value="">Choose…</option>
          {medicines.map(m => <option key={m.medicine_id} value={m.medicine_id}>{m.name}{m.unit_price ? ` · ₹${m.unit_price}` : " · no price set"}</option>)}
        </select>
      </label>
      <label>Units<input className="form-input" type="number" min="1" inputMode="numeric" value={form.quantity} onChange={e => setForm(f => ({ ...f, quantity: e.target.value }))} /></label>
      <button type="submit" className="btn-primary" disabled={busy || !form.medicine || !(Number(form.quantity) > 0)} aria-busy={busy || undefined}>{form.ret ? "Record return" : "Issue medicine"}</button>
    </form>
  );
}

function OrderDialog({ stay, options, onClose, onDone }) {
  const [medicines, setMedicines] = useState([]);
  const [form, setForm] = useState({ medicine: "", drug_name: "", dosage: "", frequency: "bd", route: "oral", instructions: "" });
  const [act, busy] = useAct();
  useEffect(() => { ipdApi.medicines().then(setMedicines).catch(() => setMedicines([])); }, []);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  return (
    <Dialog title="Order a medicine" subtitle="Doses are put on the chart at the hospital's dose times." icon={Pill} onClose={onClose} busy={busy}
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
               <button className="btn-primary ad-btn" disabled={busy || !(form.medicine || form.drug_name.trim()) || !form.dosage.trim()}
                 onClick={() => act(() => ipdApi.addOrder(stay.admission_id, { ...form, medicine: form.medicine || undefined }), onDone)}>Order medicine</button></>}>
      <div className="ad-grid">
        <Field label="From the catalogue" wide>
          <select value={form.medicine} onChange={e => set("medicine", e.target.value)}>
            <option value="">Not in the catalogue (type below)</option>
            {medicines.map(m => <option key={m.medicine_id} value={m.medicine_id}>{m.name}</option>)}
          </select>
        </Field>
        {!form.medicine && <Field label="Medicine name" wide required><input value={form.drug_name} onChange={e => set("drug_name", e.target.value)} /></Field>}
        <Field label="Dose" required hint="For example: 1 tab, 500 mg, 5 ml"><input value={form.dosage} onChange={e => set("dosage", e.target.value)} /></Field>
        <Field label="How often">
          <select value={form.frequency} onChange={e => set("frequency", e.target.value)}>
            {(options?.frequencies || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </Field>
        <Field label="Route">
          <select value={form.route} onChange={e => set("route", e.target.value)}>
            {(options?.routes || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </Field>
        <Field label="Instructions (optional)" wide hint="For example: after food"><input value={form.instructions} onChange={e => set("instructions", e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

function DoseDialog({ dose, order, options, onClose, onDone }) {
  const [status, setStatus] = useState("GV");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [act, busy] = useAct();
  return (
    <Dialog title={`${order.drug_name} · due ${fmtTime(dose.due_at)}`} subtitle={`${order.dosage} · ${order.frequency_label} · ${labelOf(options?.routes, order.route)}`} icon={Pill} onClose={onClose} busy={busy} size="sm"
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
               <button className="btn-primary ad-btn" disabled={busy || (status !== "GV" && !reason)}
                 onClick={() => act(() => ipdApi.chartDose(dose.medication_dose_id, { status, skip_reason: status === "GV" ? "" : reason, note }), onDone)}>
                 {`Record as ${DOSE_WORD[status]}`}</button></>}>
      <fieldset className="ipd-fieldset">
        <legend className="ipd-block-label">The dose was</legend>
        <div className="ipd-radios">
          {Object.entries(DOSE_WORD).map(([k, w]) => (
            <label key={k} className="ipd-check"><input type="radio" name="dose-status" checked={status === k} onChange={() => setStatus(k)} /> {w[0].toUpperCase() + w.slice(1)}</label>
          ))}
        </div>
      </fieldset>
      {status !== "GV" && (
        <Field label="Reason" required wide>
          <select value={reason} onChange={e => setReason(e.target.value)}>
            <option value="">Choose…</option>
            {(options?.lists?.dose_skip_reason || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </Field>
      )}
      <Field label="Note (optional)" wide><input value={note} onChange={e => setNote(e.target.value)} /></Field>
    </Dialog>
  );
}

const DOSE_WORD = { GV: "given", HD: "held", RF: "refused", MS: "missed" };

// ── procedures ──

export function ProceduresTab({ stay, open, options }) {
  const role = useIpdRole();
  const [rows, load] = useLoad(() => ipdApi.procedures({ admission: stay.admission_id }), [stay.admission_id]);
  const [adding, setAdding] = useState(false);
  return (
    <div>
      {open && role.isDoctor && <div className="ipd-toolbar"><button className="btn-primary" onClick={() => setAdding(true)}>Schedule a procedure</button></div>}
      <div className="ipd-list">
        {!rows && <div className="ipd-muted" aria-busy="true">Loading…</div>}
        {rows?.length === 0 && <div className="card ipd-muted">No procedures for this stay.</div>}
        {(rows || []).map(p => <ProcedureCard key={p.procedure_id} procedure={p} onChanged={load} />)}
      </div>
      {adding && <ScheduleProcedureDialog stays={[stay]} options={options} onClose={() => setAdding(false)} onDone={() => { setAdding(false); load(); }} />}
    </div>
  );
}

// ── the running bill ──

export function BillTab({ stay }) {
  // a patient still in: bring the bill up to date first (staff who may only read get it as it stands)
  const open = stay.status === "AD" || stay.status === "DI";
  const [bill, load] = useLoad(() => (open ? ipdApi.refreshBill(stay.admission_id).catch(() => ipdApi.bill(stay.admission_id)) : ipdApi.bill(stay.admission_id)),
                               [stay.admission_id, open]);
  const [pageLines, linesPager] = useListPager(bill?.lines || [], 20, "charges");
  if (!bill) return <div className="ipd-muted" aria-busy={bill === null || undefined}>{bill === null ? "Bringing the bill up to date…" : "No bill yet."}</div>;
  return (
    <div>
      <div className="ipd-toolbar">
        <span>Bill <b>{bill.invoice_number}</b> <span className="badge badge--info ipd-gap-l">{humanize(bill.status)}</span></span>
        <button className="btn-outline btn-sm" onClick={load}>Bring up to date</button>
        <span className="ipd-muted ipd-push">Payments are taken at Billing, using this bill number.</span>
      </div>
      <div className="ipd-totals" role="group" aria-label="Bill totals">
        <div><span>Total</span><b>{money(bill.total)}</b></div>
        <div><span>Paid</span><b>{money(bill.paid)}</b></div>
        <div className={Number(bill.due) > 0 ? "is-due" : ""}><span>Still to pay</span><b>{money(bill.due)}</b></div>
      </div>
      <div className="card ipd-table-card">
        <table className="data-table">
          <caption className="sr-only">Charges on the bill</caption>
          <thead><tr><th scope="col">Charge</th><th scope="col" className="ipd-num">Qty</th><th scope="col" className="ipd-num">Price</th><th scope="col" className="ipd-num">Tax %</th><th scope="col" className="ipd-num">Amount</th></tr></thead>
          <tbody>
            {bill.lines.length === 0 && <tr><td colSpan={5} className="ipd-muted">No charges yet.</td></tr>}
            {pageLines.map(l => <tr key={l.line_id}><td>{l.description}</td><td className="ipd-num">{l.quantity}</td><td className="ipd-num">{money(l.unit_price)}</td><td className="ipd-num">{l.tax_rate}</td><td className="ipd-num">{money(l.total)}</td></tr>)}
          </tbody>
        </table>
        {linesPager}
      </div>
      <p className="ipd-muted">Bed charges follow the hospital's bed-day rule and each room type's price; daily charges are added for each bed-day; medicines for each issue.</p>
    </div>
  );
}

// ── lab tests ──

export function LabTab({ stay, open }) {
  const role = useIpdRole();
  const [lab, load] = useLoad(() => ipdApi.lab(stay.admission_id), [stay.admission_id]);
  const [ordering, setOrdering] = useState(false);
  const [pageLab, labPager] = useListPager(lab?.requests || [], 10, "lab tests");
  if (!lab) return <div className="ipd-muted" aria-busy="true">Loading lab tests…</div>;
  return (
    <div>
      <div className="ipd-toolbar">
        {open && role.isDoctor && <button className="btn-primary" onClick={() => setOrdering(true)}><FlaskConical size={15} aria-hidden="true" /> Order lab tests</button>}
        <span className="ipd-muted">Tests go on the stay's bill; the lab does them without waiting for payment.</span>
      </div>
      <div className="card ipd-table-card">
        <table className="data-table">
          <caption className="sr-only">Lab tests for this stay</caption>
          <thead><tr><th scope="col">Request</th><th scope="col">Test</th><th scope="col">Urgency</th><th scope="col">Status</th><th scope="col">Report</th><th scope="col">Ordered</th></tr></thead>
          <tbody>
            {lab.requests.length === 0 && <tr><td colSpan={6} className="ipd-muted">No lab tests yet.</td></tr>}
            {pageLab.map(r => (
              <tr key={r.lab_request_id}>
                <td>{r.request_number}</td><td>{r.test}</td>
                <td>{r.urgency === "urgent" ? <span className="badge badge--error">Urgent</span> : "Routine"}</td>
                <td>{r.status_label}</td><td>{r.report_status === "delivered" ? <span className="ipd-ok">Ready</span> : r.report_status ? "Being written" : "Not yet"}</td>
                <td>{fmtDateTime(r.ordered_at)}{r.requested_by ? ` · ${r.requested_by}` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {labPager}
      </div>
      {ordering && <LabOrderDialog stay={stay} tests={lab.tests} onClose={() => setOrdering(false)} onDone={() => { setOrdering(false); load(); }} />}
    </div>
  );
}

function LabOrderDialog({ stay, tests, onClose, onDone }) {
  const [act, busy] = useAct();
  const [picked, setPicked] = useState(() => new Set());
  const [form, setForm] = useState({ urgency: "routine", clinical_notes: "" });
  const [find, setFind] = useState("");
  const toggle = (id) => setPicked(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const shown = tests.filter(t => !find.trim() || `${t.name} ${t.code}`.toLowerCase().includes(find.trim().toLowerCase()));
  return (
    <Dialog title="Order lab tests" subtitle="Each test goes on the stay's bill and to the lab." icon={FlaskConical} onClose={onClose} busy={busy}
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
               <button className="btn-primary ad-btn" disabled={busy || picked.size === 0}
                 onClick={() => act(() => ipdApi.orderLab(stay.admission_id, { ...form, tests: [...picked] }), onDone)}>
                 {picked.size === 0 ? "Order tests" : picked.size === 1 ? "Order 1 test" : `Order ${picked.size} tests`}</button></>}>
      <Field label="Find a test" hint="Type part of the name or code"><input type="search" className="form-input" value={find} onChange={e => setFind(e.target.value)} /></Field>
      <fieldset className="ipd-picklist">
        <legend className="sr-only">Tests to order</legend>
        {shown.length === 0 && <div className="ipd-muted">{tests.length === 0 ? "No lab tests are set up yet." : "No test matches that."}</div>}
        {shown.map(t => (
          <label key={t.test_id} className="ipd-check">
            <input type="checkbox" checked={picked.has(t.test_id)} onChange={() => toggle(t.test_id)} /> {t.name}
            <span className="ipd-muted">{[t.code, t.sample_type].filter(Boolean).join(" · ")}</span>
          </label>
        ))}
      </fieldset>
      <Field label="Urgency">
        <select className="form-input" value={form.urgency} onChange={e => setForm(f => ({ ...f, urgency: e.target.value }))}>
          <option value="routine">Routine</option><option value="urgent">Urgent</option>
        </select>
      </Field>
      <Field label="Clinical notes for the lab (optional)"><textarea className="form-input" rows={2} value={form.clinical_notes} onChange={e => setForm(f => ({ ...f, clinical_notes: e.target.value }))} /></Field>
    </Dialog>
  );
}

// ── insurance ──

const EMPTY_INSURANCE = { mode: "CL", insurer: "", tpa: "", policy_number: "", member_id: "", policy_holder: "", relation: "self", valid_till: "",
  pre_auth_number: "", pre_auth_status: "PN", requested_amount: "", approved_amount: "", remarks: "" };

export function InsuranceTab({ stay, options }) {
  const role = useIpdRole();
  const { toastApiError } = useToast();
  const [row, setRow] = useState(undefined);     // undefined: loading; null: no insurance
  const [form, setForm] = useState(null);
  const [act, busy] = useAct();
  const load = useCallback(() => ipdApi.insurance(stay.admission_id).then(r => {
    setRow(r || null);
    setForm(r ? Object.fromEntries(Object.keys(EMPTY_INSURANCE).map(k => [k, r[k] ?? ""])) : null);
  }).catch(e => toastApiError(e, "Could not load the insurance.")), [stay.admission_id, toastApiError]);
  useEffect(() => { load(); }, [load]);
  const editable = role.isDesk && stay.status !== "CN";
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  if (row === undefined) return <div className="card ipd-muted">Loading…</div>;
  if (!form) {
    return (
      <div className="card">
        <p className="ipd-muted">No insurance is recorded for this stay, so the patient pays the bill.{!editable && " The front desk adds insurance."}</p>
        {editable && <button className="btn-primary" onClick={() => setForm({ ...EMPTY_INSURANCE })}>Add insurance</button>}
      </div>
    );
  }
  const input = (k, label, props = {}) => (
    <label>{label}<input className="form-input" disabled={!editable} value={form[k] ?? ""} onChange={e => set(k, e.target.value)} {...props} /></label>
  );
  return (
    <div className="card">
      {row && <div className="ipd-toolbar"><span className="badge badge--info">{row.mode_label}</span><span className="badge badge--warning">Pre-approval: {row.pre_auth_status_label}</span>
        <span className="ipd-muted">Updated {fmtDateTime(row.updated_at)}{row.recorded_by ? ` by ${row.recorded_by}` : ""}</span></div>}
      <div className="ipd-section-title">Policy</div>
      <div className="ipd-form">
        <label>Claim type
          <select className="form-input" disabled={!editable} value={form.mode} onChange={e => set("mode", e.target.value)}>
            {(options?.insurance_modes || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        {input("insurer", "Insurer *")}
        {input("tpa", "TPA")}
        {input("policy_number", "Policy number *")}
        {input("member_id", "Member ID on card")}
        {input("valid_till", "Valid till", { type: "date" })}
        {input("policy_holder", "Policy holder (if not the patient)")}
        <label>Patient is the holder's
          <select className="form-input" disabled={!editable} value={form.relation} onChange={e => set("relation", e.target.value)}>
            {["self", "spouse", "child", "parent", "other"].map(r => <option key={r} value={r}>{r === "self" ? "Self (patient is the holder)" : humanize(r)}</option>)}
          </select>
        </label>
      </div>
      <div className="ipd-section-title">Pre-approval from the insurer</div>
      <div className="ipd-form">
        {input("pre_auth_number", "Pre-approval reference")}
        <label>Status
          <select className="form-input" disabled={!editable} value={form.pre_auth_status} onChange={e => set("pre_auth_status", e.target.value)}>
            {(options?.pre_auth_statuses || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        {input("requested_amount", "Amount asked", { type: "number", min: 0, step: "0.01" })}
        {input("approved_amount", "Amount approved", { type: "number", min: 0, step: "0.01", disabled: !editable || !["AP", "PA"].includes(form.pre_auth_status) })}
        <label className="ipd-wide">Remarks (room rent cap, co-pay, reason for rejection)
          <input className="form-input" disabled={!editable} value={form.remarks} onChange={e => set("remarks", e.target.value)} /></label>
      </div>
      {editable && (
        <div className="ipd-row-end">
          {(!form.insurer.trim() || !form.policy_number.trim()) && <span className="ipd-muted">Fill in the insurer and the policy number to save.</span>}
          {!row && <button className="btn-outline" onClick={() => setForm(null)} disabled={busy}>Cancel</button>}
          <button className="btn-primary" aria-busy={busy || undefined} disabled={busy || !form.insurer.trim() || !form.policy_number.trim()}
            onClick={() => act(() => ipdApi.saveInsurance(stay.admission_id, form), load)}>Save insurance</button>
        </div>
      )}
      {row?.approved_amount && <p className="ipd-muted">Approved {money(row.approved_amount)}. Upload the insurance card and approval letter to the patient's documents.</p>}
    </div>
  );
}

// ── discharge: the summary and leaving ──

const SECTION_STATE = {
  generating: { label: "Writing…", badge: "badge--info" }, generated: { label: "Drafted — check it", badge: "badge--warning" },
  edited: { label: "Checked", badge: "badge--success" }, failed: { label: "Could not write", badge: "badge--error" },
};

export function DischargeTab({ stay, options, onChanged, onStart }) {
  const role = useIpdRole();
  const started = ["DI", "DC"].includes(stay.status);
  const [summary, setSummary] = useState(null);
  const [form, setForm] = useState(null);
  const [dirty, setDirty] = useState(() => new Set());
  const [type, setType] = useState("NR");
  const [act, busy] = useAct();

  const take = useCallback((s, keepEdits = true) => {
    setSummary(s);
    setForm(f => {
      const texts = Object.fromEntries((s.sections || []).map(x => [x.key, keepEdits && f && dirty.has(x.key) ? f.sections[x.key] ?? "" : x.text || ""]));
      if (f && keepEdits) return { ...f, sections: texts };
      return {
        diagnoses: s.content?.diagnoses?.length ? s.content.diagnoses : [{ condition: "", icd10_guess: "", is_primary: true }],
        medications: s.content?.medications || [], sections: texts, follow_up_in_days: s.follow_up_in_days ?? "",
      };
    });
  }, [dirty]);
  const load = useCallback((keepEdits = true) => started && ipdApi.summary(stay.admission_id).then(s => take(s, keepEdits)), [stay.admission_id, started, take]);
  useEffect(() => { load(false); }, [stay.admission_id, started]); // eslint-disable-line react-hooks/exhaustive-deps

  // while the LLM writes, look again every few seconds
  const waiting = summary && (summary.generating || summary.suggesting);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(() => load(true), 3000);
    return () => clearInterval(timer);
  }, [waiting, load]);

  if (!started) {
    if (stay.status === "AD" && role.isDoctor) {
      return <div className="card ipd-muted">The discharge has not started. Starting it opens the discharge summary for you to write and sign.{" "}
        {onStart && <button className="btn-primary btn-sm ipd-gap-l" onClick={onStart}>Start discharge</button>}</div>;
    }
    return <div className="card ipd-muted">{stay.status === "AD" ? "The doctor has not started the discharge yet." : "This stay was not discharged."}</div>;
  }
  if (!summary || !form) return <div className="ipd-muted" aria-busy="true">Loading the discharge summary…</div>;
  const signed = summary.is_signed;
  const editable = !signed && role.isDoctor;
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const setRow = (key, i, k, v) => setForm(f => ({ ...f, [key]: f[key].map((r, j) => j === i ? { ...r, [k]: v } : r) }));
  const setText = (key, text) => { setDirty(d => new Set(d).add(key)); setForm(f => ({ ...f, sections: { ...f.sections, [key]: text } })); };
  const body = () => ({ ...form, sections: Object.fromEntries([...dirty].map(k => [k, form.sections[k] ?? ""])), follow_up_in_days: form.follow_up_in_days || null });
  const save = () => act(() => ipdApi.saveSummary(stay.admission_id, body()), r => { setDirty(new Set()); take(r.data, false); });
  const generate = (payload) => act(async () => {
    if (dirty.size) await ipdApi.saveSummary(stay.admission_id, body());
    return ipdApi.generateSummary(stay.admission_id, payload);
  }, r => { setDirty(new Set()); take(r.data, false); }, "Could not start writing.");
  const c = summary.content || {};
  const templates = options?.settings?.discharge_templates || [];
  const suggested = (summary.suggested_diagnoses || []).filter(d => !form.diagnoses.some(x => x.condition.trim().toLowerCase() === d.condition.toLowerCase()));

  return (
    <div>
      <div className="ipd-toolbar">
        <span className={`badge ${signed ? "badge--success" : "badge--warning"}`}>{signed ? `Signed by Dr. ${summary.signed_by} · ${fmtDateTime(summary.signed_at)}` : "Draft"}</span>
        {editable && templates.length > 1 && (
          <select className="form-input" aria-label="Summary template" value={summary.template || ""} disabled={busy || waiting}
            onChange={async e => { const key = e.target.value; if (await askConfirm({ title: "Switch to this template?", message: "Text under headings both templates share is kept. Other sections follow the new template.", confirmLabel: "Switch template" })) act(() => ipdApi.summaryTemplate(stay.admission_id, key), r => { setDirty(new Set()); take(r.data, false); }); }}>
            {templates.map(t => <option key={t.key} value={t.key}>{t.name}</option>)}
          </select>
        )}
        {editable && <button className="btn-outline ipd-btn-sm" disabled={busy || waiting} onClick={() => generate({ diagnoses: true })}>Draft empty sections and diagnoses</button>}
        {waiting && <span className="ipd-muted">Writing from the stay's records…</span>}
        <button className="btn-outline btn-sm ipd-push" disabled={busy} onClick={() => act(() => ipdApi.summaryPdf(stay.admission_id).then(d => { openPdf(d.pdf_base64, d.file_name); return null; }), null, "Could not make the PDF.")}>Print summary</button>
      </div>
      <div className="card">
        <div className="ipd-section-title">Final diagnoses</div>
        {form.diagnoses.map((d, i) => (
          <div key={i} className="ipd-form ipd-repeat">
            <label className="ipd-span3">Diagnosis<input className="form-input" disabled={!editable} value={d.condition} onChange={e => setRow("diagnoses", i, "condition", e.target.value)} /></label>
            <label>ICD-10<input className="form-input" disabled={!editable} value={d.icd10_guess || ""} onChange={e => setRow("diagnoses", i, "icd10_guess", e.target.value)} /></label>
            <label><span><input type="radio" disabled={!editable} checked={!!d.is_primary} onChange={() => set("diagnoses", form.diagnoses.map((r, j) => ({ ...r, is_primary: j === i })))} /> Primary</span></label>
            {editable && form.diagnoses.length > 1 && <button className="btn-ghost btn-sm" aria-label={`Remove diagnosis ${d.condition || i + 1}`} onClick={() => set("diagnoses", form.diagnoses.filter((_, j) => j !== i))}>Remove</button>}
          </div>
        ))}
        {editable && <button className="btn-outline btn-sm" onClick={() => set("diagnoses", [...form.diagnoses, { condition: "", icd10_guess: "", is_primary: false }])}>Add diagnosis</button>}
        {editable && suggested.length > 0 && (
          <div className="ipd-suggest">
            <span className="ipd-muted">Suggested from the records:</span>
            {suggested.map(d => (
              <button key={d.condition} className="btn-outline btn-sm" aria-label={`Add diagnosis ${d.condition}`}
                onClick={() => set("diagnoses", [...form.diagnoses.filter(x => x.condition.trim()), { ...d, is_primary: d.is_primary && !form.diagnoses.some(x => x.is_primary && x.condition.trim()) }])}>
                + {d.condition}{d.icd10_guess ? ` (${d.icd10_guess})` : ""}
              </button>
            ))}
          </div>
        )}
        {summary.suggest_error && editable && <div className="ipd-muted">{summary.suggest_error}</div>}

        <div className="ipd-section-title">From the stay's records</div>
        <div className="ipd-muted">
          Procedures: {(c.procedures || []).map(p => `${p.name} (${p.performed_on})`).join("; ") || "none"}<br />
          Investigations: {(c.investigations || []).map(t => t.test_name).join("; ") || "none"}<br />
          Days with readings: {(c.vitals || []).length}
        </div>

        {(summary.sections || []).map(x => {
          const st = dirty.has(x.key) ? SECTION_STATE.edited : SECTION_STATE[x.state];
          return (
            <div key={x.key}>
              <div className="ipd-section-title ipd-sec-head">
                <label htmlFor={`sum-${x.key}`}>{x.title}{x.required ? " *" : ""}</label>
                {st && <span className={`badge ${st.badge}`}>{st.label}</span>}
                {editable && x.state !== "generating" && (
                  <button className="btn-outline btn-sm ipd-push" disabled={busy || waiting}
                    onClick={async () => { if (!(form.sections[x.key] || "").trim() || await askConfirm({ title: "Write this section again?", message: "It is drafted again from the stay's records, and the text in it now is replaced.", confirmLabel: "Write again", danger: true })) generate({ sections: [x.key] }); }}>
                    {(form.sections[x.key] || "").trim() ? "Write again" : "Draft"}
                  </button>
                )}
              </div>
              {x.prompt && editable && <div className="ipd-muted ipd-hint">{x.prompt}</div>}
              <textarea id={`sum-${x.key}`} className="form-input ipd-full" rows={x.key.includes("course") || x.key.includes("post_op") ? 5 : 3}
                disabled={!editable || x.state === "generating"} value={form.sections[x.key] ?? ""} onChange={e => setText(x.key, e.target.value)} />
              {x.state === "failed" && x.error && <div className="ipd-muted">{x.error}</div>}
            </div>
          );
        })}

        <div className="ipd-section-title">Medicines on discharge</div>
        {form.medications.map((m, i) => (
          <div key={i} className="ipd-form ipd-repeat">
            <label className="ipd-span2">Medicine<input className="form-input" disabled={!editable} value={m.drug_text || ""} onChange={e => setRow("medications", i, "drug_text", e.target.value)} /></label>
            <label>Dose<input className="form-input" disabled={!editable} value={m.dose || ""} onChange={e => setRow("medications", i, "dose", e.target.value)} /></label>
            <label>How often
              <select className="form-input" disabled={!editable} value={m.frequency || ""} onChange={e => setRow("medications", i, "frequency", e.target.value)}>
                <option value="">—</option>{(options?.frequencies || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
            <label>Days<input className="form-input" type="number" disabled={!editable} value={m.duration_days || ""} onChange={e => setRow("medications", i, "duration_days", e.target.value)} /></label>
            {editable && <button className="btn-ghost btn-sm" aria-label={`Remove ${m.drug_text || "this medicine"}`} onClick={() => set("medications", form.medications.filter((_, j) => j !== i))}>Remove</button>}
          </div>
        ))}
        {form.medications.length === 0 && <p className="ipd-muted">No medicines to take home.</p>}
        {editable && <button className="btn-outline btn-sm" onClick={() => set("medications", [...form.medications, { drug_text: "", dose: "", frequency: "", route: "oral", status: "start" }])}>Add medicine</button>}

        <div className="ipd-form ipd-gap-t">
          <label>Follow-up in days<input className="form-input" type="number" min="0" disabled={!editable} value={form.follow_up_in_days} onChange={e => set("follow_up_in_days", e.target.value)} /></label>
        </div>
        {editable && (
          <div className="ipd-row-end">
            <button className="btn-outline" disabled={busy || waiting} onClick={save}>Save draft</button>
            <button className="btn-primary" disabled={busy || waiting} onClick={async () => {
              if (!(await askConfirm({ title: "Sign the discharge summary?", message: "Once signed it cannot be changed. It goes to the patient's records when they leave.", confirmLabel: "Save and sign", cancelLabel: "Keep editing" }))) return;
              const ok = await save(); if (ok) act(() => ipdApi.signSummary(stay.admission_id), async () => { await load(false); onChanged(); });
            }}>Save and sign</button>
          </div>
        )}
      </div>

      {stay.status === "DI" && (role.isDesk || role.isDoctor) && (
        <div className="card ipd-gap-t">
          <h3 className="ipd-section-title">The patient leaves</h3>
          <div className="ipd-toolbar">
            <label className="ipd-inline-label" htmlFor="discharge-type">Type of discharge</label>
            <select id="discharge-type" className="form-input" value={type} onChange={e => setType(e.target.value)}>
              {(options?.discharge_types || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <button className="btn-primary" disabled={busy || (["NR", "TR"].includes(type) && !signed)} aria-busy={busy || undefined}
              onClick={async () => {
                const kind = labelOf(options?.discharge_types, type);
                if (await askConfirm({ title: `Discharge ${stay.patient.name} now?`, message: `${kind}. The bill is brought up to date, the bed goes for cleaning, and the stay is closed. This cannot be undone here.`, confirmLabel: "Discharge patient", cancelLabel: "Not yet" }))
                  act(() => ipdApi.discharge(stay.admission_id, { discharge_type: type }), onChanged, "Could not discharge.");
              }}>Discharge patient</button>
          </div>
          <p className="ipd-muted">{["NR", "TR"].includes(type) && !signed ? "A normal discharge or a transfer needs the signed summary." :
            "The bill is brought up to date, the bed goes to cleaning, and the signed summary is sent to the patient's records."}</p>
        </div>
      )}
    </div>
  );
}
