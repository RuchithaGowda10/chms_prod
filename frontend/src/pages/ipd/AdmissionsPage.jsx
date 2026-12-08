/** pages/ipd/AdmissionsPage.jsx — the admission desk and the inpatient list. Doctors ask for a stay; the front desk admits it (IP number, deposit,
 *  bed) or cancels it; everyone opens a stay from here. Nurses see the stays on their ward first. */
import { useCallback, useEffect, useState } from "react";
import { useListPager } from "../../components/common/PaginationControls";
import { Link } from "react-router-dom";
import { BedDouble, ClipboardPlus, Siren, Stethoscope, XCircle } from "lucide-react";
import { AppShell } from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import { Dialog, Field, Section } from "../../components/common/Dialog";
import { useToast } from "../../hooks/useToast";
import { http, unwrap } from "../../api/http";
import { ipdApi, fmtDateTime, TRIAGE, ARRIVAL_MODES } from "../../api/ipd";
import { ROUTES } from "../../config/routes.config";
import { HoldBedDialog } from "./StayDetails";
import PatientPicker, { phoneError } from "../../components/front-desk/PatientPicker";
import { PatientLine, StayBadge, Tabs, doctorsOfDepartment, labelOf, useIpdOptions, useIpdRole } from "./common";

const VIEWS = [
  { value: "AQ,RQ", label: "Requests" },
  { value: "AD,DI", label: "In hospital" },
  { value: "DC,CN", label: "Discharged or cancelled" },
];
const EMPTY = {
  "AQ,RQ": "No admission requests waiting. When a doctor asks for a patient to be admitted, or the desk asks a doctor about an emergency, it appears here.",
  "AD,DI": "No patients are in hospital right now.",
  "DC,CN": "No discharged or cancelled stays yet.",
};

