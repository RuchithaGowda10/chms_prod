/** pages/ipd/StayPage.jsx — one stay: who, where and why, the actions its status allows (bed, department, discharge), and the ward's work in tabs:
 *  notes, readings, medicines (orders, chart, issues), procedures, the running bill and the discharge. */
import { useCallback, useEffect, useState } from "react";
import { formatDate } from "../../utils/dates";
import { Link, useParams } from "react-router-dom";
import { ArrowRightLeft, BedDouble, LogOut } from "lucide-react";
import { AppShell } from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import { Dialog, Field } from "../../components/common/Dialog";
import { useToast } from "../../hooks/useToast";
import { ipdApi, fmtDateTime } from "../../api/ipd";
import { ROUTES } from "../../config/routes.config";
import { StayBadge, Tabs, labelOf, useIpdOptions, useIpdRole } from "./common";
import { BillTab, DischargeTab, InsuranceTab, LabTab, MedicinesTab, NotesTab, ProceduresTab, VitalsTab } from "./StayTabs";

const OPEN = ["AD", "DI"];

export default function StayPage() {
  const { id } = useParams();
  const role = useIpdRole();
  const options = useIpdOptions();
  const { toastSuccess, toastApiError } = useToast();
  const [stay, setStay] = useState(null);
  const [tab, setTab] = useState(role.nurseOnly ? "medicines" : "notes");
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => ipdApi.admission(id).then(setStay).catch(e => toastApiError(e, "Could not load the stay.")), [id, toastApiError]);
  useEffect(() => { load(); }, [load]);

  async function startDischarge() {
    setBusy(true);
    try { const r = await ipdApi.startDischarge(id); toastSuccess(r.message || "Discharge started."); await load(); setTab("discharge"); }
    catch (e) { toastApiError(e, "Could not start the discharge."); }
    finally { setBusy(false); }
  }

  if (!stay) return <AppShell><PageShell title="Inpatient stay" back={{ to: ROUTES.IPD.ADMISSIONS, label: "All inpatients" }}><div className="card ipd-muted">Loading…</div></PageShell></AppShell>;
  const open = OPEN.includes(stay.status);
  const tabs = [
    { value: "notes", label: "Notes" }, { value: "vitals", label: "Readings" }, { value: "medicines", label: "Medicines" },
    { value: "procedures", label: "Procedures" }, { value: "lab", label: "Lab" }, { value: "bill", label: "Bill" }, { value: "insurance", label: "Insurance" },
    { value: "discharge", label: "Discharge" },
  ];

  return (
    <AppShell>
      <PageShell title="Inpatient stay" back={{ to: ROUTES.IPD.ADMISSIONS, label: "All inpatients" }}>
        <div className="card ipd-head">
          <div>
            <h2>{stay.patient.name} <StayBadge status={stay.status} awaitingBed={stay.awaiting_bed} /> {stay.is_readmission && <span className="badge badge--warning">Re-admission</span>} {stay.is_mlc && <span className="badge badge--error">MLC</span>}</h2>
            <div className="ipd-meta">
              <span>{stay.patient.uhid}{stay.patient.gender ? ` · ${stay.patient.gender}` : ""}</span>
              <span>IP No. <b>{stay.admission_number || "—"}</b></span>
              <span>Bed <b>{stay.bed?.label || "none yet"}</b></span>
              <span>{stay.department} · Dr. {stay.attending_doctor}</span>
              <span>{labelOf(options?.lists?.admission_type, stay.admission_type)} · from {labelOf(options?.lists?.admission_source, stay.admission_source)}</span>
              <span>Admitted {fmtDateTime(stay.admitted_at)}</span>
              {stay.discharged_at && <span>Discharged {fmtDateTime(stay.discharged_at)} ({labelOf(options?.discharge_types, stay.discharge_type)})</span>}
              {stay.expected_discharge_date && open && <span>Expected discharge {formatDate(stay.expected_discharge_date)}</span>}
              {stay.attendant_name && <span>Attendant {stay.attendant_name} {stay.attendant_phone}</span>}
            </div>
            <p style={{ margin: "8px 0 0", fontSize: 14 }}>{stay.reason}</p>
          </div>
          <div className="ipd-actions">
            {open && (role.isDesk || role.isNurse) && <button className="btn-outline" onClick={() => setDialog("bed")}><BedDouble size={15} /> {stay.bed ? "Move bed" : "Give bed"}</button>}
            {open && (role.isDoctor || role.isDesk) && <button className="btn-outline" onClick={() => setDialog("department")}><ArrowRightLeft size={15} /> Move department</button>}
            {stay.status === "AD" && role.isDoctor && <button className="btn-primary" disabled={busy} onClick={startDischarge}><LogOut size={15} /> Start discharge</button>}
            {stay.status === "DI" && <button className="btn-primary" onClick={() => setTab("discharge")}><LogOut size={15} /> Discharge</button>}
          </div>
        </div>
        <Tabs tabs={tabs} value={tab} onChange={setTab} />
        {tab === "notes" && <NotesTab stay={stay} open={open} options={options} />}
        {tab === "vitals" && <VitalsTab stay={stay} open={open} />}
        {tab === "medicines" && <MedicinesTab stay={stay} open={open} options={options} />}
        {tab === "procedures" && <ProceduresTab stay={stay} open={open} options={options} />}
        {tab === "lab" && <LabTab stay={stay} open={open} />}
        {tab === "bill" && <BillTab stay={stay} />}
        {tab === "insurance" && <InsuranceTab stay={stay} options={options} />}
        {tab === "discharge" && <DischargeTab stay={stay} options={options} onChanged={load} />}
        {dialog === "bed" && <BedDialog stay={stay} onClose={() => setDialog(null)} onDone={() => { setDialog(null); load(); }} />}
        {dialog === "department" && <DepartmentDialog stay={stay} options={options} onClose={() => setDialog(null)} onDone={() => { setDialog(null); load(); }} />}
      </PageShell>
    </AppShell>
  );
}

