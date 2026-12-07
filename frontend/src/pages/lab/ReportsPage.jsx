/** pages/lab/ReportsPage.jsx — the reports the lab has delivered to patients. */
import { AppShell } from "../../components/layout/AppShell";
import { useListPager } from "../../components/common/PaginationControls";
import { PageShell } from "../../components/common/PageShell";
import { useApi } from "../../hooks/useApi";
import API_ENDPOINTS from "../../config/api.config";

const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");

export default function ReportsPage() {
  const { data, isLoading } = useApi(API_ENDPOINTS.LAB.REQUESTS, { params: { status: "completed", page_size: 200 } });
  const rows = (data?.results || []).filter((r) => r.report);
  const [pageRows, pager] = useListPager(rows, 10, "reports");

  return (
    <AppShell>
      <PageShell title="Delivered reports" description="Lab reports already sent to patients and their doctors.">
        <div className="card" style={{ padding: 0, overflow: "hidden" }}>
          {isLoading ? <div style={{ padding: 40, textAlign: "center", color: "var(--color-text-muted)" }}>Loading…</div>
            : rows.length === 0 ? <div style={{ padding: 40, textAlign: "center", color: "var(--color-text-muted)" }}>No reports delivered yet.</div> : (
            <table className="data-table">
              <thead><tr><th>Report</th><th>Patient</th><th>Test</th><th>Delivered</th><th>Summary</th><th /></tr></thead>
              <tbody>
                {pageRows.map((r) => (
                  <tr key={r.id}>
                    <td style={{ fontWeight: 600 }}>{r.report.report_number}</td>
                    <td>{r.patient_name}<div style={{ fontSize: "var(--font-size-xs)", color: "var(--color-text-muted)" }}>{r.patient_uhid}</div></td>
                    <td>{r.test_name}</td>
                    <td style={{ fontSize: "var(--font-size-sm)" }}>{when(r.report.delivered_at)}</td>
                    <td style={{ maxWidth: 320, color: "var(--color-text-secondary)", fontSize: "var(--font-size-sm)" }}>{r.report.result_summary || "—"}</td>
                    <td>{r.report.file_data && <a className="btn-outline" style={{ fontSize: "var(--font-size-sm)", padding: "4px 12px", textDecoration: "none" }} href={r.report.file_data} target="_blank" rel="noreferrer">View</a>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!isLoading && pager}
        </div>
      </PageShell>
    </AppShell>
  );
}
