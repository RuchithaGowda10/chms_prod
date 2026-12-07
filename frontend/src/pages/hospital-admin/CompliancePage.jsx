/** pages/hospital-admin/CompliancePage.jsx */
import { useState } from "react";
import { toast } from "react-toastify";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import PaginationControls from "../../components/common/PaginationControls";
import { useApi }    from "../../hooks/useApi";
import apiClient     from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import { ArrowRight, Check, Download, Eye, FilePen, FileClock, FileSearch, Search, ShieldCheck, Trash2, UserPlus, X } from "lucide-react";
import { AUDIT_GROUPS, describeAction, describeResource, initialsOf, roleName, whenText } from "../../utils/auditLabels";
import "../../styles/compliance.css";

function StatusPill({ status }) {
  const map = {
    pending:  { bg: "var(--color-warning-bg, #fef3c7)", fg: "var(--color-warning, #b45309)", label: "Pending" },
    approved: { bg: "var(--color-success-bg, #dcfce7)", fg: "var(--color-success, #15803d)", label: "Approved" },
    rejected: { bg: "var(--color-danger-bg, #fee2e2)",  fg: "var(--color-danger, #b91c1c)",  label: "Rejected" },
  };
  const s = map[status] || map.pending;
  return (
    <span style={{ fontSize: 11, fontWeight: 700, padding: "3px 10px", borderRadius: 999, background: s.bg, color: s.fg }}>
      {s.label}
    </span>
  );
}

/* ── Audit Log tab ─────────────────────────────────────────────────────── */
const TONE_ICON = { view: Eye, create: UserPlus, change: FilePen, danger: Trash2, download: Download };

