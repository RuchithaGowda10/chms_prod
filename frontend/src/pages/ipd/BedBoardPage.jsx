/** pages/ipd/BedBoardPage.jsx — every bed by ward: free, occupied, cleaning or blocked. A stay waiting for a bed is given one here; a cleaned bed
 *  is made available again; an occupied bed opens its stay. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { BedDouble } from "lucide-react";
import { AppShell } from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import { Dialog, Field } from "../../components/common/Dialog";
import { useToast } from "../../hooks/useToast";
import { ipdApi, fmtDateTime } from "../../api/ipd";
import { ROUTES } from "../../config/routes.config";
import { PatientLine, useIpdRole } from "./common";

const LEGEND = [["free", "Free"], ["occupied", "Occupied"], ["cleaning", "Cleaning"], ["blocked", "Blocked"]];

export default function BedBoardPage() {
  const navigate = useNavigate();
  const { toastSuccess, toastApiError } = useToast();
  const role = useIpdRole();
  const [board, setBoard] = useState(null);
  const [waiting, setWaiting] = useState([]);
  const [giving, setGiving] = useState(null);       // the free bed a stay is being put in
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    ipdApi.beds().then(setBoard).catch(e => toastApiError(e, "Could not load the beds."));
    if (role.isDesk || role.isNurse) ipdApi.admissions({ status: "RQ,AD" }).then(setWaiting).catch(() => setWaiting([]));
  }, [role.isDesk, role.isNurse, toastApiError]);
  useEffect(() => { load(); }, [load]);

  const wards = useMemo(() => {
    const out = new Map();
    (board?.beds || []).forEach(b => {
      const key = `${b.floor} · ${b.room}`;
      if (!out.has(key)) out.set(key, []);
      out.get(key).push(b);
    });
    return [...out.entries()];
  }, [board]);

  async function setStatus(bed, status) {
    setBusy(true);
    try { const r = await ipdApi.updateBed(bed.bed_id, { status }); toastSuccess(r.message || "Bed updated."); load(); }
    catch (e) { toastApiError(e, "Could not update the bed."); }
    finally { setBusy(false); }
  }

  return (
    <AppShell>
      <PageShell title="Bed board" description="Every bed by floor and ward, and who is in it. Give a free bed to a patient waiting for one, or block a bed that cannot be used." action={<button className="btn-outline" onClick={load}>Refresh</button>}>
        <div className="ipd-pills">
          {LEGEND.map(([k, label]) => <span key={k} className={`ipd-pill ipd-bed--${k}`}>{label}: <b>{board?.counts?.[k] ?? 0}</b></span>)}
          {waiting.length > 0 && <span className="ipd-pill">Waiting for a bed: <b>{waiting.filter(a => a.awaiting_bed).length}</b> · Requested: <b>{waiting.filter(a => a.status === "RQ").length}</b></span>}
        </div>
        {board && wards.length === 0 && <div className="card ipd-muted">No beds yet. The hospital admin adds them in IPD Setup.</div>}
        {wards.map(([ward, beds]) => (
          <section key={ward} className="ipd-ward">
            <h3>{ward} <small>{beds.filter(b => b.occupancy === "free").length} free of {beds.length}</small></h3>
            <div className="ipd-beds">
              {beds.map(bed => (
                <div key={bed.bed_id} className={`ipd-bed ipd-bed--${bed.occupancy}`}
                     onClick={() => bed.admission && navigate(ROUTES.IPD.STAY(bed.admission.admission_id))}
                     role={bed.admission ? "button" : undefined} tabIndex={bed.admission ? 0 : undefined}
                     onKeyDown={e => e.key === "Enter" && bed.admission && navigate(ROUTES.IPD.STAY(bed.admission.admission_id))}>
                  <b>Bed {bed.bed_number}</b>
                  {bed.admission ? (
                    <>
                      <PatientLine patient={bed.admission.patient} />
                      <small>{bed.admission.admission_number} · Dr. {bed.admission.attending_doctor}</small>
                      <small>Since {fmtDateTime(bed.admission.since)}</small>
                    </>
                  ) : <small>{bed.room_type} · {bed.occupancy}</small>}
                  {!bed.admission && (
                    <div className="ipd-bed-actions">
                      {bed.occupancy === "free" && (role.isDesk || role.isNurse) && waiting.some(a => a.awaiting_bed) &&
                        <button className="btn-primary ipd-btn-sm" disabled={busy} onClick={() => setGiving(bed)}>Give bed</button>}
                      {bed.occupancy === "cleaning" && (role.isNurse || role.isDesk) &&
                        <button className="btn-outline ipd-btn-sm" disabled={busy} onClick={() => setStatus(bed, "AV")}>Mark cleaned</button>}
                      {bed.occupancy === "free" && (role.isNurse || role.isDesk) &&
                        <button className="btn-outline ipd-btn-sm" disabled={busy} onClick={() => setStatus(bed, "BL")}>Block</button>}
                      {bed.occupancy === "blocked" && (role.isNurse || role.isDesk) &&
                        <button className="btn-outline ipd-btn-sm" disabled={busy} onClick={() => setStatus(bed, "AV")}>Unblock</button>}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        ))}
        {giving && <GiveBedDialog bed={giving} stays={waiting.filter(a => a.awaiting_bed)} onClose={() => setGiving(null)} onDone={() => { setGiving(null); load(); }} />}
      </PageShell>
    </AppShell>
  );
}

function GiveBedDialog({ bed, stays, onClose, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const [stay, setStay] = useState(stays[0]?.admission_id || "");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { const r = await ipdApi.moveBed(stay, { bed: bed.bed_id }); toastSuccess(r.message || "Bed given."); onDone(); }
    catch (e) { toastApiError(e, "Could not give the bed."); }
    finally { setBusy(false); }
  }
  return (
    <Dialog title={`Give ${bed.room} / Bed ${bed.bed_number}`} subtitle="Choose the admitted patient who is waiting for a bed." icon={BedDouble} onClose={onClose} busy={busy} size="sm"
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
               <button className="btn-primary ad-btn" onClick={save} disabled={busy || !stay}>Give bed</button></>}>
      <Field label="Patient" wide>
        <select value={stay} onChange={e => setStay(e.target.value)}>
          {stays.map(a => <option key={a.admission_id} value={a.admission_id}>{a.patient.name} · {a.admission_number} · {a.department}</option>)}
        </select>
      </Field>
    </Dialog>
  );
}
