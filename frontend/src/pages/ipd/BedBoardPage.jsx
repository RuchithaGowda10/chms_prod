/** pages/ipd/BedBoardPage.jsx — every bed by ward: free, occupied, being cleaned or blocked. A stay waiting for a bed is given one here; a cleaned
 *  bed is made available again; an occupied bed opens its stay. The four counts at the top also filter the board. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { BedDouble, RefreshCw } from "lucide-react";
import { AppShell } from "../../components/layout/AppShell";
import { PageShell, EmptyState } from "../../components/common/PageShell";
import { Dialog, Field } from "../../components/common/Dialog";
import { askConfirm } from "../../components/common/ConfirmHost";
import { useToast } from "../../hooks/useToast";
import { ipdApi, fmtDateTime } from "../../api/ipd";
import { ROUTES } from "../../config/routes.config";
import { PatientLine, humanize, useIpdRole } from "./common";

/** Each state a bed can be in, in words a ward clerk uses. */
const STATES = [
  { key: "free",     label: "Free",           hint: "Ready for a patient" },
  { key: "occupied", label: "Occupied",       hint: "A patient is in it" },
  { key: "reserved", label: "Held",           hint: "Kept for a patient about to be admitted" },
  { key: "cleaning", label: "Being cleaned",  hint: "Patient left; mark it cleaned when ready" },
  { key: "blocked",  label: "Blocked",        hint: "Cannot be used for now" },
];
const STATE_LABEL = Object.fromEntries(STATES.map(s => [s.key, s.label]));

