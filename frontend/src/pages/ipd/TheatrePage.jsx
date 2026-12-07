/** pages/ipd/TheatrePage.jsx — the theatre list: the day's procedures and surgeries, by theatre (room). Doctors schedule them for a stay; on the day
 *  the team ticks the pre-op checklist, starts and finishes the procedure (finishing charges it on the stay's bill) and writes the operation notes.
 *  ProcedureCard and ScheduleProcedureDialog are shared with the stay page's Procedures tab. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { askConfirm } from "../../components/common/ConfirmHost";
import { Link } from "react-router-dom";
import { ChevronLeft, ChevronRight, Scissors } from "lucide-react";
import { AppShell } from "../../components/layout/AppShell";
import { PageShell, EmptyState } from "../../components/common/PageShell";
import { Dialog, Field } from "../../components/common/Dialog";
import { useToast } from "../../hooks/useToast";
import { ipdApi, fmtDateTime, fmtTime, PROCEDURE_STATUS } from "../../api/ipd";
import { ROUTES } from "../../config/routes.config";
import { formatDate, todayLocal } from "../../utils/dates";
import { PatientLine, labelOf, useIpdOptions, useIpdRole } from "./common";

const NOTES = [
  ["findings", "Findings"], ["procedure_notes", "What was done"], ["complications", "Complications"], ["post_op_instructions", "Care after the operation"],
];
const STATUS_ORDER = ["SC", "PR", "DN", "CN"];

/** "2026-12-07" moved by n days, in local time. */
function shiftDay(day, n) {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function TheatrePage() {
  const role = useIpdRole();
  const options = useIpdOptions();
  const { toastApiError } = useToast();
  const [day, setDay] = useState(todayLocal());
  const [room, setRoom] = useState("");
  const [show, setShow] = useState("");          // a status code, or "" for all
  const [rows, setRows] = useState(null);
  const [stays, setStays] = useState(null);
  const [opening, setOpening] = useState(false);

  const load = useCallback(() => ipdApi.procedures({ date: day, room: room || undefined }).then(setRows)
    .catch(e => { setRows([]); toastApiError(e, "Could not load the theatre list."); }), [day, room, toastApiError]);
  useEffect(() => { setRows(null); load(); }, [load]);

  const openSchedule = () => {
    setOpening(true);
    ipdApi.admissions({ status: "AD,DI" }).then(setStays).catch(e => toastApiError(e, "Could not load the admitted patients.")).finally(() => setOpening(false));
  };

  const counts = useMemo(() => Object.fromEntries(STATUS_ORDER.map(s => [s, (rows || []).filter(p => p.status === s).length])), [rows]);
  const groups = useMemo(() => {
    const out = {};
    (rows || []).filter(p => !show || p.status === show).forEach(p => { (out[p.room || "Theatre not chosen"] ||= []).push(p); });
    Object.values(out).forEach(list => list.sort((a, b) => String(a.scheduled_at).localeCompare(String(b.scheduled_at))));
    return Object.entries(out).sort(([a], [b]) => a.localeCompare(b));
  }, [rows, show]);

  const today = todayLocal();
  const isToday = day === today;

  return (
    <AppShell>
      <PageShell title="Operation theatre"
        description="Procedures and surgeries booked for a day, by theatre. Tick the checklist before starting; finishing a procedure adds its charge to the patient's bill."
        action={role.isDoctor && <button className="btn-primary" onClick={openSchedule} disabled={opening} aria-busy={opening || undefined}><Scissors size={15} aria-hidden="true" /> Schedule a procedure</button>}>

        <div className="ipd-toolbar">
          <div className="ipd-daypick" role="group" aria-label="Day">
            <button className="btn-outline btn-sm" onClick={() => setDay(d => shiftDay(d, -1))} aria-label="Previous day"><ChevronLeft size={16} aria-hidden="true" /></button>
            <label className="sr-only" htmlFor="ot-day">Day</label>
            <input id="ot-day" className="form-input" type="date" value={day} onChange={e => e.target.value && setDay(e.target.value)} />
            <button className="btn-outline btn-sm" onClick={() => setDay(d => shiftDay(d, 1))} aria-label="Next day"><ChevronRight size={16} aria-hidden="true" /></button>
            {!isToday && <button className="btn-ghost btn-sm" onClick={() => setDay(today)}>Back to today</button>}
          </div>
          <label className="sr-only" htmlFor="ot-room">Theatre</label>
          <select id="ot-room" className="form-input" value={room} onChange={e => setRoom(e.target.value)}>
            <option value="">All theatres</option>
            {(options?.rooms || []).map(r => <option key={r.room_id} value={r.room_id}>{r.name} · {r.floor}</option>)}
          </select>
        </div>

        <h2 className="ipd-day-title">{isToday ? "Today" : formatDate(day)}{rows ? <small> · {rows.length === 1 ? "1 procedure" : `${rows.length} procedures`}</small> : null}</h2>

        {rows?.length > 0 && (
          <div className="ipd-chips" role="group" aria-label="Show procedures by status">
            <button className={`ipd-chip ${!show ? "is-on" : ""}`} aria-pressed={!show} onClick={() => setShow("")}>All · {rows.length}</button>
            {STATUS_ORDER.filter(s => counts[s] > 0).map(s => (
              <button key={s} className={`ipd-chip ${show === s ? "is-on" : ""}`} aria-pressed={show === s} onClick={() => setShow(show === s ? "" : s)}>
                {PROCEDURE_STATUS[s].label} · {counts[s]}
              </button>
            ))}
          </div>
        )}

        {!rows && <div className="card ipd-muted" aria-busy="true">Loading the theatre list…</div>}
        {rows?.length === 0 && (
          <EmptyState icon={Scissors} title={`Nothing booked ${isToday ? "today" : `on ${formatDate(day)}`}`}
            action={role.isDoctor ? <button className="btn-primary" onClick={openSchedule} disabled={opening}>Schedule a procedure</button> : null}>
            {room ? "Nothing in this theatre. Try All theatres, or another day." : "Use the arrows to look at another day."}
          </EmptyState>
        )}

        {groups.map(([name, list]) => (
          <section key={name} className="ipd-ward" aria-label={name}>
            <h3 className="ipd-section-title">{name}</h3>
            <div className="ipd-list">{list.map(p => <ProcedureCard key={p.procedure_id} procedure={p} onChanged={load} showStay />)}</div>
          </section>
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
  const [busy, setBusy] = useState(null);         // which action is running
  const status = PROCEDURE_STATUS[p.status] || { label: p.status_label, badge: "badge--neutral" };
  const clinical = role.isDoctor || role.isNurse;
  const checklist = Object.entries(p.pre_op_checklist || {});
  const ticked = checklist.filter(([, v]) => v).length;
  const ready = ticked === checklist.length;
  const notesLocked = !clinical || p.status === "CN";
  const bodyId = `proc-${p.procedure_id}`;

  async function send(body, what, fallback = "Could not save.") {
    setBusy(what);
    try { const r = await ipdApi.updateProcedure(p.procedure_id, body); toastSuccess(r.message || "Saved."); await onChanged?.(); return true; }
    catch (e) { toastApiError(e, fallback); return false; }
    finally { setBusy(null); }
  }
  const noteBody = () => ({
    ...notes, blood_loss_ml: bloodLoss === "" ? null : Number(bloodLoss),
    implants: implants.split(",").map(x => x.trim()).filter(Boolean).map(name => ({ name })),
  });
  async function finish() {
    const ok = await askConfirm({
      title: `Finish ${p.procedure_name}?`,
      message: `The notes are saved and the procedure is marked done.${p.billed ? "" : " Its charge is added to the patient's bill."}`,
      confirmLabel: "Finish procedure", cancelLabel: "Not yet",
    });
    if (ok) send({ ...noteBody(), action: "finish" }, "finish", "Could not finish.");
  }
  async function cancel() {
    const ok = await askConfirm({ title: `Cancel ${p.procedure_name}?`, message: "It is taken off the theatre list. To do it later, schedule it again.", confirmLabel: "Cancel procedure", cancelLabel: "Keep it", danger: true });
    if (ok) send({ action: "cancel" }, "cancel");
  }

  return (
    <article className={`ipd-item ipd-proc ipd-proc--${p.status}`} aria-label={`${p.procedure_name}, ${status.label}`}>
      <div className="ipd-proc-head">
        <div className="ipd-proc-time">{fmtTime(p.scheduled_at)}</div>
        <div className="ipd-proc-main">
          <div className="ipd-proc-title">
            <b>{p.procedure_name}</b>{p.procedure_code && <span className="ipd-muted"> ({p.procedure_code})</span>}
            <span className={`badge ${status.badge}`}>{status.label}</span>
            <span className="badge badge--neutral">{p.visit_type === "IP" ? "Inpatient" : "Day case"}</span>
            {p.billed && <span className="badge badge--success">On the bill</span>}
          </div>
          <div className="ipd-meta">
            {showStay && <PatientLine patient={p.patient} />}
            {!showStay && <span>{fmtDateTime(p.scheduled_at)}</span>}
            <span>Surgeon: Dr. {p.surgeon || "—"}</span>
            {p.anaesthetist && <span>Anaesthetist: Dr. {p.anaesthetist}</span>}
            {p.anaesthesia_type && <span>{labelOf(options?.anaesthesia_types, p.anaesthesia_type)} anaesthesia</span>}
            {p.room && !showStay && <span>{p.room}</span>}
            {p.started_at && <span>Started {fmtTime(p.started_at)}</span>}
            {p.ended_at && <span>Ended {fmtTime(p.ended_at)}</span>}
            {p.status === "SC" && checklist.length > 0 && <span className={ready ? "ipd-ok" : "ipd-warn"}>Checklist {ticked} of {checklist.length}</span>}
          </div>
        </div>
        <div className="ipd-proc-side">
          {showStay && p.admission_id && <Link className="btn-ghost btn-sm" to={ROUTES.IPD.STAY(p.admission_id)}>Open stay</Link>}
          <button className="btn-outline btn-sm" aria-expanded={openCard} aria-controls={bodyId} onClick={() => setOpenCard(o => !o)}>
            {openCard ? "Hide details" : p.status === "SC" ? "Checklist & start" : "Notes"}
          </button>
        </div>
      </div>

      {openCard && (
        <div id={bodyId} className="ipd-proc-body">
          {checklist.length > 0 && (
            <fieldset className="ipd-fieldset">
              <legend className="ipd-section-title">Before the operation · {ticked} of {checklist.length} done</legend>
              <div className="ipd-checklist">
                {checklist.map(([item, done]) => (
                  <label key={item} className="ipd-check">
                    <input type="checkbox" checked={!!done} disabled={!!busy || p.status !== "SC" || !clinical}
                      onChange={e => send({ pre_op_checklist: { [item]: e.target.checked } }, "check")} /> {item}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {p.status !== "SC" && (
            <fieldset className="ipd-fieldset">
              <legend className="ipd-section-title">Operation notes</legend>
              <div className="ipd-form">
                {NOTES.map(([k, label]) => (
                  <label key={k} className="ipd-wide">{label}
                    <textarea className="form-input" rows={2} disabled={notesLocked} value={notes[k]} onChange={e => setNotes(n => ({ ...n, [k]: e.target.value }))} />
                  </label>
                ))}
                <label>Blood loss (ml)<input className="form-input" type="number" min="0" inputMode="numeric" disabled={notesLocked} value={bloodLoss} onChange={e => setBloodLoss(e.target.value)} /></label>
                <label className="ipd-span2">Implants used<input className="form-input" disabled={notesLocked} value={implants} onChange={e => setImplants(e.target.value)} />
                  <small className="ipd-muted">Separate several with commas</small></label>
              </div>
            </fieldset>
          )}
          {p.status === "CN" && <p className="ipd-muted">This procedure was cancelled.</p>}
          {clinical && p.status !== "CN" && (
            <div className="ipd-proc-actions">
              {p.status === "SC" && !ready && <span className="ipd-warn">Tick every checklist item to start.</span>}
              {p.status === "SC" && <button className="btn-danger-outline" disabled={!!busy} aria-busy={busy === "cancel" || undefined} onClick={cancel}>Cancel procedure</button>}
              {p.status === "SC" && <button className="btn-primary" disabled={!!busy || !ready} aria-busy={busy === "start" || undefined}
                onClick={() => send({ action: "start" }, "start", "Could not start.")}>Start procedure</button>}
              {(p.status === "PR" || p.status === "DN") && <button className={p.status === "DN" ? "btn-primary" : "btn-outline"} disabled={!!busy} aria-busy={busy === "notes" || undefined}
                onClick={() => send(noteBody(), "notes")}>Save notes</button>}
              {p.status === "PR" && role.isDoctor && <button className="btn-primary" disabled={!!busy} aria-busy={busy === "finish" || undefined} onClick={finish}>Finish procedure</button>}
            </div>
          )}
        </div>
      )}
    </article>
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
  const [tried, setTried] = useState(false);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const stay = stays.find(s => String(s.admission_id) === String(form.admission));
  const rooms = (options?.rooms || []).filter(r => !stay || r.branch_id === stay.branch_id);

  const errors = {
    admission: !form.admission && "Choose the patient.",
    procedure_name: !(form.service || form.procedure_name.trim()) && "Name the procedure, or pick it from the price list.",
    scheduled_at: !form.scheduled_at && "Choose a date and time.",
    surgeon: !form.surgeon && "Choose the surgeon.",
  };
  const valid = !Object.values(errors).some(Boolean);
  const err = (k) => (tried ? errors[k] || undefined : undefined);

  async function save() {
    setTried(true);
    if (!valid) return;
    setBusy(true);
    try {
      const body = { ...form, scheduled_at: new Date(form.scheduled_at).toISOString() };
      Object.keys(body).forEach(k => body[k] === "" && delete body[k]);
      const r = await ipdApi.addProcedure(body);
      toastSuccess(r.message || `${form.procedure_name || "Procedure"} scheduled.`); onDone();
    } catch (e) { toastApiError(e, "Could not schedule the procedure."); }
    finally { setBusy(false); }
  }

  return (
    <Dialog title="Schedule a procedure" subtitle={stays.length === 1 ? `For ${stays[0].patient?.name}` : "For an admitted patient"} icon={Scissors} onClose={onClose} busy={busy}
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
               <button className="btn-primary ad-btn" onClick={save} disabled={busy} aria-busy={busy || undefined}>Schedule procedure</button></>}>
      {stays.length !== 1 && (
        <Field label="Patient" wide required error={err("admission")} hint={stays.length === 0 ? "No one is admitted right now." : undefined}>
          {id => (
            <select id={id} value={form.admission} onChange={e => set("admission", e.target.value)}>
              <option value="">Choose an admitted patient…</option>
              {stays.map(s => <option key={s.admission_id} value={s.admission_id}>{s.patient.name} · {s.admission_number} · {s.bed?.label || "no bed yet"}</option>)}
            </select>
          )}
        </Field>
      )}
      <Field label="From the price list" hint="Picking one fills in the name; it is charged at this price when finished." wide>
        {id => (
          <select id={id} value={form.service} onChange={e => { const svc = (options?.services || []).find(x => String(x.service_id) === e.target.value); set("service", e.target.value); if (svc && !form.procedure_name) set("procedure_name", svc.name); }}>
            <option value="">Not on the price list</option>
            {(options?.services || []).map(svc => <option key={svc.service_id} value={svc.service_id}>{svc.name} · ₹{svc.unit_price}</option>)}
          </select>
        )}
      </Field>
      <Field label="Procedure name" wide required error={err("procedure_name")}>
        {id => <input id={id} value={form.procedure_name} onChange={e => set("procedure_name", e.target.value)} placeholder="e.g. Laparoscopic cholecystectomy" />}
      </Field>
      <Field label="Date and time" required error={err("scheduled_at")}>
        {id => <input id={id} type="datetime-local" value={form.scheduled_at} onChange={e => set("scheduled_at", e.target.value)} />}
      </Field>
      <Field label="Theatre">
        {id => (
          <select id={id} value={form.room} onChange={e => set("room", e.target.value)}>
            <option value="">Not decided yet</option>
            {rooms.map(r => <option key={r.room_id} value={r.room_id}>{r.name} · {r.floor}</option>)}
          </select>
        )}
      </Field>
      <Field label="Surgeon" required error={err("surgeon")}>
        {id => (
          <select id={id} value={form.surgeon} onChange={e => set("surgeon", e.target.value)}>
            <option value="">Choose…</option>
            {(options?.doctors || []).map(d => <option key={d.staff_id} value={d.staff_id}>Dr. {d.name}</option>)}
          </select>
        )}
      </Field>
      <Field label="Anaesthetist">
        {id => (
          <select id={id} value={form.anaesthetist} onChange={e => set("anaesthetist", e.target.value)}>
            <option value="">None</option>
            {(options?.doctors || []).map(d => <option key={d.staff_id} value={d.staff_id}>Dr. {d.name}</option>)}
          </select>
        )}
      </Field>
      <Field label="Anaesthesia">
        {id => (
          <select id={id} value={form.anaesthesia_type} onChange={e => set("anaesthesia_type", e.target.value)}>
            <option value="">Not decided yet</option>
            {(options?.anaesthesia_types || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        )}
      </Field>
    </Dialog>
  );
}
