/** pages/ipd/StayPage.jsx — one stay: who, where and why, the actions its status allows (bed, department, discharge), and the ward's work in tabs:
 *  notes, readings, medicines (orders, chart, issues), procedures, the running bill and the discharge. The chosen tab is kept in the address (?tab=). */
import { useCallback, useEffect, useState } from "react";
import { formatDate } from "../../utils/dates";
import { useParams, useSearchParams } from "react-router-dom";
import { ArrowRightLeft, BedDouble, LogOut } from "lucide-react";
import { AppShell } from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import { Dialog, Field } from "../../components/common/Dialog";
import { askConfirm } from "../../components/common/ConfirmHost";
import { useToast } from "../../hooks/useToast";
import { ipdApi, fmtDateTime } from "../../api/ipd";
import { ROUTES } from "../../config/routes.config";
import { StayBadge, Tabs, labelOf, useIpdOptions, useIpdRole } from "./common";
import { DetailsTab, HoldBedDialog } from "./StayDetails";
import { BillTab, DischargeTab, InsuranceTab, LabTab, MedicinesTab, NotesTab, ProceduresTab, VitalsTab } from "./StayTabs";

const OPEN = ["AD", "DI"];
const TABS = [
  { value: "notes", label: "Notes" }, { value: "details", label: "Other details" }, { value: "vitals", label: "Readings" }, { value: "medicines", label: "Medicines" },
  { value: "procedures", label: "Procedures" }, { value: "lab", label: "Lab tests" }, { value: "bill", label: "Bill" }, { value: "insurance", label: "Insurance" },
  { value: "discharge", label: "Discharge" },
];
const BACK = { to: ROUTES.IPD.ADMISSIONS, label: "All inpatients" };

