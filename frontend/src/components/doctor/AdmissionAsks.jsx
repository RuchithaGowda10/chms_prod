/** components/doctor/AdmissionAsks.jsx — on the doctor's dashboard and queue: emergency admissions the front desk has asked of this doctor (AQ),
 *  most urgent first, with Confirm (into an admission request) and Decline right here. Checked every 20 seconds; shown only when IPD is licensed
 *  and something is waiting. */
import { useCallback, useEffect, useState } from "react";
import { Siren } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { ipdApi, fmtDateTime, ARRIVAL_MODES } from "../../api/ipd";
import { useIpdOptions } from "../../pages/ipd/common";
import { CancelDialog, ConfirmAskDialog } from "../../pages/ipd/AdmissionsPage";
import { TriageBadge } from "../front-desk/IntakeControls";

const RANK = { R: 0, A: 1, G: 2 };

function Dialogs({ dialog, onClose, onDone }) {
  const options = useIpdOptions();
  if (dialog.kind === "confirm") return <ConfirmAskDialog stay={dialog.stay} options={options} onClose={onClose} onDone={onDone} />;
  return <CancelDialog stay={dialog.stay} options={options} onClose={onClose} onDone={onDone} />;
}

export default function AdmissionAsks() {
  const { user } = useAuth();
  const ipd = !!user?.ipd_enabled;
  const [asks, setAsks] = useState([]);
  const [dialog, setDialog] = useState(null);

  const load = useCallback(() => {
    if (!ipd) return;
    ipdApi.admissions({ status: "AQ", doctor: "me" })
      .then(list => setAsks([...(list || [])].sort((a, b) => (RANK[a.triage] ?? 3) - (RANK[b.triage] ?? 3))))
      .catch(() => {});
  }, [ipd]);
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, [load]);

  if (!asks.length && !dialog) return null;
  return (
    <section className="doc-asks" aria-labelledby="doc-asks-h">
      <div className="doc-asks-head">
        <Siren size={18} aria-hidden="true" />
        <h2 id="doc-asks-h">{asks.length === 1 ? "The front desk is asking you to admit a patient" : `The front desk is asking you to admit ${asks.length} patients`}</h2>
      </div>
      {asks.map(a => (
        <div key={a.admission_id} className="doc-ask">
          <div className="doc-ask-main">
            <div className="doc-ask-who">
              <TriageBadge level={a.triage} />
              <b>{a.patient?.name || "Unknown"}</b>
              <span className="doc-ask-muted">
                {a.patient?.not_registered ? "not registered yet" : a.patient?.uhid}
                {a.patient?.gender ? ` · ${a.patient.gender}` : ""}
                {a.patient?.age_years != null ? ` · about ${a.patient.age_years} y` : ""}
              </span>
              {a.is_mlc && <span className="badge badge--error">MLC</span>}
            </div>
            <div>{a.ask?.note || a.reason}</div>
            <div className="doc-ask-muted">
              {a.department}{a.details?.arrival?.mode ? ` · ${ARRIVAL_MODES[a.details.arrival.mode] || a.details.arrival.mode}` : ""} · asked by {a.ask?.asked_by || "the front desk"} at {fmtDateTime(a.ask?.at || a.requested_at)}
            </div>
          </div>
          <div className="doc-ask-actions">
            <button className="btn-primary btn-sm" onClick={() => setDialog({ kind: "confirm", stay: a })}>Confirm admission</button>
            <button className="btn-danger-outline btn-sm" onClick={() => setDialog({ kind: "decline", stay: a })}>Decline</button>
          </div>
        </div>
      ))}
      {dialog && <Dialogs dialog={dialog} onClose={() => setDialog(null)} onDone={() => { setDialog(null); load(); }} />}
    </section>
  );
}
