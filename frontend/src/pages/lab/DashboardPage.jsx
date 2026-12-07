/** pages/lab/DashboardPage.jsx — what the lab has to do today: tests waiting for payment, samples to collect, samples in process, and reports delivered. */
import { Link } from "react-router-dom";
import { CheckCircle2, CreditCard, FlaskConical, TestTube2 } from "lucide-react";
import { AppShell } from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import { useApi } from "../../hooks/useApi";
import API_ENDPOINTS from "../../config/api.config";
import ROUTES from "../../config/routes.config";

function Stat({ icon: Icon, label, value, tone, to }) {
  return (
    <Link to={to} className="card" style={{ padding: "16px 18px", display: "flex", gap: 14, alignItems: "center", textDecoration: "none", color: "inherit" }}>
      <span style={{ width: 44, height: 44, borderRadius: 12, display: "inline-flex", alignItems: "center", justifyContent: "center", background: `${tone}22`, color: tone }}><Icon size={22} /></span>
      <div><div style={{ fontSize: 26, fontWeight: 700, lineHeight: 1.1 }}>{value}</div><div style={{ color: "var(--color-text-secondary)", fontSize: "var(--font-size-sm)" }}>{label}</div></div>
    </Link>
  );
}

export default function DashboardPage() {
  const { data, isLoading } = useApi(API_ENDPOINTS.LAB.REQUESTS, { params: { page_size: 200 } });
  const rows = data?.results || [];
  const count = (f) => rows.filter(f).length;
  const open = (r) => r.status !== "completed" && r.status !== "cancelled";
  const today = new Date().toDateString();

  return (
    <AppShell>
      <PageShell title="Laboratory" description="Today's lab work at a glance. Select a number to open that list.">
        {isLoading ? <div style={{ color: "var(--color-text-muted)" }}>Loading…</div> : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 14 }}>
            <Stat icon={CreditCard} tone="#b45309" label="Waiting for payment" value={count((r) => open(r) && r.payment_status !== "paid" && r.payment_status !== "on_stay")} to={ROUTES.LAB.REQUESTS} />
            <Stat icon={TestTube2} tone="#0ea5e9" label="Samples to collect" value={count((r) => r.status === "ordered")} to={ROUTES.LAB.REQUESTS} />
            <Stat icon={FlaskConical} tone="#7c3aed" label="In process" value={count((r) => r.status === "collected" || r.status === "processing")} to={ROUTES.LAB.REQUESTS} />
            <Stat icon={CheckCircle2} tone="#16a34a" label="Delivered today" value={count((r) => r.status === "completed" && r.report?.delivered_at && new Date(r.report.delivered_at).toDateString() === today)} to={ROUTES.LAB.REPORTS} />
          </div>
        )}
        <p style={{ marginTop: 18, color: "var(--color-text-muted)", maxWidth: "70ch" }}>
          A report can be attached once the patient has paid the bill at the front desk. Tests waiting for payment show a pending mark until then.
        </p>
      </PageShell>
    </AppShell>
  );
}