export default function AdmissionsPage() {
  const role = useIpdRole();
  const options = useIpdOptions();
  const { toastApiError } = useToast();
  const [view, setView] = useState(role.isDesk && !role.doctorOnly ? "AQ,RQ" : "AD,DI");
  const [mine, setMine] = useState(role.doctorOnly || role.nurseOnly);
  const [q, setQ] = useState("");
  const [rows, setRows] = useState(null);
  const [dialog, setDialog] = useState(null);     // {kind: "request"|"admit"|"cancel", stay}

  const load = useCallback(() => {
    const params = { status: view, q: q || undefined };
    if (mine && role.doctorOnly) params.doctor = "me";
    if (mine && role.nurseOnly) params.ward = "mine";
    ipdApi.admissions(params).then(setRows).catch(e => toastApiError(e, "Could not load the stays."));
  }, [view, q, mine, role.doctorOnly, role.nurseOnly, toastApiError]);
  useEffect(() => { load(); }, [load]);

  const done = () => { setDialog(null); load(); };
  const [pageRows, pager] = useListPager(rows || [], 10, "stays");

  return (
    <AppShell>
      <PageShell title={role.nurseOnly ? "Ward patients" : role.isDesk && !role.doctorOnly ? "Admissions" : "Inpatients"}
        description={role.nurseOnly ? "The patients staying on the ward. Open a patient to chart notes, readings and medicines." : "Admission requests, patients in hospital and recent discharges. Open a stay to see its notes, medicines, bill and discharge."}
        action={role.doctorOnly ? <button className="btn-primary" onClick={() => setDialog({ kind: "request" })}><ClipboardPlus size={15} /> Request admission</button>
          : role.isDesk && <button className="btn-primary" onClick={() => setDialog({ kind: "ask" })}><Siren size={15} /> Request emergency admission</button>}>
        <Tabs tabs={VIEWS} value={view} onChange={setView} />
        <div className="ipd-toolbar">
          <input className="form-input" type="search" placeholder="Search by IP number or UHID" aria-label="Search by IP number or UHID" value={q} onChange={e => setQ(e.target.value)} />
          {(role.doctorOnly || role.nurseOnly) && (
            <label className="ipd-muted"><input type="checkbox" checked={mine} onChange={e => setMine(e.target.checked)} /> {role.doctorOnly ? "My patients only" : "My ward only"}</label>
          )}
        </div>
        <div className="card" style={{ padding: 0, overflowX: "auto" }}>
          <table className="data-table">
            <thead><tr><th>Patient</th><th>IP no.</th><th>Status</th><th>Bed</th><th>Department &amp; doctor</th><th>Admission type</th><th>{view === "AQ,RQ" ? "Requested" : "Admitted"}</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {rows == null && <tr><td colSpan={8} className="ipd-muted" style={{ textAlign: "center", padding: 32 }}>Loading…</td></tr>}
              {rows?.length === 0 && <tr><td colSpan={8} className="ipd-muted" style={{ textAlign: "center", padding: 32 }}>{q ? `No stay matches "${q}".` : EMPTY[view] || "No stays here."}</td></tr>}
              {pageRows.map(a => (
                <tr key={a.admission_id}>
                  <td><Link to={ROUTES.IPD.STAY(a.admission_id)}><PatientLine patient={a.patient} /></Link>{a.patient?.not_registered && <span className="badge badge--error" style={{ marginLeft: 6 }}>Not registered yet</span>}{a.to_complete?.length > 0 && <span className="badge badge--warning" style={{ marginLeft: 6 }}>Details to complete</span>}{a.is_readmission && <span className="badge badge--warning" style={{ marginLeft: 6 }}>Re-admission</span>}{a.is_mlc && <span className="badge badge--error" style={{ marginLeft: 6 }}>MLC{a.mlc_number ? ` ${a.mlc_number}` : ""}</span>}{a.triage && TRIAGE[a.triage] && <span className={`badge ${TRIAGE[a.triage].badge}`} style={{ marginLeft: 6 }}>{TRIAGE[a.triage].short}</span>}{a.status === "AQ" && <div className="ipd-muted">Presenting complaint: {a.ask?.note || a.reason || "Emergency attendance"}</div>}{a.bed_held_until && <div className="ipd-muted">Bed reserved until {fmtDateTime(a.bed_held_until)}</div>}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{a.admission_number || "—"}</td>
                  <td><StayBadge status={a.status} awaitingBed={a.awaiting_bed} /></td>
                  <td>{a.bed?.label || "—"}</td>
                  <td>{a.department}<div className="ipd-muted">Dr. {a.attending_doctor}</div></td>
                  <td>{labelOf(options?.lists?.admission_type, a.admission_type)}</td>
                  <td>{fmtDateTime(view === "AQ,RQ" ? a.requested_at : a.admitted_at)}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                      {a.status === "AQ" && role.isDoctor && <button className="btn-primary btn-sm" onClick={() => setDialog({ kind: "confirm", stay: a })}>Confirm admission</button>}
                      {a.status === "RQ" && role.isDesk && <button className="btn-outline btn-sm" onClick={() => setDialog({ kind: "hold", stay: a })}>{a.bed ? "Bed reserved" : "Reserve bed"}</button>}
                      {a.status === "RQ" && role.isDesk && <button className="btn-primary btn-sm" onClick={() => setDialog({ kind: "admit", stay: a })}>Admit</button>}
                      <Link className="btn-outline btn-sm" to={ROUTES.IPD.STAY(a.admission_id)} aria-label={`Open ${a.patient?.name || "the"} stay`}>Open</Link>
                      {["AQ", "RQ", "AD"].includes(a.status) && (role.isDesk || role.isDoctor) && (
                        <button className="btn-danger-outline btn-sm" onClick={() => setDialog({ kind: "cancel", stay: a })}>{a.status === "AD" ? "Cancel stay" : a.status === "AQ" && role.isDoctor ? "Decline" : "Cancel request"}</button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pager}
        </div>
        {dialog?.kind === "request" && <RequestDialog options={options} onClose={() => setDialog(null)} onDone={done} />}
        {dialog?.kind === "admit" && <AdmitDialog stay={dialog.stay} options={options} onClose={() => setDialog(null)} onDone={done} />}
        {dialog?.kind === "hold" && <HoldBedDialog stay={dialog.stay} onClose={() => setDialog(null)} onDone={done} />}
        {dialog?.kind === "ask" && <AskDoctorDialog options={options} onClose={() => setDialog(null)} onDone={done} />}
        {dialog?.kind === "confirm" && <ConfirmAskDialog stay={dialog.stay} options={options} onClose={() => setDialog(null)} onDone={done} />}
        {dialog?.kind === "cancel" && <CancelDialog stay={dialog.stay} options={options} onClose={() => setDialog(null)} onDone={done} />}
      </PageShell>
    </AppShell>
  );
}

/** The doctor asks for a stay: the patient, the department and doctor, why, and how they came. */
export function RequestDialog({ options, onClose, onDone, patient: given }) {
  const { toastSuccess, toastApiError } = useToast();
  const role = useIpdRole();
  const [patient, setPatient] = useState(given || null);
  const [unregistered, setUnregistered] = useState(false);       // an emergency patient who is not registered: the doctor gives what is known
  const [newPatient, setNewPatient] = useState({ full_name: "", gender: "", age_years: "", mobile: "" });
  const setNew = (k, v) => setNewPatient(n => ({ ...n, [k]: v }));
  const [q, setQ] = useState("");
  const [found, setFound] = useState([]);
  const [form, setForm] = useState({ admission_type: "planned", admission_source: given ? "opd" : "emergency", branch_department: "", attending_doctor: role.doctorOnly ? role.userId : "",
                                     reason: "", is_mlc: false, attendant_name: "", attendant_phone: "", expected_discharge_date: "" });
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const inDept = doctorsOfDepartment(options, form.branch_department);
  // a doctor asking for their own patient starts at their own department
  useEffect(() => {
    if (!role.doctorOnly || form.branch_department || !options) return;
    const me = (options.doctors || []).find(d => String(d.staff_id) === String(role.userId));
    const mine = (options.departments || []).find(p => (me?.places || []).some(([b, dep]) => b === p.branch_id && dep === p.department_id));
    if (mine) setForm(f => (f.branch_department ? f : { ...f, branch_department: String(mine.branch_department_id) }));
  }, [options, role.doctorOnly, role.userId, form.branch_department]);
  const chooseDept = (value) => setForm(f => {
    const keep = doctorsOfDepartment(options, value).doctors.some(d => String(d.staff_id) === String(f.attending_doctor));
    return { ...f, branch_department: value, attending_doctor: keep ? f.attending_doctor : "" };
  });

  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(() => http.get("/api/v1/patients/search/", { params: { q } }).then(r => setFound(unwrap(r)?.results || [])).catch(() => setFound([])), 300);
    return () => clearTimeout(t);
  }, [q]);

  async function save() {
    setBusy(true);
    try {
      const who = unregistered ? { new_patient: newPatient } : { patient: patient.patient_id };
      const r = await ipdApi.requestAdmission({ ...form, ...who, expected_discharge_date: form.expected_discharge_date || null });
      toastSuccess(r.message || "Admission requested."); onDone(r.data);
    } catch (e) { toastApiError(e, "Could not request the admission."); }
    finally { setBusy(false); }
  }

  return (
    <Dialog title="Request admission" subtitle="The front desk admits the patient and gives a bed." icon={ClipboardPlus} onClose={onClose} busy={busy} size="lg"
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
               <button className="btn-primary ad-btn" onClick={save} disabled={busy || (unregistered ? !newPatient.full_name.trim() : !patient) || !form.branch_department || !form.attending_doctor || !form.reason.trim()}>Request</button></>}>
      <Section title="Patient" hint={unregistered ? "An emergency request. The front desk registers the patient when it admits them, and fills in the rest later." : undefined}>
        {unregistered ? (
          <>
            <Field label="Name" required hint={'Or a description, such as "Unknown male".'}><input value={newPatient.full_name} onChange={e => setNew("full_name", e.target.value)} /></Field>
            <Field label="Sex">
              <select value={newPatient.gender} onChange={e => setNew("gender", e.target.value)}>
                <option value="">Not known</option><option value="M">Male</option><option value="F">Female</option><option value="O">Other</option>
              </select>
            </Field>
            <Field label="Age (years)" hint="About, if not known exactly."><input type="number" min="0" max="120" value={newPatient.age_years} onChange={e => setNew("age_years", e.target.value)} /></Field>
            <Field label="Mobile" hint="If known."><input inputMode="numeric" maxLength={10} value={newPatient.mobile} onChange={e => setNew("mobile", e.target.value.replace(/\D/g, ""))} /></Field>
            <Field label=" " wide><button type="button" className="btn-ghost btn-sm" onClick={() => setUnregistered(false)}>Search registered patients</button></Field>
          </>
        ) : patient ? (
          <Field label="Patient" wide><div><b>{patient.full_name || patient.name}</b> · {patient.uhid} {!given && <button className="btn-outline ipd-btn-sm" onClick={() => setPatient(null)}>Change</button>}</div></Field>
        ) : (
          <Field label="Find the patient" hint="Name, mobile, UHID or date of birth (dd-mm-yyyy)" wide>
            <div>
              <input aria-label="Type at least 2 letters" value={q} onChange={e => setQ(e.target.value)} placeholder="Type at least 2 letters" />
              {found.slice(0, 8).map(p => (
                <button key={p.patient_id} type="button" className="ipd-item" style={{ display: "block", width: "100%", textAlign: "left", marginTop: 6, cursor: "pointer" }} onClick={() => setPatient(p)}>
                  <b>{p.full_name}</b> <span className="ipd-muted">· {p.uhid} · {p.mobile || ""}</span>
                </button>
              ))}
              {!given && (
                <button type="button" className="btn-outline btn-sm" style={{ marginTop: 8 }}
                  onClick={() => { setUnregistered(true); setForm(f => ({ ...f, admission_type: "emergency", admission_source: f.admission_source === "opd" ? "emergency" : f.admission_source })); }}>
                  Not registered? Emergency: enter what you know
                </button>
              )}
            </div>
          </Field>
        )}
      </Section>
      <Section title="Stay">
        <Field label="Department" required>
          <select value={form.branch_department} onChange={e => chooseDept(e.target.value)}>
            <option value="">Choose…</option>
            {(options?.departments || []).map(d => <option key={d.branch_department_id} value={d.branch_department_id}>{d.name} · {d.branch}</option>)}
          </select>
        </Field>
        <Field label="Attending doctor" required hint={!inDept.chosen ? "Select the department first." : inDept.all ? "No physician is mapped to this department; physicians of this branch are listed." : undefined}>
          <select value={form.attending_doctor} disabled={!inDept.chosen} onChange={e => set("attending_doctor", e.target.value)}>
            <option value="">{inDept.chosen ? "Choose…" : "Select department first"}</option>
            {inDept.doctors.map(d => <option key={d.staff_id} value={d.staff_id}>Dr. {d.name}</option>)}
          </select>
        </Field>
        <Field label="Admission type" hint={unregistered ? "Emergency, as the patient is not registered yet." : undefined}>
          <select value={form.admission_type} disabled={unregistered} onChange={e => set("admission_type", e.target.value)}>
            {(options?.lists?.admission_type || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </Field>
        <Field label="Came from" hint={form.admission_source === "opd" ? "The patient's latest OPD visit is linked." : undefined}>
          <select value={form.admission_source} onChange={e => set("admission_source", e.target.value)}>
            {(options?.lists?.admission_source || []).filter(o => !unregistered || o.value !== "opd").map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </Field>
        <Field label="Reason for admission" required wide><textarea value={form.reason} onChange={e => set("reason", e.target.value)} /></Field>
        <Field label="Expected discharge"><input type="date" value={form.expected_discharge_date} onChange={e => set("expected_discharge_date", e.target.value)} /></Field>
        <Field label="Medico-legal case"><label><input type="checkbox" checked={form.is_mlc} onChange={e => set("is_mlc", e.target.checked)} /> MLC</label></Field>
        <Field label="Attendant"><input value={form.attendant_name} onChange={e => set("attendant_name", e.target.value)} /></Field>
        <Field label="Attendant phone"><input value={form.attendant_phone} onChange={e => set("attendant_phone", e.target.value)} /></Field>
      </Section>
    </Dialog>
  );
}

/** The front desk admits: a free bed now (or later from the bed board) and the deposit the hospital asks for that kind of room. */
function AdmitDialog({ stay, options, onClose, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const unregistered = !!stay.patient?.not_registered;
  const emergency = stay.admission_type === "emergency";
  const given = stay.new_patient || {};
  const [who, setWho] = useState(null);           // for a patient not registered yet: {patient} found, or {register} details
  const [details, setDetails] = useState({ full_name: given.full_name || "", gender: given.gender || "", date_of_birth: "", mobile: given.mobile || "" });
  const setDetail = (k, v) => setDetails(d => ({ ...d, [k]: v }));
  const [q, setQ] = useState(given.mobile || "");
  const [found, setFound] = useState([]);
  useEffect(() => {
    if (!unregistered || q.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(() => http.get("/api/v1/patients/search/", { params: { q } }).then(r => setFound(unwrap(r)?.results || [])).catch(() => setFound([])), 300);
    return () => clearTimeout(t);
  }, [q, unregistered]);
  const [beds, setBeds] = useState([]);
  const [bed, setBed] = useState("");
  const [deposit, setDeposit] = useState({ amount: "", payment_mode: "", transaction_ref: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => { ipdApi.beds({ branch: stay.branch_id }).then(b => setBeds((b?.beds || []).filter(x => x.occupancy === "free"))).catch(() => setBeds([])); }, [stay.branch_id]);
  const typeId = beds.find(b => String(b.bed_id) === String(bed))?.room_type_id;
  const depositRule = options?.settings?.deposit || {};
  const asked = depositRule.required && typeId ? depositRule.by_room_type?.[String(typeId)] : null;

  async function save() {
    setBusy(true);
    try {
      const body = { bed: bed || undefined, deposit: deposit.amount ? deposit : undefined };
      if (unregistered && who?.patient) body.patient = who.patient.patient_id;
      if (unregistered && who === "new") body.register = { ...details, date_of_birth: details.date_of_birth || null };
      const r = await ipdApi.admit(stay.admission_id, body);
      toastSuccess(`${r.message || "Admitted."} ${r.data?.admission_number || ""}`); onDone();
    } catch (e) { toastApiError(e, "Could not admit."); }
    finally { setBusy(false); }
  }
  return (
    <Dialog title={`Admit ${stay.patient.name}`} subtitle={`${stay.department} · Dr. ${stay.attending_doctor}. ${stay.reason}`} icon={BedDouble} onClose={onClose} busy={busy}
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
               <button className="btn-primary ad-btn" onClick={save} disabled={busy || (unregistered && (!who || (who === "new" && !details.full_name.trim())))}>{unregistered && who === "new" ? "Register and admit" : "Admit"}</button></>}>
      {unregistered && (
        <Section title="Who is the patient?" hint={`The doctor wrote: ${given.full_name || "Unknown"}${given.gender ? `, ${({ M: "male", F: "female", O: "other" })[given.gender]}` : ""}${given.age_years != null ? `, about ${given.age_years} years` : ""}${given.mobile ? `, mobile ${given.mobile}` : ""}. Look for them first, so they are not registered twice.`}>
          {who?.patient ? (
            <Field label="Patient" wide><div><b>{who.patient.full_name}</b> · {who.patient.uhid} <button className="btn-outline ipd-btn-sm" onClick={() => setWho(null)}>Change</button></div></Field>
          ) : who === "new" ? (
            <>
              <Field label="Name" required><input value={details.full_name} onChange={e => setDetail("full_name", e.target.value)} /></Field>
              <Field label="Sex">
                <select value={details.gender} onChange={e => setDetail("gender", e.target.value)}>
                  <option value="">Not known</option><option value="M">Male</option><option value="F">Female</option><option value="O">Other</option>
                </select>
              </Field>
              <Field label="Date of birth" hint="If known; can be added later."><input type="date" value={details.date_of_birth} onChange={e => setDetail("date_of_birth", e.target.value)} /></Field>
              <Field label="Mobile" hint="If known; can be added later."><input inputMode="numeric" maxLength={10} value={details.mobile} onChange={e => setDetail("mobile", e.target.value.replace(/\D/g, ""))} /></Field>
              <Field label=" " wide><button type="button" className="btn-ghost btn-sm" onClick={() => setWho(null)}>Search again</button></Field>
            </>
          ) : (
            <Field label="Find the patient" hint="Name, mobile, UHID or date of birth (dd-mm-yyyy)" wide>
              <div>
                <input aria-label="Find the patient by name, mobile or UHID" value={q} onChange={e => setQ(e.target.value)} placeholder="Type at least 2 letters" />
                {found.slice(0, 8).map(p => (
                  <button key={p.patient_id} type="button" className="ipd-item" style={{ display: "block", width: "100%", textAlign: "left", marginTop: 6, cursor: "pointer" }} onClick={() => setWho({ patient: p })}>
                    <b>{p.full_name}</b> <span className="ipd-muted">· {p.uhid} · {p.mobile || ""}</span>
                  </button>
                ))}
                {q.trim().length >= 2 && found.length === 0 && <div className="ipd-muted" style={{ marginTop: 6 }}>Nobody registered matches.</div>}
                <button type="button" className="btn-outline btn-sm" style={{ marginTop: 8 }} onClick={() => setWho("new")}>Not registered: register as a new patient</button>
              </div>
            </Field>
          )}
        </Section>
      )}
      <Section title="Bed" hint="Leave empty to admit now and give a bed later from the bed board.">
        <Field label="Free bed" wide>
          <select value={bed} onChange={e => setBed(e.target.value)}>
            <option value="">No bed yet</option>
            {beds.map(b => <option key={b.bed_id} value={b.bed_id}>{b.label} · {b.room_type}</option>)}
          </select>
        </Field>
      </Section>
      <Section title="Deposit" hint={emergency ? `An emergency: the deposit can be taken later on the bill${asked ? ` (this kind of room asks ₹${asked})` : ""}.` : asked ? `This kind of room asks a deposit of ₹${asked}.` : "Optional advance, kept on the stay's bill."}>
        <Field label="Amount"><input type="number" min="0" value={deposit.amount} onChange={e => setDeposit(d => ({ ...d, amount: e.target.value }))} /></Field>
        <Field label="Paid by">
          <select value={deposit.payment_mode} onChange={e => setDeposit(d => ({ ...d, payment_mode: e.target.value }))}>
            <option value="">Choose…</option>
            {(options?.lists?.payment_mode || [{ value: "cash", label: "Cash" }, { value: "upi", label: "UPI" }, { value: "card", label: "Card" }])
              .map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </Field>
        <Field label="Reference" wide><input value={deposit.transaction_ref} onChange={e => setDeposit(d => ({ ...d, transaction_ref: e.target.value }))} /></Field>
      </Section>
    </Dialog>
  );
}

export function CancelDialog({ stay, options, onClose, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { const r = await ipdApi.cancel(stay.admission_id, { reason, note }); toastSuccess(r.message || "Cancelled."); onDone(); }
    catch (e) { toastApiError(e, "Could not cancel."); }
    finally { setBusy(false); }
  }
  return (
    <Dialog title="Cancel admission" subtitle={`${stay.patient.name} · ${stay.admission_number || "requested"}`} icon={XCircle} onClose={onClose} busy={busy} size="sm"
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Back</button>
               <button className="btn-primary ad-btn ad-btn--danger" onClick={save} disabled={busy || !reason}>Cancel admission</button></>}>
      <Field label="Reason" required wide>
        <select value={reason} onChange={e => setReason(e.target.value)}>
          <option value="">Choose…</option>
          {(options?.lists?.admission_cancel || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </Field>
      <Field label="Note" wide><input value={note} onChange={e => setNote(e.target.value)} /></Field>
    </Dialog>
  );
}

/** The front desk, with an emergency arrival: who it is (found or what is known), how urgent, how they came, and which doctor to ask.
 *  The doctor confirms it into an admission request (or declines it); the desk then admits as usual. */
export function AskDoctorDialog({ options, onClose, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const [patient, setPatient] = useState(null);
  const [unregistered, setUnregistered] = useState(false);
  const [newPatient, setNewPatient] = useState({ full_name: "", gender: "", age_years: "", mobile: "" });
  const setNew = (k, v) => setNewPatient(n => ({ ...n, [k]: v }));
  const [form, setForm] = useState({ branch_department: "", doctor: "", note: "", triage: "R", is_mlc: false, guardian_missing: false,
                                     attendant_name: "", attendant_phone: "", arrival: { mode: "walk_in", brought_by_name: "", brought_by_phone: "", brought_by_relation: "" } });
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const inDept = doctorsOfDepartment(options, form.branch_department);
  const chooseDept = (value) => setForm(f => {
    const keep = doctorsOfDepartment(options, value).doctors.some(d => String(d.staff_id) === String(f.doctor));
    return { ...f, branch_department: value, doctor: keep ? f.doctor : "" };
  });
  const setArr = (k, v) => setForm(f => ({ ...f, arrival: { ...f.arrival, [k]: v } }));
  const [busy, setBusy] = useState(false);

  const errs = { mobile: unregistered ? phoneError(newPatient.mobile) : "", brought_by_phone: phoneError(form.arrival.brought_by_phone), attendant_phone: phoneError(form.attendant_phone) };
  const hasErr = Object.values(errs).some(Boolean);

  async function save() {
    setBusy(true);
    try {
      const who = unregistered ? { new_patient: newPatient } : { patient: patient.patient_id };
      const r = await ipdApi.askDoctor({ ...form, ...who });
      toastSuccess(r.message || "Admission request sent to the physician."); onDone(r.data);
    } catch (e) { toastApiError(e, "Unable to send the admission request."); }
    finally { setBusy(false); }
  }
  const ready = (unregistered ? newPatient.full_name.trim() : patient) && form.branch_department && form.doctor;

  return (
    <Dialog title="Request emergency admission" subtitle="The request is sent to the selected physician for confirmation. Admission and bed allocation follow confirmation." icon={Siren} onClose={onClose} busy={busy} size="lg"
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Cancel</button>
               <button className="btn-primary ad-btn" onClick={save} disabled={busy || !ready || hasErr}>Send request</button></>}>
      <Section title="Patient" hint={unregistered ? "Enter the available details. Full registration is completed at admission." : undefined}>
        {unregistered ? (
          <>
            <Field label="Name or description" required><input value={newPatient.full_name} placeholder="e.g. Unidentified male, approx. 40 yrs" onChange={e => setNew("full_name", e.target.value)} /></Field>
            <Field label="Sex"><select value={newPatient.gender} onChange={e => setNew("gender", e.target.value)}><option value="">Not known</option><option value="M">Male</option><option value="F">Female</option><option value="O">Other</option></select></Field>
            <Field label="Age (years)"><input type="number" min="0" max="130" value={newPatient.age_years} onChange={e => setNew("age_years", e.target.value)} /></Field>
            <Field label="Mobile" error={errs.mobile}><input inputMode="numeric" maxLength={10} value={newPatient.mobile} onChange={e => setNew("mobile", e.target.value)} /></Field>
            <Field label=" " wide><button type="button" className="btn-ghost btn-sm" onClick={() => setUnregistered(false)}>Search registered patients</button></Field>
          </>
        ) : (
          <Field label="Patient" wide><PatientPicker value={patient} onChange={setPatient} onNotRegistered={() => setUnregistered(true)} autoFocus /></Field>
        )}
      </Section>
      <Section title="Clinical presentation">
        <Field label="Triage category" required>
          <select value={form.triage} onChange={e => set("triage", e.target.value)}>
            {Object.entries(TRIAGE).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
          </select>
        </Field>
        <Field label="Mode of arrival">
          <select value={form.arrival.mode} onChange={e => setArr("mode", e.target.value)}>
            {Object.entries(ARRIVAL_MODES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        <Field label="Presenting complaint" wide hint="Optional. The physician records the reason for admission on confirmation."><textarea value={form.note} placeholder="e.g. RTA, head injury" onChange={e => set("note", e.target.value)} /></Field>
        <Field label="Brought by"><input value={form.arrival.brought_by_name} onChange={e => setArr("brought_by_name", e.target.value)} /></Field>
        <Field label="Contact number" error={errs.brought_by_phone}><input inputMode="numeric" maxLength={10} value={form.arrival.brought_by_phone} onChange={e => setArr("brought_by_phone", e.target.value)} /></Field>
        <Field label="Relation"><input value={form.arrival.brought_by_relation} onChange={e => setArr("brought_by_relation", e.target.value)} /></Field>
        <Field label="Medico-legal case"><label><input type="checkbox" checked={form.is_mlc} onChange={e => set("is_mlc", e.target.checked)} /> Medico-legal case (MLC number issued)</label></Field>
        <Field label="Guardian"><label><input type="checkbox" checked={form.guardian_missing} onChange={e => set("guardian_missing", e.target.checked)} /> Guardian not present</label></Field>
      </Section>
      <Section title="Physician">
        <Field label="Department" required>
          <select value={form.branch_department} onChange={e => chooseDept(e.target.value)}>
            <option value="">Choose…</option>
            {(options?.departments || []).map(d => <option key={d.branch_department_id} value={d.branch_department_id}>{d.name} · {d.branch}</option>)}
          </select>
        </Field>
        <Field label="Physician" required hint={!inDept.chosen ? "Select the department first." : inDept.all ? "No physician is mapped to this department; physicians of this branch are listed." : undefined}>
          <select value={form.doctor} disabled={!inDept.chosen} onChange={e => set("doctor", e.target.value)}>
            <option value="">{inDept.chosen ? "Choose…" : "Select department first"}</option>
            {inDept.doctors.map(d => <option key={d.staff_id} value={d.staff_id}>Dr. {d.name}</option>)}
          </select>
        </Field>
        <Field label="Attendant"><input value={form.attendant_name} onChange={e => set("attendant_name", e.target.value)} /></Field>
        <Field label="Attendant phone" error={errs.attendant_phone}><input inputMode="numeric" maxLength={10} value={form.attendant_phone} onChange={e => set("attendant_phone", e.target.value)} /></Field>
      </Section>
    </Dialog>
  );
}

/** The doctor confirms the desk's emergency ask into an admission request (or declines it with Decline in the list). */
export function ConfirmAskDialog({ stay, options, onClose, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const role = useIpdRole();
  const [form, setForm] = useState({ reason: stay.ask?.note || stay.reason || "", admission_type: "emergency", attending_doctor: role.userId || "", is_mlc: !!stay.is_mlc });
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { const r = await ipdApi.confirmAsk(stay.admission_id, form); toastSuccess(r.message || "Admission requested."); onDone(r.data); }
    catch (e) { toastApiError(e, "Unable to confirm the admission."); }
    finally { setBusy(false); }
  }
  return (
    <Dialog title="Confirm emergency admission" subtitle={`Requested by ${stay.ask?.asked_by || "Front desk"}`} icon={Stethoscope} onClose={onClose} busy={busy}
      footer={<><button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Back</button>
               <button className="btn-primary ad-btn" onClick={save} disabled={busy || !form.reason.trim()}>Request admission</button></>}>
      <Section title="Patient"><Field label="Patient" wide><PatientLine patient={stay.patient} /></Field></Section>
      <Section title="Admission">
        <Field label="Reason for admission" required wide><textarea value={form.reason} onChange={e => set("reason", e.target.value)} /></Field>
        <Field label="Admission type">
          <select value={form.admission_type} disabled={stay.patient?.not_registered} onChange={e => set("admission_type", e.target.value)}>
            {(options?.lists?.admission_type || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </Field>
        <Field label="Attending doctor">
          <select value={form.attending_doctor} onChange={e => set("attending_doctor", e.target.value)}>
            <option value="">Me</option>
            {(options?.doctors || []).map(d => <option key={d.staff_id} value={d.staff_id}>Dr. {d.name}</option>)}
          </select>
        </Field>
        <Field label="Medico-legal case"><label><input type="checkbox" checked={form.is_mlc} onChange={e => set("is_mlc", e.target.checked)} /> MLC</label></Field>
      </Section>
    </Dialog>
  );
}