function BedDialog({ stay, onClose, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const [beds, setBeds] = useState([]);
  const [bed, setBed] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { ipdApi.beds({ branch: stay.branch_id }).then(b => setBeds((b?.beds || []).filter(x => x.occupancy === "free"))).catch(() => setBeds([])); }, [stay.branch_id]);
  async function save() {
    setBusy(true);
    try { const r = await ipdApi.moveBed(stay.admission_id, { bed, notes }); toastSuccess(r.message || "Bed changed."); onDone(); }
    catch (e) { toastApiError(e, "Could not change the bed."); }
    finally { setBusy(false); }
  }
  return (
    <Dialog title={stay.bed ? "Move to another bed" : "Give a bed"} subtitle={stay.bed ? `Now in ${stay.bed.label}; that bed goes to cleaning.` : "Choose a free bed."} icon={BedDouble}
      onClose={onClose} busy={busy} size="sm"
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn-primary ad-btn" onClick={save} disabled={busy || !bed}>Save</button></>}>
      <Field label="Free bed" wide>
        <select value={bed} onChange={e => setBed(e.target.value)}>
          <option value="">Choose…</option>
          {beds.map(b => <option key={b.bed_id} value={b.bed_id}>{b.label} · {b.room_type}</option>)}
        </select>
      </Field>
      <Field label="Note" wide><input value={notes} onChange={e => setNotes(e.target.value)} /></Field>
    </Dialog>
  );
}

function DepartmentDialog({ stay, options, onClose, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const [place, setPlace] = useState("");
  const [doctor, setDoctor] = useState(stay.attending_doctor_id);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { const r = await ipdApi.moveDepartment(stay.admission_id, { branch_department: place, attending_doctor: doctor }); toastSuccess(r.message || "Moved."); onDone(); }
    catch (e) { toastApiError(e, "Could not move the stay."); }
    finally { setBusy(false); }
  }
  return (
    <Dialog title="Move to another department" subtitle={`Now in ${stay.department}.`} icon={ArrowRightLeft} onClose={onClose} busy={busy} size="sm"
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn-primary ad-btn" onClick={save} disabled={busy || !place}>Move</button></>}>
      <Field label="Department" wide>
        <select value={place} onChange={e => setPlace(e.target.value)}>
          <option value="">Choose…</option>
          {(options?.departments || []).filter(d => d.branch_department_id !== stay.branch_department_id && d.branch_id === stay.branch_id)
            .map(d => <option key={d.branch_department_id} value={d.branch_department_id}>{d.name}</option>)}
        </select>
      </Field>
      <Field label="Attending doctor" wide>
        <select value={doctor} onChange={e => setDoctor(e.target.value)}>
          {(options?.doctors || []).map(d => <option key={d.staff_id} value={d.staff_id}>Dr. {d.name}</option>)}
        </select>
      </Field>
    </Dialog>
  );
}