export default function BedBoardPage() {
  const { toastSuccess, toastApiError } = useToast();
  const role = useIpdRole();
  const canManage = role.isDesk || role.isNurse;
  const [board, setBoard] = useState(null);
  const [waiting, setWaiting] = useState([]);
  const [giving, setGiving] = useState(null);       // the free bed a stay is being put in
  const [busyBed, setBusyBed] = useState(null);     // the bed whose action is running
  const [show, setShow] = useState("all");          // a state key, or "all"
  const [ward, setWard] = useState("all");
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    ipdApi.beds().then(setBoard).catch(e => toastApiError(e, "Could not load the beds.")).finally(() => setLoading(false));
    if (canManage) ipdApi.admissions({ status: "RQ,AD" }).then(setWaiting).catch(() => setWaiting([]));
  }, [canManage, toastApiError]);
  useEffect(() => { load(); }, [load]);

  const needBed = useMemo(() => waiting.filter(a => a.awaiting_bed), [waiting]);

  const wards = useMemo(() => {
    const out = new Map();
    (board?.beds || []).forEach(b => {
      const key = `${b.floor} · ${b.room}`;
      if (!out.has(key)) out.set(key, []);
      out.get(key).push(b);
    });
    // FGW-2 before FGW-10
    out.forEach(list => list.sort((x, y) => String(x.bed_number).localeCompare(String(y.bed_number), undefined, { numeric: true })));
    return [...out.entries()];
  }, [board]);

  const shown = useMemo(() => wards
    .filter(([name]) => ward === "all" || name === ward)
    .map(([name, beds]) => [name, beds, beds.filter(b => show === "all" || b.occupancy === show)])
    .filter(([, , visible]) => visible.length > 0), [wards, ward, show]);

  async function setStatus(bed, status, done) {
    setBusyBed(bed.bed_id);
    try { const r = await ipdApi.updateBed(bed.bed_id, { status }); toastSuccess(r.message || done); load(); }
    catch (e) { toastApiError(e, "Could not update the bed."); }
    finally { setBusyBed(null); }
  }

  async function block(bed) {
    const ok = await askConfirm({
      title: `Block ${bed.room}, bed ${bed.bed_number}?`,
      message: "No one can be given this bed until it is unblocked. Use this for a broken bed or one kept aside.",
      confirmLabel: "Block bed", cancelLabel: "Keep it free", danger: true,
    });
    if (ok) setStatus(bed, "BL", `Bed ${bed.bed_number} is blocked.`);
  }

  const counts = board?.counts || {};
  const total = (board?.beds || []).length;

  return (
    <AppShell>
      <PageShell title="Bed board"
        description="Every bed by floor and ward, and who is in it. Give a free bed to a patient who is waiting, mark a bed cleaned, or block one that cannot be used."
        action={<button className="btn-outline" onClick={load} aria-busy={loading || undefined} disabled={loading}><RefreshCw size={15} aria-hidden="true" /> Refresh</button>}>

        {canManage && needBed.length > 0 && (
          <div className="ipd-callout" role="status">
            <b>{needBed.length === 1 ? "1 patient is" : `${needBed.length} patients are`} waiting for a bed:</b>{" "}
            {needBed.slice(0, 4).map(a => a.patient?.name).filter(Boolean).join(", ")}{needBed.length > 4 ? ` and ${needBed.length - 4} more` : ""}.
            {" "}Choose <b>Give bed</b> on a free bed below.
            {counts.free > 0 && show !== "free" && <button className="btn-ghost btn-sm" onClick={() => setShow("free")}>Show free beds</button>}
          </div>
        )}

        {total > 0 && (
          <div className="ipd-filters">
            <div className="ipd-stats" role="group" aria-label="Show beds by state">
              <button className={`ipd-stat ${show === "all" ? "is-on" : ""}`} aria-pressed={show === "all"} onClick={() => setShow("all")}>
                <span className="ipd-stat-num">{total}</span><span>All beds</span>
              </button>
              {STATES.map(s => (
                <button key={s.key} className={`ipd-stat ipd-stat--${s.key} ${show === s.key ? "is-on" : ""}`} aria-pressed={show === s.key}
                        title={s.hint} onClick={() => setShow(show === s.key ? "all" : s.key)}>
                  <span className="ipd-stat-num">{counts[s.key] ?? 0}</span><span>{s.label}</span>
                </button>
              ))}
            </div>
            {wards.length > 1 && (
              <label className="ipd-ward-pick">
                <span>Ward</span>
                <select className="form-input" value={ward} onChange={e => setWard(e.target.value)}>
                  <option value="all">All wards</option>
                  {wards.map(([name]) => <option key={name} value={name}>{name}</option>)}
                </select>
              </label>
            )}
          </div>
        )}

        {!board && loading && <div className="card ipd-muted" aria-busy="true">Loading beds…</div>}

        {board && total === 0 && (
          <EmptyState icon={BedDouble} title="No beds yet"
            action={role.isAdmin ? <Link className="btn-primary" to={ROUTES.ADMIN.ROOMS}>Add floors, rooms & beds</Link> : null}>
            {role.isAdmin ? "Add the hospital's floors, rooms and beds first." : "The hospital admin adds beds under Floors, rooms & beds."}
          </EmptyState>
        )}

        {board && total > 0 && shown.length === 0 && (
          <div className="card ipd-muted">
            No {show === "all" ? "" : STATE_LABEL[show].toLowerCase() + " "}beds{ward !== "all" ? ` in ${ward}` : ""}.{" "}
            <button className="btn-ghost btn-sm" onClick={() => { setShow("all"); setWard("all"); }}>Show every bed</button>
          </div>
        )}

        {shown.map(([name, beds, visible]) => (
          <section key={name} className="ipd-ward" aria-label={name}>
            <h2 className="ipd-ward-title">{name} <small>{beds.filter(b => b.occupancy === "free").length} free of {beds.length}</small></h2>
            <ul className="ipd-beds">
              {visible.map(bed => (
                <li key={bed.bed_id}>
                  <BedCard bed={bed} canManage={canManage} canGive={needBed.length > 0} busy={busyBed === bed.bed_id} anyBusy={busyBed != null}
                    onGive={() => setGiving(bed)} onBlock={() => block(bed)}
                    onCleaned={() => setStatus(bed, "AV", `Bed ${bed.bed_number} is free again.`)}
                    onUnblock={() => setStatus(bed, "AV", `Bed ${bed.bed_number} is free again.`)} />
                </li>
              ))}
            </ul>
          </section>
        ))}

        {giving && <GiveBedDialog bed={giving} stays={needBed} onClose={() => setGiving(null)} onDone={() => { setGiving(null); load(); }} />}
      </PageShell>
    </AppShell>
  );
}

