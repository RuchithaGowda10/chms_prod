/** pages/ipd/StayTabs.jsx — the tabs of the stay page. Each loads its own data and reloads after a change. */
import { useCallback, useEffect, useState } from "react";
import { askConfirm } from "../../components/common/ConfirmHost";
import { FlaskConical, Pill } from "lucide-react";
import { Dialog, Field } from "../../components/common/Dialog";
import { useToast } from "../../hooks/useToast";
import { ipdApi, fmtDateTime, fmtTime } from "../../api/ipd";
import { todayLocal } from "../../utils/dates";
import { labelOf, money, openPdf, useIpdRole } from "./common";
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

const NOTE_LABEL = { AN: "Admission note", DR: "Doctor's note", NS: "Nursing note", HO: "Handover" };
const AN_REQUIRED = ["chief_complaints", "general_examination"];

export function NotesTab({ stay, open, options }) {
  const role = useIpdRole();
  const [filter, setFilter] = useState("");
  const [notes, load] = useLoad(() => ipdApi.notes(stay.admission_id, filter), [stay.admission_id, filter]);
  const hasAdmissionNote = (notes || []).some(n => n.note_type === "AN" && n.status === "OK");
  const mayWrite = [role.isDoctor && !hasAdmissionNote && "AN", role.isDoctor && "DR", role.isNurse && "NS", role.isNurse && "HO"].filter(Boolean);
  const [type, setType] = useState(role.isDoctor ? "DR" : "NS");
  const [text, setText] = useState("");
  const [sections, setSections] = useState({});
  const [act, busy] = useAct();
  const headings = options?.admission_note_sections || [];
  const writing = mayWrite.includes(type) ? type : mayWrite[0];
  const ready = writing === "AN" ? AN_REQUIRED.every(k => (sections[k] || "").trim()) : !!text.trim();

  return (
    <div>
      {open && stay.status !== "RQ" && mayWrite.length > 0 && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="ipd-toolbar">
            <select className="form-input" value={writing} onChange={e => setType(e.target.value)}>
              {mayWrite.map(t => <option key={t} value={t}>{NOTE_LABEL[t]}</option>)}
            </select>
            {role.isDoctor && !hasAdmissionNote && writing !== "AN" && <span className="ipd-muted">This stay has no admission note yet.</span>}
          </div>
          {writing === "AN" && (
            <div className="ipd-form">
              {headings.map(h => (
                <label key={h.key} style={{ gridColumn: "1 / -1" }}>{h.label}{AN_REQUIRED.includes(h.key) ? " *" : ""}
                  <textarea className="form-input" rows={2} value={sections[h.key] || ""} onChange={e => setSections(x => ({ ...x, [h.key]: e.target.value }))} />
                </label>
              ))}
            </div>
          )}
          <textarea className="form-input" rows={writing === "AN" ? 2 : 3} style={{ width: "100%" }} value={text} onChange={e => setText(e.target.value)}
            placeholder={writing === "AN" ? "Anything else (optional)…" : "Write the note…"} />
          <div style={{ marginTop: 8, textAlign: "right" }}>
            <button className="btn-primary" disabled={busy || !ready}
              onClick={() => act(() => ipdApi.addNote(stay.admission_id, { note_type: writing, text, sections: writing === "AN" ? sections : undefined }),
                () => { setText(""); setSections({}); return load(); })}>Save note</button>
          </div>
        </div>
      )}
      <div className="ipd-toolbar">
        {["", "AN", "DR", "NS", "HO"].map(t => (
          <button key={t || "all"} className={filter === t ? "btn-primary ipd-btn-sm" : "btn-outline ipd-btn-sm"} onClick={() => setFilter(t)}>{t ? NOTE_LABEL[t] + "s" : "All"}</button>
        ))}
      </div>
      <div className="ipd-list">
        {notes?.length === 0 && <div className="ipd-muted">No notes yet.</div>}
        {(notes || []).map(n => (
          <div key={n.ipd_note_id} className={`ipd-item${n.status === "EE" ? " ipd-item--void" : ""}`}>
            <header>
              <span className={`badge ${n.note_type === "DR" || n.note_type === "AN" ? "badge--primary" : n.note_type === "HO" ? "badge--warning" : "badge--info"}`}>{n.note_type_label}</span>
              <span>{n.written_by} · {fmtDateTime(n.written_at)}</span>
              {n.status === "EE" && <span>Entered in error: {n.error_reason}</span>}
              {n.status === "OK" && n.written_by_id === role.userId && (
                <button className="btn-outline ipd-btn-sm" style={{ marginLeft: "auto" }} disabled={busy}
                  onClick={() => { const r = window.prompt("Why is this note wrong?"); if (r) act(() => ipdApi.voidNote(n.ipd_note_id, r), load); }}>Entered in error</button>
              )}
            </header>
            {(n.sections || []).map(x => <p key={x.key} style={{ margin: "4px 0" }}><b>{x.label}:</b> {x.text}</p>)}
            {n.text && <p>{n.text}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── readings ──

const READINGS = [
  ["systolic_bp", "BP systolic"], ["diastolic_bp", "BP diastolic"], ["pulse_rate", "Pulse"], ["temperature", "Temp °C"], ["spo2", "SpO₂ %"],
  ["respiratory_rate", "Resp. rate"], ["blood_sugar_rbs", "Sugar (RBS)"], ["weight_kg", "Weight kg"],
];
const value = (row, code) => row.values?.[code]?.v ?? "";

export function VitalsTab({ stay, open }) {
  const role = useIpdRole();
  const [rows, load] = useLoad(() => ipdApi.vitals(stay.admission_id), [stay.admission_id]);
  const [form, setForm] = useState({});
  const [act, busy] = useAct();
  const save = () => {
    const body = Object.fromEntries(Object.entries(form).filter(([, v]) => v !== "" && v != null));
    return act(() => ipdApi.addVitals(stay.admission_id, body), () => { setForm({}); return load(); });
  };
  return (
    <div>
      {open && stay.status !== "RQ" && (role.isNurse || role.isDoctor) && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="ipd-form">
            {READINGS.map(([code, label]) => (
              <label key={code}>{label}<input className="form-input" type="number" step="any" value={form[code] ?? ""} onChange={e => setForm(f => ({ ...f, [code]: e.target.value }))} /></label>
            ))}
            <label className="ipd-wide">Note<input className="form-input" value={form.nurse_notes ?? ""} onChange={e => setForm(f => ({ ...f, nurse_notes: e.target.value }))} /></label>
          </div>
          <div style={{ textAlign: "right" }}><button className="btn-primary" disabled={busy || Object.values(form).every(v => v === "")} onClick={save}>Save readings</button></div>
        </div>
      )}
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table className="data-table">
          <thead><tr><th>Time</th>{READINGS.map(([c, l]) => <th key={c}>{l}</th>)}<th>Note</th><th>By</th><th /></tr></thead>
          <tbody>
            {rows?.length === 0 && <tr><td colSpan={READINGS.length + 4} className="ipd-muted">No readings yet.</td></tr>}
            {(rows || []).map(r => (
              <tr key={r.vitals_id} style={r.status === "EE" ? { opacity: .5, textDecoration: "line-through" } : undefined}>
                <td>{fmtDateTime(r.recorded_at)}</td>
                {READINGS.map(([c]) => <td key={c}>{value(r, c)}</td>)}
                <td>{r.nurse_notes}</td><td>{r.recorded_by}</td>
                <td>{r.status === "OK" && open && <button className="btn-outline ipd-btn-sm" disabled={busy}
                  onClick={() => { const why = window.prompt("Why is this reading wrong?"); if (why) act(() => ipdApi.voidVitals(r.vitals_id, why), load); }}>Wrong</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ipd-muted">The timeline shows the last reading of each day once the stay is discharged.</p>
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

  return (
    <div>
      <div className="ipd-toolbar">
        <input type="date" className="form-input" value={date} onChange={e => setDate(e.target.value)} />
        {open && role.isDoctor && <button className="btn-primary" onClick={() => setOrdering(true)}><Pill size={15} /> Order medicine</button>}
      </div>
      <div className="ipd-section-title">Medicine chart</div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table className="data-table">
          <thead><tr><th>Medicine</th><th>Dose · how often · route</th><th>Doses on {date}</th><th /></tr></thead>
          <tbody>
            {chart?.orders?.length === 0 && <tr><td colSpan={4} className="ipd-muted">No medicines ordered.</td></tr>}
            {(chart?.orders || []).map(o => (
              <tr key={o.medication_order_id}>
                <td><b>{o.drug_name}</b>{o.status !== "AC" && <span className="badge badge--neutral" style={{ marginLeft: 6 }}>{o.status === "ST" ? "Stopped" : "Completed"}</span>}
                  <div className="ipd-muted">Dr. {o.ordered_by}{o.instructions ? ` · ${o.instructions}` : ""}</div></td>
                <td>{o.dosage} · {o.frequency_label} · {o.route}</td>
                <td>
                  {o.doses.length === 0 && <span className="ipd-muted">{o.frequency === "sos" ? "As needed" : "None"}</span>}
                  {o.doses.map(d => (
                    <button key={d.medication_dose_id} type="button" className={`ipd-dose ipd-dose--${d.status}${d.overdue ? " ipd-dose--late" : ""}`}
                      disabled={d.status !== "DU" || !role.isNurse || !open} title={d.status === "GV" ? `Given by ${d.given_by} at ${fmtTime(d.given_at)}` : d.skip_reason || ""}
                      onClick={() => setCharting({ dose: d, order: o })}>
                      {fmtTime(d.due_at)} {d.status === "DU" ? (d.overdue ? "· late" : "") : `· ${{ GV: "given", HD: "held", MS: "missed", RF: "refused" }[d.status]}`}
                    </button>
                  ))}
                </td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {open && o.status === "AC" && o.frequency === "sos" && role.isNurse && <button className="btn-outline ipd-btn-sm" disabled={busy}
                    onClick={() => act(() => ipdApi.giveAsNeeded(o.medication_order_id), reload)}>Give now</button>}{" "}
                  {open && o.status === "AC" && role.isDoctor && <button className="btn-outline ipd-btn-sm" disabled={busy}
                    onClick={() => { const why = window.prompt("Why stop this medicine? (optional)", ""); if (why !== null) act(() => ipdApi.stopOrder(o.medication_order_id, why), reload); }}>Stop</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="ipd-section-title">Issued to the ward (charged on the bill)</div>
      {open && (role.isNurse || role.isDesk) && <IssueForm stay={stay} orders={chart?.orders || []} onDone={reload} />}
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table className="data-table">
          <thead><tr><th>When</th><th>Medicine</th><th>Units</th><th>By</th><th>Billed</th></tr></thead>
          <tbody>
            {issues?.length === 0 && <tr><td colSpan={5} className="ipd-muted">Nothing issued yet.</td></tr>}
            {(issues || []).map(i => (
              <tr key={i.medicine_issue_id}><td>{fmtDateTime(i.issued_at)}</td><td>{i.medicine}</td>
                <td>{i.quantity < 0 ? `${-i.quantity} returned` : i.quantity}</td><td>{i.issued_by}</td><td>{i.quantity < 0 ? "—" : i.billed ? "Yes" : "Returned"}</td></tr>
            ))}
          </tbody>
        </table>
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
    <div className="ipd-form card" style={{ marginBottom: 10 }}>
      <label style={{ gridColumn: "span 2" }}>Medicine
        <select className="form-input" value={form.medicine} onChange={e => setForm(f => ({ ...f, medicine: e.target.value }))}>
          <option value="">Choose…</option>
          {medicines.map(m => <option key={m.medicine_id} value={m.medicine_id}>{m.name}{m.unit_price ? ` · ₹${m.unit_price}` : " · no price"}</option>)}
        </select>
      </label>
      <label>Units<input className="form-input" type="number" min="1" value={form.quantity} onChange={e => setForm(f => ({ ...f, quantity: e.target.value }))} /></label>
      <label><span><input type="checkbox" checked={form.ret} onChange={e => setForm(f => ({ ...f, ret: e.target.checked }))} /> Return</span></label>
      <button className="btn-primary" disabled={busy || !form.medicine || !(Number(form.quantity) > 0)} onClick={save}>{form.ret ? "Record return" : "Issue"}</button>
    </div>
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
                 onClick={() => act(() => ipdApi.addOrder(stay.admission_id, { ...form, medicine: form.medicine || undefined }), onDone)}>Order</button></>}>
      <div className="ad-grid">
        <Field label="From the catalogue" wide>
          <select value={form.medicine} onChange={e => set("medicine", e.target.value)}>
            <option value="">Not in the catalogue (type below)</option>
            {medicines.map(m => <option key={m.medicine_id} value={m.medicine_id}>{m.name}</option>)}
          </select>
        </Field>
        {!form.medicine && <Field label="Medicine" wide><input value={form.drug_name} onChange={e => set("drug_name", e.target.value)} /></Field>}
        <Field label="Dose" required><input aria-label="1 tab, 500 mg, 5 ml" value={form.dosage} onChange={e => set("dosage", e.target.value)} placeholder="1 tab, 500 mg, 5 ml" /></Field>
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
        <Field label="Instructions" wide><input value={form.instructions} onChange={e => set("instructions", e.target.value)} /></Field>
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
    <Dialog title={`${order.drug_name} · due ${fmtTime(dose.due_at)}`} subtitle={`${order.dosage} · ${order.frequency_label} · ${order.route}`} icon={Pill} onClose={onClose} busy={busy} size="sm"
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
               <button className="btn-primary ad-btn" disabled={busy || (status !== "GV" && !reason)}
                 onClick={() => act(() => ipdApi.chartDose(dose.medication_dose_id, { status, skip_reason: status === "GV" ? "" : reason, note }), onDone)}>Save</button></>}>
      <Field label="The dose was" wide>
        <select value={status} onChange={e => setStatus(e.target.value)}>
          <option value="GV">Given</option><option value="HD">Held</option><option value="RF">Refused</option><option value="MS">Missed</option>
        </select>
      </Field>
      {status !== "GV" && (
        <Field label="Reason" required wide>
          <select value={reason} onChange={e => setReason(e.target.value)}>
            <option value="">Choose…</option>
            {(options?.lists?.dose_skip_reason || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </Field>
      )}
      <Field label="Note" wide><input value={note} onChange={e => setNote(e.target.value)} /></Field>
    </Dialog>
  );
}

// ── procedures ──

export function ProceduresTab({ stay, open, options }) {
  const role = useIpdRole();
  const [rows, load] = useLoad(() => ipdApi.procedures({ admission: stay.admission_id }), [stay.admission_id]);
  const [adding, setAdding] = useState(false);
  return (
    <div>
      {open && role.isDoctor && <div className="ipd-toolbar"><button className="btn-primary" onClick={() => setAdding(true)}>Schedule procedure</button></div>}
      <div className="ipd-list">
        {rows?.length === 0 && <div className="ipd-muted">No procedures.</div>}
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
  if (!bill) return <div className="ipd-muted">{bill === null ? "Loading…" : "No bill yet."}</div>;
  return (
    <div>
      <div className="ipd-toolbar">
        <span>Bill <b>{bill.invoice_number}</b> · <span className="badge badge--info">{bill.status.replace("_", " ")}</span></span>
        <button className="btn-outline ipd-btn-sm" onClick={load}>Bring up to date</button>
        <span className="ipd-muted">Payments are taken at Billing, on this bill number.</span>
      </div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table className="data-table">
          <thead><tr><th>Line</th><th>Qty</th><th>Price</th><th>Tax %</th><th>Amount</th></tr></thead>
          <tbody>
            {bill.lines.length === 0 && <tr><td colSpan={5} className="ipd-muted">No charges yet.</td></tr>}
            {bill.lines.map(l => <tr key={l.line_id}><td>{l.description}</td><td>{l.quantity}</td><td>{money(l.unit_price)}</td><td>{l.tax_rate}</td><td>{money(l.total)}</td></tr>)}
          </tbody>
        </table>
      </div>
      <div className="ipd-total"><span>Total <b>{money(bill.total)}</b></span><span>Paid <b>{money(bill.paid)}</b></span><span>Due <b>{money(bill.due)}</b></span></div>
      <p className="ipd-muted">Bed-days follow the hospital's bed-day rule and each room type's bed price; daily charges are added per bed-day; medicines per issue.</p>
    </div>
  );
}

// ── lab tests ──

export function LabTab({ stay, open }) {
  const role = useIpdRole();
  const [lab, load] = useLoad(() => ipdApi.lab(stay.admission_id), [stay.admission_id]);
  const [ordering, setOrdering] = useState(false);
  if (!lab) return <div className="ipd-muted">Loading…</div>;
  return (
    <div>
      <div className="ipd-toolbar">
        {open && role.isDoctor && <button className="btn-primary ipd-btn-sm" onClick={() => setOrdering(true)}><FlaskConical size={14} /> Order lab tests</button>}
        <span className="ipd-muted">Tests go on the stay's bill; the lab reports without waiting for payment.</span>
      </div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table className="data-table">
          <thead><tr><th>Request</th><th>Test</th><th>Urgency</th><th>Status</th><th>Report</th><th>Ordered</th></tr></thead>
          <tbody>
            {lab.requests.length === 0 && <tr><td colSpan={6} className="ipd-muted">No lab tests yet.</td></tr>}
            {lab.requests.map(r => (
              <tr key={r.lab_request_id}>
                <td>{r.request_number}</td><td>{r.test}</td>
                <td>{r.urgency === "urgent" ? <span className="badge badge--error">Urgent</span> : "Routine"}</td>
                <td>{r.status_label}</td><td>{r.report_status === "delivered" ? "Ready" : r.report_status ? "Being written" : "-"}</td>
                <td>{fmtDateTime(r.ordered_at)}{r.requested_by ? ` · ${r.requested_by}` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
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
                 onClick={() => act(() => ipdApi.orderLab(stay.admission_id, { ...form, tests: [...picked] }), onDone)}>Order {picked.size || ""}</button></>}>
      <Field label="Find a test"><input aria-label="Name or code" className="form-input" value={find} onChange={e => setFind(e.target.value)} placeholder="Name or code" /></Field>
      <div style={{ maxHeight: 220, overflowY: "auto", border: "1px solid var(--color-border)", borderRadius: 8, padding: 6, marginBottom: 10 }}>
        {shown.length === 0 && <div className="ipd-muted">No lab tests set up.</div>}
        {shown.map(t => (
          <label key={t.test_id} style={{ display: "flex", gap: 8, alignItems: "center", padding: "3px 4px" }}>
            <input type="checkbox" checked={picked.has(t.test_id)} onChange={() => toggle(t.test_id)} /> {t.name}
            <span className="ipd-muted">{[t.code, t.sample_type].filter(Boolean).join(" · ")}</span>
          </label>
        ))}
      </div>
      <Field label="Urgency">
        <select className="form-input" value={form.urgency} onChange={e => setForm(f => ({ ...f, urgency: e.target.value }))}>
          <option value="routine">Routine</option><option value="urgent">Urgent</option>
        </select>
      </Field>
      <Field label="Clinical notes"><textarea className="form-input" rows={2} value={form.clinical_notes} onChange={e => setForm(f => ({ ...f, clinical_notes: e.target.value }))} /></Field>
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
        <p className="ipd-muted">No insurance recorded for this stay; the patient pays the bill.</p>
        {editable && <button className="btn-primary" onClick={() => setForm({ ...EMPTY_INSURANCE })}>Add insurance</button>}
      </div>
    );
  }
  const input = (k, label, props = {}) => (
    <label>{label}<input className="form-input" disabled={!editable} value={form[k] ?? ""} onChange={e => set(k, e.target.value)} {...props} /></label>
  );
  return (
    <div className="card">
      {row && <div className="ipd-toolbar"><span className="badge badge--info">{row.mode_label}</span><span className="badge badge--warning">Pre-auth {row.pre_auth_status_label}</span>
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
            {["self", "spouse", "child", "parent", "other"].map(r => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
      </div>
      <div className="ipd-section-title">Pre-authorisation</div>
      <div className="ipd-form">
        {input("pre_auth_number", "Pre-auth reference")}
        <label>Status
          <select className="form-input" disabled={!editable} value={form.pre_auth_status} onChange={e => set("pre_auth_status", e.target.value)}>
            {(options?.pre_auth_statuses || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        {input("requested_amount", "Amount asked", { type: "number", min: 0, step: "0.01" })}
        {input("approved_amount", "Amount approved", { type: "number", min: 0, step: "0.01", disabled: !editable || !["AP", "PA"].includes(form.pre_auth_status) })}
        <label style={{ gridColumn: "1 / -1" }}>Remarks (room rent cap, co-pay, rejection reason)
          <input className="form-input" disabled={!editable} value={form.remarks} onChange={e => set("remarks", e.target.value)} /></label>
      </div>
      {editable && (
        <div style={{ textAlign: "right" }}>
          {!row && <button className="btn-outline" onClick={() => setForm(null)} disabled={busy}>Cancel</button>}{" "}
          <button className="btn-primary" disabled={busy || !form.insurer.trim() || !form.policy_number.trim()}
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

export function DischargeTab({ stay, options, onChanged }) {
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

  if (!started) return <div className="card ipd-muted">{role.isDoctor && stay.status === "AD" ? "Start the discharge (top right) to draft the summary." : "The doctor has not started the discharge."}</div>;
  if (!summary || !form) return <div className="ipd-muted">Loading…</div>;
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
          <select className="form-input" value={summary.template || ""} disabled={busy || waiting}
            onChange={async e => { const key = e.target.value; if (await askConfirm({ title: "Switch to this template?", message: "Text under headings both templates share is kept. Other sections follow the new template.", confirmLabel: "Switch template" })) act(() => ipdApi.summaryTemplate(stay.admission_id, key), r => { setDirty(new Set()); take(r.data, false); }); }}>
            {templates.map(t => <option key={t.key} value={t.key}>{t.name}</option>)}
          </select>
        )}
        {editable && <button className="btn-outline ipd-btn-sm" disabled={busy || waiting} onClick={() => generate({ diagnoses: true })}>Draft empty sections and diagnoses</button>}
        {waiting && <span className="ipd-muted">Writing from the stay's records…</span>}
        <button className="btn-outline ipd-btn-sm" style={{ marginLeft: "auto" }} onClick={() => act(() => ipdApi.summaryPdf(stay.admission_id).then(d => { openPdf(d.pdf_base64, d.file_name); return null; }))}>Print</button>
      </div>
      <div className="card">
        <div className="ipd-section-title">Final diagnoses</div>
        {form.diagnoses.map((d, i) => (
          <div key={i} className="ipd-form" style={{ marginBottom: 6 }}>
            <label style={{ gridColumn: "span 3" }}>Diagnosis<input className="form-input" disabled={!editable} value={d.condition} onChange={e => setRow("diagnoses", i, "condition", e.target.value)} /></label>
            <label>ICD-10<input className="form-input" disabled={!editable} value={d.icd10_guess || ""} onChange={e => setRow("diagnoses", i, "icd10_guess", e.target.value)} /></label>
            <label><span><input type="radio" disabled={!editable} checked={!!d.is_primary} onChange={() => set("diagnoses", form.diagnoses.map((r, j) => ({ ...r, is_primary: j === i })))} /> Primary</span></label>
            {editable && form.diagnoses.length > 1 && <button className="btn-outline ipd-btn-sm" onClick={() => set("diagnoses", form.diagnoses.filter((_, j) => j !== i))}>Remove</button>}
          </div>
        ))}
        {editable && <button className="btn-outline ipd-btn-sm" onClick={() => set("diagnoses", [...form.diagnoses, { condition: "", icd10_guess: "", is_primary: false }])}>Add diagnosis</button>}
        {editable && suggested.length > 0 && (
          <div style={{ marginTop: 8, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <span className="ipd-muted">Suggested from the records:</span>
            {suggested.map(d => (
              <button key={d.condition} className="btn-outline ipd-btn-sm" title="Add this diagnosis"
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
              <div className="ipd-section-title" style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span>{x.title}{x.required ? " *" : ""}</span>
                {st && <span className={`badge ${st.badge}`}>{st.label}</span>}
                {editable && x.state !== "generating" && (
                  <button className="btn-outline ipd-btn-sm" style={{ marginLeft: "auto" }} disabled={busy || waiting}
                    onClick={async () => { if (!(form.sections[x.key] || "").trim() || await askConfirm({ title: "Write this section again?", message: "It is drafted again from the stay's records, and the text in it now is replaced.", confirmLabel: "Write again", danger: true })) generate({ sections: [x.key] }); }}>
                    {(form.sections[x.key] || "").trim() ? "Write again" : "Draft"}
                  </button>
                )}
              </div>
              {x.prompt && editable && <div className="ipd-muted" style={{ fontSize: 12, marginBottom: 4 }}>{x.prompt}</div>}
              <textarea className="form-input" rows={x.key.includes("course") || x.key.includes("post_op") ? 5 : 3} style={{ width: "100%" }}
                disabled={!editable || x.state === "generating"} value={form.sections[x.key] ?? ""} onChange={e => setText(x.key, e.target.value)} />
              {x.state === "failed" && x.error && <div className="ipd-muted">{x.error}</div>}
            </div>
          );
        })}

        <div className="ipd-section-title">Medicines on discharge</div>
        {form.medications.map((m, i) => (
          <div key={i} className="ipd-form" style={{ marginBottom: 6 }}>
            <label style={{ gridColumn: "span 2" }}>Medicine<input className="form-input" disabled={!editable} value={m.drug_text || ""} onChange={e => setRow("medications", i, "drug_text", e.target.value)} /></label>
            <label>Dose<input className="form-input" disabled={!editable} value={m.dose || ""} onChange={e => setRow("medications", i, "dose", e.target.value)} /></label>
            <label>How often
              <select className="form-input" disabled={!editable} value={m.frequency || ""} onChange={e => setRow("medications", i, "frequency", e.target.value)}>
                <option value="">—</option>{(options?.frequencies || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
            <label>Days<input className="form-input" type="number" disabled={!editable} value={m.duration_days || ""} onChange={e => setRow("medications", i, "duration_days", e.target.value)} /></label>
            {editable && <button className="btn-outline ipd-btn-sm" onClick={() => set("medications", form.medications.filter((_, j) => j !== i))}>Remove</button>}
          </div>
        ))}
        {editable && <button className="btn-outline ipd-btn-sm" onClick={() => set("medications", [...form.medications, { drug_text: "", dose: "", frequency: "", route: "oral", status: "start" }])}>Add medicine</button>}

        <div className="ipd-form" style={{ marginTop: 12 }}>
          <label>Follow-up in days<input className="form-input" type="number" min="0" disabled={!editable} value={form.follow_up_in_days} onChange={e => set("follow_up_in_days", e.target.value)} /></label>
        </div>
        {editable && (
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button className="btn-outline" disabled={busy || waiting} onClick={save}>Save draft</button>
            <button className="btn-primary" disabled={busy || waiting} onClick={async () => { const ok = await save(); if (ok) act(() => ipdApi.signSummary(stay.admission_id), async () => { await load(false); onChanged(); }); }}>Save and sign</button>
          </div>
        )}
      </div>

      {stay.status === "DI" && (role.isDesk || role.isDoctor) && (
        <div className="card" style={{ marginTop: 14 }}>
          <div className="ipd-section-title">Patient leaves</div>
          <div className="ipd-toolbar">
            <select className="form-input" value={type} onChange={e => setType(e.target.value)}>
              {(options?.discharge_types || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <button className="btn-primary" disabled={busy || (["NR", "TR"].includes(type) && !signed)}
              onClick={() => act(() => ipdApi.discharge(stay.admission_id, { discharge_type: type }), onChanged, "Could not discharge.")}>Discharge now</button>
          </div>
          <p className="ipd-muted">{["NR", "TR"].includes(type) && !signed ? "A normal discharge or a transfer needs the signed summary." :
            "The bill is brought up to date, the bed goes to cleaning, and the signed summary is sent to the patient's records."}</p>
        </div>
      )}
    </div>
  );
}
