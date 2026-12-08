/** pages/front-desk/TriagePage.jsx — the front desk's emergency desk. An emergency is seen now, whatever the booking slots say, so this is not
 *  an availability list: it is today's emergency patients, most urgent first (Red, Amber, Green, then by token), with what the desk does next —
 *  start an emergency visit, ask a doctor to admit, record someone brought in dead, set the triage, or close a visit the patient left. */
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { UserPlus, BedDouble, Cross, RefreshCw } from "lucide-react";
import { AppShell } from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import FrontDeskHeader from "../../components/front-desk/FrontDeskHeader";
import { useListPager } from "../../components/common/PaginationControls";
import { askConfirm } from "../../components/common/ConfirmHost";
import { BroughtDeadDialog, TriageBadge, TriageSelect } from "../../components/front-desk/IntakeControls";
import { AskDoctorDialog } from "../ipd/AdmissionsPage";
import { useIpdOptions } from "../ipd/common";
import { useAuth } from "../../hooks/useAuth";
import { useToast } from "../../hooks/useToast";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import { ROUTES } from "../../config/routes.config";
import { ipdApi, ARRIVAL_MODES } from "../../api/ipd";
import { APPOINTMENT_STATUS_BADGE as BADGE } from "../../constants/badges";
import { appointmentStatusLabel } from "../../constants/appointmentStatus";
import { todayLocal } from "../../utils/dates";

const OPEN = ["scheduled", "waiting", "vitals_done", "in_progress"];
const time = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—");

/** Loaded only when IPD is licensed: the ask dialog needs the IPD departments and doctors. */
function AskDoctor({ onClose, onDone }) {
  const options = useIpdOptions();
  return <AskDoctorDialog options={options} onClose={onClose} onDone={onDone} />;
}

