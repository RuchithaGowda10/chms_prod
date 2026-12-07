/** pages/ipd/TheatrePage.jsx — the theatre list: the day's procedures and surgeries, by theatre (room). Doctors schedule them for a stay; on the day
 *  the team ticks the pre-op checklist, starts and finishes the procedure (finishing charges it on the stay's bill) and writes the operation notes.
 *  ProcedureCard and ScheduleProcedureDialog are shared with the stay page's Procedures tab. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { askConfirm } from "../../components/common/ConfirmHost";
import { Link } from "react-router-dom";
import { Scissors } from "lucide-react";
import { AppShell } from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import { Dialog, Field } from "../../components/common/Dialog";
import { useToast } from "../../hooks/useToast";
import { ipdApi, fmtDateTime, fmtTime, PROCEDURE_STATUS } from "../../api/ipd";
import { ROUTES } from "../../config/routes.config";
import { todayLocal } from "../../utils/dates";
import { PatientLine, labelOf, useIpdOptions, useIpdRole } from "./common";

const NOTES = [
  ["findings", "Findings"], ["procedure_notes", "Procedure notes"], ["complications", "Complications"], ["post_op_instructions", "Post-op instructions"],
];

export default function TheatrePage() {
  const role = useIpdRole();
  const options = useIpdOptions();
  const { toastApiError } = useToast();
  const [day, setDay] = useState(todayLocal());
  const [room, setRoom] = useState("");
  const [rows, setRows] = useState(null);
  const [stays, setStays] = useState(null);

  const load = useCallback(() => ipdApi.procedures({ date: day, room: room || undefined }).then(setRows)
    .catch(e => toastApiError(e, "Could not load the theatre list.")), [day, room, toastApiError]);
  useEffect(() => { load(); }, [load]);

  const openSchedule = () => ipdApi.admissions({ status: "AD,DI" }).then(setStays).catch(e => toastApiError(e, "Could not load the stays."));
  const usedRooms = useMemo(() => {
    const ids = new Set((rows || []).map(p => p.room_id).filter(Boolean));
    return (options?.rooms || []).filter(r => ids.has(r.room_id) || String(r.room_id) === String(room));
  }, [rows, options, room]);
  const groups = useMemo(() => {
    const out = {};
    (rows || []).forEach(p => { (out[p.room || "No theatre given"] ||= []).push(p); });
    return Object.entries(out).sort(([a], [b]) => a.localeCompare(b));
  }, [rows]);

  return (
    <AppShell>
      <PageShell title="Operation theatre" description="The procedures booked for a day. Pick a date to see that day's list."
        action={role.isDoctor && <button className="btn-primary" onClick={openSchedule}><Scissors size={15} /> Schedule procedure</button>}>
        <div className="ipd-toolbar">
          <input className="form-input" type="date" value={day} onChange={e => setDay(e.target.value)} />
          <select className="form-input" value={room} onChange={e => setRoom(e.target.value)}>
            <option value="">All theatres</option>
            {(options?.rooms || []).map(r => <option key={r.room_id} value={r.room_id}>{r.name} · {r.floor}</option>)}
          </select>
          <span className="ipd-muted">{rows ? `${rows.length} on this day` : "Loading…"}{usedRooms.length > 1 ? ` · ${usedRooms.length} theatres` : ""}</span>
        </div>
        {rows?.length === 0 && <div className="card ipd-muted">Nothing scheduled on this day.</div>}
        {groups.map(([name, list]) => (
          <div key={name} style={{ marginBottom: 18 }}>
            <div className="ipd-section-title">{name}</div>
            <div className="ipd-list">{list.map(p => <ProcedureCard key={p.procedure_id} procedure={p} onChanged={load} showStay />)}</div>
          </div>
        ))}
        {stays && <ScheduleProcedureDialog stays={stays} options={options} day={day} onClose={() => setStays(null)} onDone={() => { setStays(null); load(); }} />}
      </PageShell>
    </AppShell>
  );
}

/** One procedure: its slot and team, the pre-op checklist, the notes, and the actions its status allows. */
export function ProcedureCard({ procedure: p, onChanged, showStay = false }) {
  const role = useIpdRole();
  const options = useIpdOptions();
  const { toastSuccess, toastApiError } = useToast();
  const [openCard, setOpenCard] = useState(p.status === "PR");
  const [notes, setNotes] = useState(() => Object.fromEntries(NOTES.map(([k]) => [k, p[k] || ""])));
  const [bloodLoss, setBloodLoss] = useState(p.blood_loss_ml ?? "");
  const [implants, setImplants] = useState((p.implants || []).map(i => (typeof i === "string" ? i : i.name)).join(", "));
  const [busy, setBusy] = useState(false);
  const status = PROCEDURE_STATUS[p.status] || { label: p.status_label, badge: "badge--neutral" };
  const closed = ["DN", "CN"].includes(p.status);
  const clinical = role.isDoctor || role.isNurse;
  const checklist = Object.entries(p.pre_op_checklist || {});
  const ready = checklist.every(([, v]) => v);

  async function send(body, fallback = "Could not save.") {
    setBusy(true);
    try { const r = await ipdApi.updateProcedure(p.procedure_id, body); toastSuccess(r.message || "Saved."); await onChanged?.(); return true; }
    catch (e) { toastApiError(e, fallback); return false; }
    finally { setBusy(false); }
  }
  const noteBody = () => ({
    ...notes, blood_loss_ml: bloodLoss === "" ? null : Number(bloodLoss),
    implants: implants.split(",").map(x => x.trim()).filter(Boolean).map(name => ({ name })),
  });

  return (
    <div className="ipd-item">
      <header>
        <span className={`badge ${status.badge}`}>{status.label}</span>
        <b>{p.procedure_name}</b>{p.procedure_code && <span className="ipd-muted">({p.procedure_code})</span>}
        <span>{fmtDateTime(p.scheduled_at)}</span>
        {p.room && <span className="ipd-muted">{p.room}</span>}
        <span className={`badge ${p.visit_type === "IP" ? "badge--primary" : "badge--neutral"}`}>{p.visit_type}</span>
        {p.billed && <span className="badge badge--success">Billed</span>}
        <button className="btn-outline ipd-btn-sm" style={{ marginLeft: "auto" }} onClick={() => setOpenCard(o => !o)}>{openCard ? "Close" : "Open"}</button>
      </header>
      <div className="ipd-meta" style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 13 }}>
        {showStay && <PatientLine patient={p.patient} />}
        {showStay && p.admission_id && <Link to={ROUTES.IPD.STAY(p.admission_id)}>Open stay</Link>}
        <span>Surgeon Dr. {p.surgeon || "—"}</span>
        {p.anaesthetist && <span>Anaesthetist Dr. {p.anaesthetist}</span>}
        {p.anaesthesia_type && <span>{labelOf(options?.anaesthesia_types, p.anaesthesia_type)} anaesthesia</span>}
        {p.started_at && <span>Started {fmtTime(p.started_at)}</span>}
        {p.ended_at && <span>Ended {fmtTime(p.ended_at)}</span>}
      </div>

      {openCard && (
        <div style={{ marginTop: 10 }}>
          {checklist.length > 0 && (
            <>
              <div className="ipd-section-title">Pre-op checklist</div>
              <div className="ipd-checklist" style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                {checklist.map(([item, done]) => (
                  <label key={item} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <input type="checkbox" checked={!!done} disabled={busy || p.status !== "SC" || !clinical}
                      onChange={e => send({ pre_op_checklist: { [item]: e.target.checked } })} /> {item}
                  </label>
                ))}
              </div>
            </>
          )}
          {p.status !== "SC" && (
            <>
              <div className="ipd-section-title">Operation notes</div>
              <div className="ipd-form">
                {NOTES.map(([k, label]) => (
                  <label key={k} style={{ gridColumn: "1 / -1" }}>{label}
                    <textarea className="form-input" rows={2} disabled={!clinical || p.status === "CN"} value={notes[k]} onChange={e => setNotes(n => ({ ...n, [k]: e.target.value }))} />
                  </label>
                ))}
                <label>Blood loss (ml)<input className="form-input" type="number" min="0" disabled={!clinical || p.status === "CN"} value={bloodLoss} onChange={e => setBloodLoss(e.target.value)} /></label>
                <label style={{ gridColumn: "span 2" }}>Implants (comma separated)<input className="form-input" disabled={!clinical || p.status === "CN"} value={implants} onChange={e => setImplants(e.target.value)} /></label>
              </div>
            </>
          )}
          {clinical && (
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 10 }}>
              {p.status === "SC" && <button className="btn-danger-outline" disabled={busy}
                onClick={async () => { if (await askConfirm({ title: "Cancel this procedure?", message: "It is taken off the theatre list. To do it later, schedule it again.", confirmLabel: "Cancel procedure", cancelLabel: "Keep it", danger: true })) send({ action: "cancel" }); }}>Cancel procedure</button>}
              {p.status === "SC" && <button className="btn-primary" disabled={busy || !ready} title={ready ? "" : "Tick the checklist first"}
                onClick={() => send({ action: "start" }, "Could not start.")}>Start</button>}
              {p.status === "PR" && <button className="btn-outline" disabled={busy} onClick={() => send(noteBody())}>Save notes</button>}
              {p.status === "PR" && role.isDoctor && <button className="btn-primary" disabled={busy}
                onClick={() => send({ ...noteBody(), action: "finish" }, "Could not finish.")}>Finish (charge on bill)</button>}
              {p.status === "DN" && <button className="btn-outline" disabled={busy} onClick={() => send(noteBody())}>Save notes</button>}
            </div>
          )}
          {closed && p.status === "CN" && <p className="ipd-muted">Cancelled.</p>}
        </div>
      )}
    </div>
  );
}