export default function StayPage() {
  const { id } = useParams();
  const role = useIpdRole();
  const options = useIpdOptions();
  const { toastSuccess, toastApiError } = useToast();
  const [params, setParams] = useSearchParams();
  const [stay, setStay] = useState(null);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);

  const asked = params.get("tab");
  const tab = TABS.some(t => t.value === asked) ? asked : (role.nurseOnly ? "medicines" : "notes");
  const setTab = (value) => setParams(p => { const n = new URLSearchParams(p); n.set("tab", value); return n; }, { replace: true });

  const load = useCallback(() => ipdApi.admission(id).then(s => { setStay(s); setFailed(false); })
    .catch(e => { setFailed(true); toastApiError(e, "Could not load the stay."); }), [id, toastApiError]);
  useEffect(() => { load(); }, [load]);

  async function startDischarge() {
    const ok = await askConfirm({
      title: `Start ${stay.patient.name}'s discharge?`,
      message: "The discharge summary is opened as a draft for you to write and sign. The patient stays in the bed until the discharge is completed.",
      confirmLabel: "Start discharge", cancelLabel: "Not yet",
    });
    if (!ok) return;
    setBusy(true);
    try { const r = await ipdApi.startDischarge(id); toastSuccess(r.message || "Discharge started."); await load(); setTab("discharge"); }
    catch (e) { toastApiError(e, "Could not start the discharge."); }
    finally { setBusy(false); }
  }

  if (!stay) {
    return (
      <AppShell>
        <PageShell title="Inpatient stay" back={BACK}>
          {failed
            ? <div className="card ipd-muted">This stay could not be loaded. <button className="btn-ghost btn-sm" onClick={load}>Try again</button></div>
            : <div className="card ipd-muted" aria-busy="true">Loading the stay…</div>}
        </PageShell>
      </AppShell>
    );
  }

  const open = OPEN.includes(stay.status);
  const p = stay.patient || {};
  const actions = (
    <>
      {stay.status === "RQ" && role.isDesk && <button className="btn-outline" onClick={() => setDialog("hold")}><BedDouble size={15} aria-hidden="true" /> {stay.bed ? "Change reserved bed" : "Reserve bed"}</button>}
      {open && (role.isDesk || role.isNurse) && <button className="btn-outline" onClick={() => setDialog("bed")}><BedDouble size={15} aria-hidden="true" /> {stay.bed ? "Move to another bed" : "Give a bed"}</button>}
      {open && (role.isDoctor || role.isDesk) && <button className="btn-outline" onClick={() => setDialog("department")}><ArrowRightLeft size={15} aria-hidden="true" /> Move department</button>}
      {stay.status === "AD" && role.isDoctor && <button className="btn-primary" disabled={busy} aria-busy={busy || undefined} onClick={startDischarge}><LogOut size={15} aria-hidden="true" /> Start discharge</button>}
      {stay.status === "DI" && tab !== "discharge" && <button className="btn-primary" onClick={() => setTab("discharge")}><LogOut size={15} aria-hidden="true" /> Go to discharge</button>}
    </>
  );

  return (
    <AppShell>
      <PageShell title={p.name || "Inpatient stay"} description={`Inpatient stay ${stay.admission_number || ""}`.trim()} back={BACK} action={actions}>
        <section className="card ipd-banner" aria-label="About this stay">
          <div>
            <div className="ipd-banner-tags">
              <StayBadge status={stay.status} awaitingBed={stay.awaiting_bed} />
              {stay.is_readmission && <span className="badge badge--warning">Re-admission</span>}
              {stay.is_mlc && <span className="badge badge--error">Medico-legal case{stay.mlc_number ? ` · ${stay.mlc_number}` : ""}</span>}
              {stay.details?.custody?.in_custody && <span className="badge badge--error">Police custody</span>}
              {stay.details?.isolation && <span className="badge badge--warning">Isolation</span>}
              {stay.details?.guardian_missing && <span className="badge badge--warning">Guardian not present</span>}
            </div>
            <dl className="ipd-facts">
              <Fact label="Patient">{p.not_registered ? <span className="ipd-warn">Not registered yet{p.age_years != null ? ` · about ${p.age_years} years` : ""}</span> : p.uhid}{p.gender ? ` · ${p.gender}` : ""}</Fact>
              <Fact label="Bed">{stay.bed?.label || <span className="ipd-warn">No bed yet</span>}</Fact>
              <Fact label="Department">{stay.department}</Fact>
              <Fact label="Doctor">Dr. {stay.attending_doctor}</Fact>
              <Fact label="Admitted">{fmtDateTime(stay.admitted_at)}</Fact>
              <Fact label="Type">{labelOf(options?.lists?.admission_type, stay.admission_type)} · from {labelOf(options?.lists?.admission_source, stay.admission_source)}</Fact>
              {stay.expected_discharge_date && open && <Fact label="Expected to leave">{formatDate(stay.expected_discharge_date)}</Fact>}
              {stay.discharged_at && <Fact label="Discharged">{fmtDateTime(stay.discharged_at)} · {labelOf(options?.discharge_types, stay.discharge_type)}</Fact>}
              {stay.attendant_name && <Fact label="Attendant">{stay.attendant_name}{stay.attendant_phone ? ` · ${stay.attendant_phone}` : ""}</Fact>}
            </dl>
            {stay.reason && <p className="ipd-reason"><b>Reason for admission:</b> {stay.reason}</p>}
          </div>
        </section>

        {p.not_registered && (
          <div className="ipd-next" role="status">
            <b>Emergency request: {p.name} is not registered yet.</b> The front desk registers them when it admits them{role.isDesk ? ", from Admissions" : ""}.
          </div>
        )}
        {stay.to_complete?.length > 0 && (
          <div className="ipd-next" role="status">
            <b>Details to complete: {stay.to_complete.join(", ")}.</b> {role.isDesk ? `Ask the patient or their family, then add them on Patients (search ${p.uhid}).` : "The front desk adds them."}
          </div>
        )}
        {open && !stay.bed && (role.isDesk || role.isNurse) && (
          <div className="ipd-next" role="status">
            <b>This patient has no bed yet.</b>
            <button className="btn-primary btn-sm" onClick={() => setDialog("bed")}>Give a bed</button>
          </div>
        )}

        <Tabs tabs={TABS} value={tab} onChange={setTab} label="Parts of the stay" idBase="stay-tab" />
        <div role="tabpanel" id="stay-tab-panel" aria-labelledby={`stay-tab-${tab}`}>
          {tab === "notes" && <NotesTab stay={stay} open={open} options={options} />}
          {tab === "vitals" && <VitalsTab stay={stay} open={open} />}
          {tab === "medicines" && <MedicinesTab stay={stay} open={open} options={options} />}
          {tab === "procedures" && <ProceduresTab stay={stay} open={open} options={options} />}
          {tab === "lab" && <LabTab stay={stay} open={open} />}
          {tab === "bill" && <BillTab stay={stay} />}
          {tab === "insurance" && <InsuranceTab stay={stay} options={options} />}
          {tab === "details" && <DetailsTab stay={stay} canEdit={!["DC", "CN"].includes(stay.status) && (role.isDesk || role.isNurse || role.isDoctor)} onSaved={load} />}
          {tab === "discharge" && <DischargeTab stay={stay} options={options} onChanged={load} onStart={startDischarge} />}
        </div>
        {dialog === "bed" && <BedDialog stay={stay} onClose={() => setDialog(null)} onDone={() => { setDialog(null); load(); }} />}
        {dialog === "hold" && <HoldBedDialog stay={stay} onClose={() => setDialog(null)} onDone={() => { setDialog(null); load(); }} />}
        {dialog === "department" && <DepartmentDialog stay={stay} options={options} onClose={() => setDialog(null)} onDone={() => { setDialog(null); load(); }} />}
      </PageShell>
    </AppShell>
  );
}