export function TriagePageContent({ embedded = false } = {}) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { toastSuccess, toastApiError } = useToast();
  const ipd = !!user?.ipd_enabled;
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const [stays, setStays] = useState([]);       // emergency admissions asked of a doctor (AQ) or requested (RQ), not yet admitted
  const [showClosed, setShowClosed] = useState(false);
  const [dialog, setDialog] = useState(null);       // "ask" | "dead"
  const [busy, setBusy] = useState(null);

  const load = useCallback(() => {
    apiClient.get(API_ENDPOINTS.OPD.APPOINTMENTS, { params: { date: todayLocal(), type: "emergency", page_size: 100 } })
      .then(({ data }) => { setRows(data?.results || []); setFailed(false); })
      .catch(() => { setFailed(true); setRows(r => r || []); });
    if (ipd) ipdApi.admissions({ status: "AQ,RQ" }).then(list => setStays((list || []).filter(a => a.status === "AQ" || a.admission_type === "emergency" || a.triage)))
      .catch(() => setStays([]));
  }, [ipd]);
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, [load]);

  const shown = (rows || []).filter(a => showClosed || OPEN.includes(a.status));
  const [pageRows, pager] = useListPager(shown, 10, "emergency patients");
  const counts = { R: 0, A: 0, G: 0, none: 0 };
  (rows || []).filter(a => OPEN.includes(a.status)).forEach(a => { counts[a.intake?.triage || "none"] += 1; });
  stays.forEach(a => { counts[a.triage || "none"] += 1; });
  const asked = stays.filter(a => a.status === "AQ").length;

  async function markLeft(a) {
    if (!(await askConfirm({ title: "Mark as left without being seen (LWBS)?", message: `${a.patient_name || "The patient"}'s visit will be closed with the status Left without being seen.`, confirmLabel: "Confirm", cancelLabel: "Cancel" }))) return;
    setBusy(a.appointment_id);
    try { await apiClient.post(API_ENDPOINTS.OPD.APPT_STATUS(a.appointment_id), { status: "left" }); toastSuccess("Visit closed: left without being seen."); load(); }
    catch (e) { toastApiError(e, "Unable to update the visit."); }
    finally { setBusy(null); }
  }
  const closeDialog = () => setDialog(null);
  const doneDialog = () => { setDialog(null); load(); };

  const content = (
    <>
      <div className="em-actions">
        <button className="btn-primary" onClick={() => navigate(`${ROUTES.FRONT_DESK.ARRIVAL}?type=emergency`)}><UserPlus size={15} aria-hidden="true" /> Register emergency attendance</button>
        {ipd && <button className="btn-outline" onClick={() => setDialog("ask")}><BedDouble size={15} aria-hidden="true" /> Request emergency admission</button>}
        <button className="btn-outline" onClick={() => setDialog("dead")}><Cross size={15} aria-hidden="true" /> Record brought in dead</button>
      </div>

      {asked > 0 && (
        <div className="callout" role="status" style={{ marginBottom: 14 }}>
          <div style={{ flex: 1 }}>
            <div className="callout-title">Emergency admission requests pending physician confirmation: {asked}</div>
            <div className="callout-body">Confirmed requests are listed below as Ready for admission.</div>
          </div>
        </div>
      )}

      {stays.length > 0 && (
        <div className="card" style={{ padding: 0, marginBottom: 16 }}>
          <div className="em-head"><b>Pending admissions</b><span className="em-muted">Awaiting physician confirmation or ready for admission</span></div>
          <div style={{ overflowX: "auto" }}>
            <table className="data-table">
              <thead><tr><th>Triage</th><th>Patient</th><th>Presenting complaint</th><th>Doctor</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {stays.map(a => (
                  <tr key={a.admission_id}>
                    <td><TriageBadge level={a.triage} /></td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{a.patient?.name || "—"}</div>
                      <div className="em-muted">{a.patient?.not_registered ? "Unregistered" : a.patient?.uhid}</div>
                      {a.is_mlc && <span className="badge badge--error" style={{ marginTop: 4 }}>MLC {a.mlc_number || ""}</span>}
                    </td>
                    <td className="em-muted" style={{ maxWidth: 260 }}>{a.ask?.note || a.reason}</td>
                    <td>{a.attending_doctor ? `Dr. ${a.attending_doctor}` : "—"}<div className="em-muted">{a.department}</div></td>
                    <td><span className={`badge ${a.status === "AQ" ? "badge--warning" : "badge--success"}`}>{a.status === "AQ" ? "Pending physician confirmation" : "Ready for admission"}</span></td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <button className={a.status === "RQ" ? "btn-primary btn-sm" : "btn-outline btn-sm"} onClick={() => navigate(ROUTES.IPD.ADMISSIONS)}>{a.status === "RQ" ? "Admit" : "Open"}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card" style={{ padding: 0 }}>
        <div className="em-head">
          <div className="em-counts" aria-label="Active emergency patients by triage category">
            <span className="badge badge--error">Red {counts.R}</span>
            <span className="badge badge--warning">Amber {counts.A}</span>
            <span className="badge badge--success">Green {counts.G}</span>
            {counts.none > 0 && <span className="badge badge--neutral">Untriaged {counts.none}</span>}
          </div>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <label className="em-toggle"><input type="checkbox" checked={showClosed} onChange={e => setShowClosed(e.target.checked)} /> Include completed and closed</label>
            <button className="btn-ghost btn-sm" onClick={load} aria-label="Refresh"><RefreshCw size={14} aria-hidden="true" /></button>
          </div>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="data-table">
            <thead><tr><th>Triage</th><th>Token</th><th>Patient</th><th>Arrival</th><th>Doctor</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {rows == null && <tr><td colSpan={7} className="em-empty">Loading emergency attendances…</td></tr>}
              {rows != null && failed && <tr><td colSpan={7} className="em-empty">Unable to load emergency attendances. <button className="btn-ghost btn-sm" onClick={load}>Try again</button></td></tr>}
              {rows != null && !failed && shown.length === 0 && (
                <tr><td colSpan={7} className="em-empty">{rows.length ? "No active emergency attendances. Select “Include completed and closed” to view earlier attendances today." : "No emergency attendances recorded today."}</td></tr>
              )}
              {pageRows.map(a => {
                const open = OPEN.includes(a.status);
                return (
                  <tr key={a.appointment_id}>
                    <td>{open ? <TriageSelect appt={a} onSaved={load} /> : <TriageBadge level={a.intake?.triage} />}</td>
                    <td style={{ fontWeight: 700 }}>{a.token_number}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{a.patient_name || "—"}</div>
                      <div className="em-muted">{a.patient_uhid || ""}{a.chief_complaint ? ` · ${a.chief_complaint}` : ""}</div>
                      {a.intake?.mlc && <span className="badge badge--error" style={{ marginTop: 4 }}>MLC {a.intake.mlc.number || ""}</span>}
                    </td>
                    <td>{time(a.created_at)}<div className="em-muted">{ARRIVAL_MODES[a.intake?.arrival?.mode] || ""}</div></td>
                    <td>{a.doctor_name ? `Dr. ${a.doctor_name.replace(/^Dr\.?\s*/i, "")}` : "—"}</td>
                    <td><span className={`badge ${BADGE[a.status] || "badge--neutral"}`}>{appointmentStatusLabel(a.status)}</span></td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      {["waiting", "vitals_done"].includes(a.status) && (
                        <button className="btn-outline btn-sm" disabled={busy === a.appointment_id} onClick={() => markLeft(a)}>Mark LWBS</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {pager}
      </div>

      {dialog === "ask" && <AskDoctor onClose={closeDialog} onDone={doneDialog} />}
      {dialog === "dead" && <BroughtDeadDialog onClose={closeDialog} onDone={doneDialog} />}
    </>
  );

  if (embedded) return content;
  return (
    <PageShell title="">
      <FrontDeskHeader title="Emergency"
        subtitle="Emergency attendances for today, prioritised by triage category (Red, Amber, Green). No appointment slot is required." />
      {content}
    </PageShell>
  );
}

export default function TriagePage() {
  return (
    <AppShell>
      <TriagePageContent />
    </AppShell>
  );
}