/** Schedule a procedure for one of `stays` (the stay page passes just its own). */
export function ScheduleProcedureDialog({ stays, options, day, onClose, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const [form, setForm] = useState({
    admission: stays.length === 1 ? stays[0].admission_id : "", service: "", procedure_name: "",
    scheduled_at: `${day || todayLocal()}T09:00`, surgeon: "", anaesthetist: "", anaesthesia_type: "", room: "",
  });
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const stay = stays.find(s => String(s.admission_id) === String(form.admission));
  const rooms = (options?.rooms || []).filter(r => !stay || r.branch_id === stay.branch_id);

  async function save() {
    setBusy(true);
    try {
      const body = { ...form, scheduled_at: new Date(form.scheduled_at).toISOString() };
      Object.keys(body).forEach(k => body[k] === "" && delete body[k]);
      const r = await ipdApi.addProcedure(body);
      toastSuccess(r.message || "Procedure scheduled."); onDone();
    } catch (e) { toastApiError(e, "Could not schedule the procedure."); }
    finally { setBusy(false); }
  }
  const valid = form.admission && (form.service || form.procedure_name.trim()) && form.scheduled_at && form.surgeon;

  return (
    <Dialog title="Schedule a procedure" icon={Scissors} onClose={onClose} busy={busy}
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn-primary ad-btn" onClick={save} disabled={busy || !valid}>Schedule</button></>}>
      {stays.length !== 1 && (
        <Field label="Patient (admitted)" wide required>
          <select value={form.admission} onChange={e => set("admission", e.target.value)}>
            <option value="">Choose…</option>
            {stays.map(s => <option key={s.admission_id} value={s.admission_id}>{s.patient.name} · {s.admission_number} · {s.bed?.label || "no bed"}</option>)}
          </select>
        </Field>
      )}
      <Field label="From the price list" hint="Charged at this price when it is finished" wide>
        <select value={form.service} onChange={e => { const svc = (options?.services || []).find(x => String(x.service_id) === e.target.value); set("service", e.target.value); if (svc && !form.procedure_name) set("procedure_name", svc.name); }}>
          <option value="">Not on the price list</option>
          {(options?.services || []).map(svc => <option key={svc.service_id} value={svc.service_id}>{svc.name} · ₹{svc.unit_price}</option>)}
        </select>
      </Field>
      <Field label="Procedure" wide required><input value={form.procedure_name} onChange={e => set("procedure_name", e.target.value)} placeholder="e.g. Laparoscopic cholecystectomy" /></Field>
      <Field label="When" required><input type="datetime-local" value={form.scheduled_at} onChange={e => set("scheduled_at", e.target.value)} /></Field>
      <Field label="Theatre">
        <select value={form.room} onChange={e => set("room", e.target.value)}>
          <option value="">—</option>
          {rooms.map(r => <option key={r.room_id} value={r.room_id}>{r.name} · {r.floor}</option>)}
        </select>
      </Field>
      <Field label="Surgeon" required>
        <select value={form.surgeon} onChange={e => set("surgeon", e.target.value)}>
          <option value="">Choose…</option>
          {(options?.doctors || []).map(d => <option key={d.staff_id} value={d.staff_id}>Dr. {d.name}</option>)}
        </select>
      </Field>
      <Field label="Anaesthetist">
        <select value={form.anaesthetist} onChange={e => set("anaesthetist", e.target.value)}>
          <option value="">—</option>
          {(options?.doctors || []).map(d => <option key={d.staff_id} value={d.staff_id}>Dr. {d.name}</option>)}
        </select>
      </Field>
      <Field label="Anaesthesia">
        <select value={form.anaesthesia_type} onChange={e => set("anaesthesia_type", e.target.value)}>
          <option value="">—</option>
          {(options?.anaesthesia_types || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </Field>
    </Dialog>
  );
}