function AuditLogTab() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [group, setGroup] = useState("");
  const [text, setText] = useState("");

  const match = AUDIT_GROUPS.find((g) => g.key === group)?.match || "";
  const { data, isLoading } = useApi(API_ENDPOINTS.COMPLIANCE.AUDIT_LOG, {
    params: { page, page_size: pageSize, action: (text.trim() || match) || undefined },
  });
  const rows = data?.results || [];
  const pagination = data?.pagination || null;

  return (
    <section className="cp-card">
      <header className="cp-head">
        <div>
          <h3>Who looked at or changed what</h3>
          <p>Every time someone opens, changes or downloads patient information at this hospital, it is recorded here.</p>
        </div>
        <label className="cp-search"><Search size={15} aria-hidden="true" />
          <input value={text} onChange={(e) => { setText(e.target.value); setPage(1); }} placeholder="Search an action, e.g. discount" aria-label="Search the audit log" />
          {text && <button type="button" aria-label="Clear the search" onClick={() => { setText(""); setPage(1); }}><X size={14} aria-hidden="true" /></button>}
        </label>
      </header>

      <div className="cp-chips" role="group" aria-label="Kind of activity">
        {AUDIT_GROUPS.map((g) => (
          <button key={g.key} type="button" className="cp-chip" aria-pressed={group === g.key && !text} onClick={() => { setGroup(g.key); setText(""); setPage(1); }}>{g.label}</button>
        ))}
      </div>

      {isLoading ? (
        <div className="cp-rows" aria-busy="true">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="cp-skel" />)}</div>
      ) : rows.length === 0 ? (
        <div className="cp-empty"><ShieldCheck size={32} aria-hidden="true" /><h4>Nothing recorded for this view</h4><p>Try Everything, or search for something else.</p></div>
      ) : (
        <div className="cp-table-wrap">
          <table className="cp-table">
            <thead><tr><th>When</th><th>Who</th><th>What they did</th><th>On</th><th>From</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const act = describeAction(r.action);
                const Icon = TONE_ICON[act.tone] || Eye;
                return (
                  <tr key={r.record_amendment_id}>
                    <td className="cp-when">{whenText(r.created_at)}</td>
                    <td>
                      <div className="cp-who">
                        <span className="cp-avatar" aria-hidden="true">{initialsOf(r.actor_email)}</span>
                        <span><b>{r.actor_email || "System"}</b>{r.actor_role && <small>{roleName(r.actor_role)}</small>}</span>
                      </div>
                    </td>
                    <td>
                      <div className="cp-what">
                        <span className={`cp-ico cp-ico--${act.tone}`}><Icon size={14} aria-hidden="true" /></span>
                        <span><b>{act.label}</b><small>{r.action}</small></span>
                      </div>
                    </td>
                    <td className="cp-res">{describeResource(r.resource_type, r.resource_id)}</td>
                    <td className="cp-ip">{r.ip_address || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <PaginationControls pagination={pagination} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
    </section>
  );
}

/* ── Correction Requests tab ──────────────────────────────────────────── */
function AmendmentsTab() {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [status, setStatus] = useState("pending");
  const [busyId, setBusyId] = useState(null);
  const [noteDraft, setNoteDraft] = useState({});

  const { data, isLoading, refetch } = useApi(API_ENDPOINTS.COMPLIANCE.AMENDMENTS, {
    params: { page, page_size: pageSize, status: status || undefined },
  });
  const rows = data?.results || [];
  const pagination = data?.pagination || null;

  async function resolve(id, decision) {
    setBusyId(id);
    try {
      await apiClient.post(API_ENDPOINTS.COMPLIANCE.AMENDMENT_RESOLVE(id), {
        status: decision,
        review_notes: noteDraft[id] || "",
      });
      refetch();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Could not resolve this request.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="cp-card">
      <header className="cp-head">
        <div>
          <h3>Corrections patients asked for</h3>
          <p>A patient can ask to correct a detail in their record (DPDP Act). Approve it to apply the change, or reject it with a note.</p>
        </div>
      </header>

      <div className="cp-chips" role="group" aria-label="Request status">
        {[["pending", "Waiting for you"], ["approved", "Approved"], ["rejected", "Rejected"], ["", "All"]].map(([v, label]) => (
          <button key={v || "all"} type="button" className="cp-chip" aria-pressed={status === v} onClick={() => { setStatus(v); setPage(1); }}>{label}</button>
        ))}
      </div>

      {isLoading ? (
        <div className="cp-rows" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="cp-skel cp-skel--tall" />)}</div>
      ) : rows.length === 0 ? (
        <div className="cp-empty"><Check size={32} aria-hidden="true" /><h4>{status === "pending" ? "You are all caught up" : "No requests here"}</h4><p>{status === "pending" ? "No patient is waiting for a correction." : "Nothing matches this view."}</p></div>
      ) : (
        <div className="cp-requests">
          {rows.map((r) => (
            <article key={r.record_amendment_id} className="cp-request">
              <div className="cp-request-top">
                <div className="cp-who">
                  <span className="cp-avatar" aria-hidden="true">{initialsOf(r.patient_name)}</span>
                  <span><b>{r.patient_name}</b><small>{r.patient_uhid} · asked {whenText(r.requested_at)}</small></span>
                </div>
                <StatusPill status={r.status} />
              </div>

              <div className="cp-change" aria-label={`Change to ${r.field_name}`}>
                <div className="cp-change-field">{describeResource(r.resource_type, r.resource_id)} · <strong>{String(r.field_name || "").replace(/_/g, " ")}</strong></div>
                <div className="cp-change-row">
                  <div className="cp-before"><small>Now</small><span>{r.current_value || <em>not provided</em>}</span></div>
                  <ArrowRight size={18} aria-hidden="true" />
                  <div className="cp-after"><small>Should be</small><span>{r.requested_value}</span></div>
                </div>
                {r.reason && <div className="cp-reason"><small>Their reason</small>{r.reason}</div>}
              </div>

              {r.status === "pending" ? (
                <div className="cp-decide">
                  <input className="form-input" placeholder="Note for the patient (optional)" value={noteDraft[r.record_amendment_id] || ""}
                    onChange={(e) => setNoteDraft((d) => ({ ...d, [r.record_amendment_id]: e.target.value }))} aria-label="Note for the patient" />
                  <button type="button" className="btn-outline cp-btn" disabled={busyId === r.record_amendment_id} onClick={() => resolve(r.record_amendment_id, "rejected")}><X size={14} aria-hidden="true" /> Reject</button>
                  <button type="button" className="btn-primary cp-btn" disabled={busyId === r.record_amendment_id} onClick={() => resolve(r.record_amendment_id, "approved")}><Check size={14} aria-hidden="true" /> Approve</button>
                </div>
              ) : (
                <div className="cp-resolved">Resolved {whenText(r.resolved_at)} by {r.reviewed_by_name || "—"}{r.review_notes && <> · “{r.review_notes}”</>}</div>
              )}
            </article>
          ))}
        </div>
      )}
      <PaginationControls pagination={pagination} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
    </section>
  );
}


export default function CompliancePage() {
  const [tab, setTab] = useState("amendments");

  const tabs = [
    ["amendments", "Correction Requests", FileClock],
    ["audit", "Audit Log", FileSearch],
  ];

  return (
    <AppShell>
      <PageShell title="Audit log & requests" description="Patient privacy under the DPDP Act 2023: who opened or changed patient records, and the corrections patients have asked for.">
        <div className="app-tabs" role="tablist" aria-label="Compliance sections">
          {tabs.map(([val, label, Icon]) => (
            <button key={val} type="button" role="tab" className="app-tab" aria-selected={tab === val} onClick={() => setTab(val)}><Icon size={15} aria-hidden="true" />{label}</button>
          ))}
        </div>

        {tab === "amendments" && <AmendmentsTab />}
        {tab === "audit" && <AuditLogTab />}
      </PageShell>
    </AppShell>
  );
}