function BedCard({ bed, canManage, canGive, busy, anyBusy, onGive, onBlock, onCleaned, onUnblock }) {
  const where = `${bed.room}, bed ${bed.bed_number}`;
  const state = STATE_LABEL[bed.occupancy] || humanize(bed.occupancy);
  const head = (
    <div className="ipd-bed-head">
      <b>Bed {bed.bed_number}</b>
      <span className={`ipd-bed-state ipd-bed-state--${bed.occupancy}`}>{state}</span>
    </div>
  );

  if (bed.admission) {
    const a = bed.admission;
    return (
      <Link to={ROUTES.IPD.STAY(a.admission_id)} className={`ipd-bed ipd-bed--${bed.occupancy}`}
            aria-label={`${where}: ${a.patient?.name || "patient"}. Open the stay`}>
        {head}
        <PatientLine patient={a.patient} />
        <small>{a.admission_number}{a.attending_doctor ? ` · Dr. ${a.attending_doctor}` : ""}</small>
        {bed.occupancy === "reserved" ? <small>Held for a requested admission</small> : <small>In since {fmtDateTime(a.since)}</small>}
        <span className="ipd-bed-open">Open stay →</span>
      </Link>
    );
  }

  return (
    <div className={`ipd-bed ipd-bed--${bed.occupancy}`}>
      {head}
      <small>{bed.room_type || "Bed"}{bed.is_icu ? " · ICU" : ""}{bed.is_isolation ? " · isolation" : ""}</small>
      {canManage && (
        <div className="ipd-bed-actions">
          {bed.occupancy === "free" && canGive &&
            <button className="btn-primary btn-sm" disabled={anyBusy} onClick={onGive} aria-label={`Give ${where} to a waiting patient`}>Give bed</button>}
          {bed.occupancy === "cleaning" &&
            <button className="btn-primary btn-sm" disabled={anyBusy} aria-busy={busy || undefined} onClick={onCleaned} aria-label={`Mark ${where} cleaned`}>Mark cleaned</button>}
          {bed.occupancy === "free" &&
            <button className="btn-ghost btn-sm" disabled={anyBusy} aria-busy={busy || undefined} onClick={onBlock} aria-label={`Block ${where}`}>Block</button>}
          {bed.occupancy === "blocked" &&
            <button className="btn-outline btn-sm" disabled={anyBusy} aria-busy={busy || undefined} onClick={onUnblock} aria-label={`Unblock ${where}`}>Unblock</button>}
        </div>
      )}
    </div>
  );
}

function GiveBedDialog({ bed, stays, onClose, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const [stay, setStay] = useState(stays[0]?.admission_id || "");
  const [busy, setBusy] = useState(false);
  const chosen = stays.find(a => String(a.admission_id) === String(stay));
  async function save() {
    setBusy(true);
    try { const r = await ipdApi.moveBed(stay, { bed: bed.bed_id }); toastSuccess(r.message || `${chosen?.patient?.name || "The patient"} is now in bed ${bed.bed_number}.`); onDone(); }
    catch (e) { toastApiError(e, "Could not give the bed."); }
    finally { setBusy(false); }
  }
  return (
    <Dialog title={`Give ${bed.room}, bed ${bed.bed_number}`} subtitle="Choose the admitted patient who will move into this bed." icon={BedDouble} onClose={onClose} busy={busy} size="sm"
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
               <button className="btn-primary ad-btn" onClick={save} disabled={busy || !stay} aria-busy={busy || undefined}>Give bed{chosen ? ` to ${chosen.patient?.name}` : ""}</button></>}>
      <Field label="Patient waiting for a bed" wide>
        <select value={stay} onChange={e => setStay(e.target.value)}>
          {stays.map(a => <option key={a.admission_id} value={a.admission_id}>{a.patient?.name} · {a.admission_number}{a.department ? ` · ${a.department}` : ""}</option>)}
        </select>
      </Field>
    </Dialog>
  );
}
