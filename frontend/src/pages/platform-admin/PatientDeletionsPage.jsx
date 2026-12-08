/** pages/platform-admin/PatientDeletionsPage.jsx — account deletion requests to review, and the nightly batch runs. */
import { useState, useEffect, useCallback } from "react";
import { useListPager } from "../../components/common/PaginationControls";
import { askConfirm } from "../../components/common/ConfirmHost";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import apiClient     from "../../services/api.client";
import { useToast }  from "../../hooks/useToast";
import API_ENDPOINTS from "../../config/api.config";
import DpdpRef from "../../components/common/DpdpRef";

const REQUEST_STATUS = { PR: "To review", AC: "Accepted", CO: "Completed" };
const ACCOUNT_STATUS = { A: "Active", DR: "Delete requested", RV: "Ready for verification", VD: "Verified", CL: "Closed" };
const BATCH_STATUS = { RN: "Running", CO: "Completed", CE: "Completed with errors", FL: "Failed" };
const when = v => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");

export default function PatientDeletionsPage() {
  const { toastSuccess, toastApiError } = useToast();
  const [requests, setRequests] = useState([]);
  const [batches, setBatches] = useState([]);
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(null);

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      apiClient.get(API_ENDPOINTS.PLATFORM.PATIENT_DELETION_REQUESTS, { params: status ? { status } : {} }),
      apiClient.get(API_ENDPOINTS.PLATFORM.PATIENT_LIFECYCLE_BATCHES),
    ])
      .then(([r, b]) => { setRequests(r.data?.data || []); setBatches(b.data?.data || []); })
      .catch(err => toastApiError(err, "Could not load."))
      .finally(() => setLoading(false));
  }, [status, toastApiError]);
  useEffect(() => { load(); }, [load]);

  async function accept(row) {
    if (!(await askConfirm({ title: `Delete ${row.patient_name}'s data?`, message: `${row.patient_name} (${row.awpid}) asked to have their data erased. It is deleted in tonight's run and cannot be recovered.`, confirmLabel: "Accept deletion", danger: true }))) return;
    setBusy(row.id);
    try {
      await apiClient.post(API_ENDPOINTS.PLATFORM.PATIENT_DELETION_ACCEPT(row.id));
      toastSuccess("Accepted.");
      load();
    } catch (err) {
      toastApiError(err, "Could not accept.");
    } finally {
      setBusy(null);
    }
  }

  const th = { textAlign: "left", fontSize: 11, textTransform: "uppercase", letterSpacing: 0.4, color: "var(--color-text-muted)", padding: "8px 12px" };
  const td = { fontSize: 13, padding: "9px 12px", borderTop: "1px solid var(--color-border)", verticalAlign: "top" };

  const [pageRequests, requestsPager] = useListPager(requests, 10, "requests");
  const [pageBatches, batchesPager] = useListPager(batches, 10, "batch runs");

  return (
    <AppShell>
      <PageShell title="Patient deletions">
        <p style={{ margin: "-6px 0 16px", color: "var(--color-text-secondary)", maxWidth: "72ch" }}>
          Patients can ask to have their data erased under the Digital Personal Data Protection Act, 2023. Records a hospital must keep by law are kept; the rest is erased by the nightly batch once you accept. <DpdpRef s={["12(3)", "8(7)"]} />
        </p>
        <div className="card" style={{ padding: 0, overflow: "hidden", marginBottom: 20 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 20px", borderBottom: "1px solid var(--color-border)" }}>
            <strong style={{ fontSize: 14 }}>Deleted records to be reviewed</strong>
            <select className="form-input" style={{ width: "auto" }} value={status} onChange={e => setStatus(e.target.value)}>
              <option value="">All</option>
              {Object.entries(REQUEST_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>
          {loading ? <div style={{ padding: 30, textAlign: "center", color: "var(--color-text-muted)" }}>Loading…</div> : requests.length === 0 ? (
            <div style={{ padding: 30, textAlign: "center", color: "var(--color-text-muted)" }}>No requests.</div>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={th}>Patient</th><th style={th}>Requested</th><th style={th}>Request</th><th style={th}>Account</th><th style={th}>Hospitals copied</th><th style={th}>Note</th><th style={th} /></tr></thead>
              <tbody>
                {pageRequests.map(r => (
                  <tr key={r.id}>
                    <td style={td}><strong>{r.patient_name}</strong>{r.is_dependent && " (child)"}<div style={{ fontSize: 11, color: "var(--color-text-muted)" }}>{r.awpid}</div></td>
                    <td style={td}>{when(r.requested_at)}</td>
                    <td style={td}>{REQUEST_STATUS[r.status] || r.status}{r.reviewed_by_email && <div style={{ fontSize: 11, color: "var(--color-text-muted)" }}>{r.reviewed_by_email}</div>}</td>
                    <td style={td}>{ACCOUNT_STATUS[r.account_status] || r.account_status}</td>
                    <td style={td}>{r.hospitals_copied} of {r.hospitals_total}</td>
                    <td style={{ ...td, color: r.last_error ? "var(--color-error)" : "inherit" }}>{r.last_error || (r.closed_at ? `Closed ${when(r.closed_at)}` : "")}</td>
                    <td style={td}>
                      {r.status === "PR" && <button type="button" className="btn-primary btn-sm" disabled={busy === r.id} onClick={() => accept(r)}>Accept</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!loading && requestsPager}
        </div>

        <div className="card" style={{ padding: 0, overflow: "hidden" }}>
          <div style={{ padding: "14px 20px", borderBottom: "1px solid var(--color-border)" }}><strong style={{ fontSize: 14 }}>Nightly batch runs</strong></div>
          {batches.length === 0 ? <div style={{ padding: 30, textAlign: "center", color: "var(--color-text-muted)" }}>No runs yet.</div> : (
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead><tr><th style={th}>Started</th><th style={th}>Finished</th><th style={th}>Status</th><th style={th}>Problems</th><th style={th}>What it did</th></tr></thead>
              <tbody>
                {pageBatches.map(b => {
                  const s = b.details?.summary || {};
                  const inactive = Object.values(s.dormancy || {}).reduce((n, h) => n + (h?.marked_inactive || 0), 0);
                  return (
                    <tr key={b.id}>
                      <td style={td}>{when(b.started_at)}</td>
                      <td style={td}>{when(b.finished_at)}</td>
                      <td style={td}>{BATCH_STATUS[b.status] || b.status}</td>
                      <td style={td}>{b.error_count}</td>
                      <td style={td}>{inactive} marked inactive · {s.copy?.ready_for_verification || 0} copied · {s.verify?.verified || 0} verified · {s.close?.closed || 0} closed</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {batchesPager}
        </div>
      </PageShell>
    </AppShell>
  );
}