function Fact({ label, children }) {
  return <div><dt>{label}</dt><dd>{children || "—"}</dd></div>;
}

function BedDialog({ stay, onClose, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const [beds, setBeds] = useState(null);
  const [bed, setBed] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    ipdApi.beds({ branch: stay.branch_id })
      .then(b => setBeds((b?.beds || []).filter(x => x.occupancy === "free")
        .sort((x, y) => String(x.label).localeCompare(String(y.label), undefined, { numeric: true }))))
      .catch(() => setBeds([]));
  }, [stay.branch_id]);
  const chosen = (beds || []).find(b => String(b.bed_id) === String(bed));
  async function save() {
    setBusy(true);
    try { const r = await ipdApi.moveBed(stay.admission_id, { bed, notes }); toastSuccess(r.message || `Moved to ${chosen?.label || "the new bed"}.`); onDone(); }
    catch (e) { toastApiError(e, "Could not change the bed."); }
    finally { setBusy(false); }
  }
  return (
    <Dialog title={stay.bed ? "Move to another bed" : "Give a bed"}
      subtitle={stay.bed ? `${stay.patient.name} is in ${stay.bed.label} now. That bed goes for cleaning after the move.` : `Choose a free bed for ${stay.patient.name}.`}
      icon={BedDouble} onClose={onClose} busy={busy} size="sm"
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
               <button className="btn-primary ad-btn" onClick={save} disabled={busy || !bed} aria-busy={busy || undefined}>{stay.bed ? "Move bed" : "Give bed"}</button></>}>
      <Field label="Free bed" wide required hint={beds?.length === 0 ? "No bed is free at this branch right now." : undefined}>
        {id => (
          <select id={id} value={bed} onChange={e => setBed(e.target.value)} disabled={!beds}>
            <option value="">{beds ? "Choose a free bed…" : "Loading beds…"}</option>
            {(beds || []).map(b => <option key={b.bed_id} value={b.bed_id}>{b.label} · {b.room_type}</option>)}
          </select>
        )}
      </Field>
      <Field label="Why (optional)" wide hint="For example: patient asked for a private room.">
        {id => <input id={id} value={notes} onChange={e => setNotes(e.target.value)} />}
      </Field>
    </Dialog>
  );
}

function DepartmentDialog({ stay, options, onClose, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const [place, setPlace] = useState("");
  const [doctor, setDoctor] = useState(stay.attending_doctor_id);
  const [busy, setBusy] = useState(false);
  const places = (options?.departments || []).filter(d => d.branch_department_id !== stay.branch_department_id && d.branch_id === stay.branch_id);
  const chosen = places.find(d => String(d.branch_department_id) === String(place));
  async function save() {
    setBusy(true);
    try { const r = await ipdApi.moveDepartment(stay.admission_id, { branch_department: place, attending_doctor: doctor }); toastSuccess(r.message || `Moved to ${chosen?.name || "the new department"}.`); onDone(); }
    catch (e) { toastApiError(e, "Could not move the stay."); }
    finally { setBusy(false); }
  }
  return (
    <Dialog title="Move to another department" subtitle={`${stay.patient.name} is under ${stay.department} now. The bed stays the same.`} icon={ArrowRightLeft} onClose={onClose} busy={busy} size="sm"
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
               <button className="btn-primary ad-btn" onClick={save} disabled={busy || !place} aria-busy={busy || undefined}>Move department</button></>}>
      <Field label="New department" wide required hint={places.length === 0 ? "There is no other department at this branch." : undefined}>
        {id => (
          <select id={id} value={place} onChange={e => setPlace(e.target.value)}>
            <option value="">Choose…</option>
            {places.map(d => <option key={d.branch_department_id} value={d.branch_department_id}>{d.name}</option>)}
          </select>
        )}
      </Field>
      <Field label="Doctor in charge" wide hint="Change this if the new department's doctor takes over.">
        {id => (
          <select id={id} value={doctor} onChange={e => setDoctor(e.target.value)}>
            {(options?.doctors || []).map(d => <option key={d.staff_id} value={d.staff_id}>Dr. {d.name}</option>)}
          </select>
        )}
      </Field>
    </Dialog>
  );
}
