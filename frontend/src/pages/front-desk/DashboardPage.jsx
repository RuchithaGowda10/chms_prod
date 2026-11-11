/** pages/front-desk/DashboardPage.jsx — the Front Desk Overview: today's numbers, the three ways to start an arrival, and the latest arrivals. */
import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { RefreshCw, UserRoundPlus, Search, CalendarPlus, Siren, ArrowRight } from "lucide-react";
import FrontDeskHeader from "../../components/front-desk/FrontDeskHeader";
import { AppShell }    from "../../components/layout/AppShell";
import { PageShell }   from "../../components/common/PageShell";
import { useApi }      from "../../hooks/useApi";
import API_ENDPOINTS   from "../../config/api.config";
import { ROUTES }      from "../../config/routes.config";
import { todayLocal }  from "../../utils/dates";
import "../../styles/arrival.css";

const TODAY = todayLocal();
const rupees = (v) => `₹${Number(v || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false }) : "—");

// Where a visit stands, in the words the desk uses.
function stage(appt, bills) {
  const due = bills.reduce((s, b) => s + Math.max(0, Number(b.total_amount) - Number(b.paid_amount)), 0);
  if (appt.status === "cancelled" || appt.status === "no_show") return { label: appt.status === "no_show" ? "No Show" : "Cancelled", cls: "neutral" };
  if (appt.status === "done") return { label: "Completed", cls: "neutral" };
  if (appt.status === "in_progress") return { label: "In Progress", cls: "ok" };
  if (due > 0.004) return { label: "Payment due", cls: "warn" };
  if (appt.status === "vitals_done") return { label: "Vitals Done", cls: "ok" };
  if (appt.status === "waiting") return { label: "Waiting", cls: "ok" };
  return { label: "Scheduled", cls: "info" };
}

function Stat({ label, value, note, noteTone }) {
  const tone = { warn: "var(--color-warning)", bad: "var(--color-error)", ok: "var(--color-success)" }[noteTone] || "var(--color-text-muted)";
  return (
    <div className="fdc-stat-card">
      <div className="fdc-stat-label">{label}</div>
      <div className="fdc-stat-value">{value}</div>
      {note && <div style={{ fontSize: 12, fontWeight: 650, color: tone, marginTop: 4 }}>{note}</div>}
    </div>
  );
}

export default function FrontDeskDashboard() {
  const navigate = useNavigate();
  const { data: apptData, isLoading, refetch: refetchAppts } = useApi(API_ENDPOINTS.OPD.APPOINTMENTS, { params: { date: TODAY, page_size: 100 }, pollMs: 15000 });
  const { data: invData, refetch: refetchInvoices } = useApi(API_ENDPOINTS.BILLING.INVOICES, { params: { page_size: 100 } });
  const appointments = useMemo(() => apptData?.results || apptData || [], [apptData]);
  const invoices = useMemo(() => invData?.results || [], [invData]);

  const view = useMemo(() => {
    const live = appointments.filter(a => a.status !== "cancelled" && a.status !== "no_show");
    const byVisit = {};
    invoices.forEach(inv => { if (inv.appointment_id && inv.status !== "cancelled") (byVisit[inv.appointment_id] = byVisit[inv.appointment_id] || []).push(inv); });
    const open = invoices.filter(inv => inv.status !== "cancelled" && Number(inv.total_amount) - Number(inv.paid_amount) > 0.004);
    const rows = [...appointments].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))).slice(0, 8)
      .map(a => ({ a, bills: byVisit[a.appointment_id] || [] }));
    return {
      arrivals: live.length,
      waiting: live.filter(a => ["waiting", "vitals_done"].includes(a.status)).length,
      awaitingVitals: live.filter(a => a.status === "waiting").length,
      scheduled: live.filter(a => a.status === "scheduled").length,
      booked: appointments.filter(a => a.status !== "cancelled").length,
      pendingAmount: open.reduce((s, inv) => s + Number(inv.total_amount) - Number(inv.paid_amount), 0),
      pendingCount: open.length,
      rows,
    };
  }, [appointments, invoices]);

  const tiles = [
    { icon: UserRoundPlus, title: "New patient", sub: "Register a first-time visitor", go: () => navigate(ROUTES.FRONT_DESK.ARRIVAL) },
    { icon: Search, title: "Existing patient", sub: "Find a returning patient", go: () => navigate(ROUTES.FRONT_DESK.ARRIVAL) },
    { icon: CalendarPlus, title: "Appointments", sub: "Check in a scheduled patient", go: () => navigate(`${ROUTES.FRONT_DESK.OPD}?tab=book`) },
  ];

  return (
    <AppShell>
      <PageShell title="">
        <FrontDeskHeader
          title="Overview"
          subtitle={`${new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · Patient arrival and daily operations`}
          actions={<>
            <button className="fdc-quick-action-btn" onClick={() => { refetchAppts(); refetchInvoices(); }}><RefreshCw size={15} aria-hidden="true" /> Refresh</button>
            <button className="fdc-quick-action-btn" onClick={() => navigate(ROUTES.FRONT_DESK.TRIAGE)}><Siren size={15} aria-hidden="true" /> Emergency</button>
          </>} />

        <div className="arv-wrap">
          <div className="fdc-stat-grid">
            <Stat label="Today's arrivals" value={isLoading ? "—" : view.arrivals} />
            <Stat label="Waiting patients" value={isLoading ? "—" : view.waiting} note={view.awaitingVitals ? `${view.awaitingVitals} awaiting vitals` : undefined} noteTone="warn" />
            <Stat label="Appointments" value={isLoading ? "—" : view.booked} note={view.scheduled ? `${view.scheduled} yet to arrive` : undefined} noteTone="ok" />
            <Stat label="Pending payments" value={rupees(view.pendingAmount)} note={view.pendingCount ? `${view.pendingCount} ${view.pendingCount === 1 ? "invoice" : "invoices"}` : undefined} noteTone="bad" />
          </div>

          <section className="arv-card" aria-labelledby="ov-start-h">
            <h2 id="ov-start-h">Start patient arrival</h2>
            <p className="arv-sub">Choose the right path; the system will guide the next steps.</p>
            <div className="arv-tiles">
              {tiles.map(t => {
                const Icon = t.icon;
                return (
                  <button key={t.title} type="button" className="arv-tile" onClick={t.go}>
                    <span className="arv-tile-icon" aria-hidden="true"><Icon size={20} /></span>
                    <span><b>{t.title}</b><span>{t.sub}</span></span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="arv-card" aria-labelledby="ov-recent-h">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
              <div>
                <h2 id="ov-recent-h">Recent arrivals</h2>
                <p className="arv-sub">Live status of today's front-desk workflow</p>
              </div>
              <button type="button" className="arv-link" onClick={() => navigate(`${ROUTES.FRONT_DESK.OPD}?tab=queue`)} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>Open the queue <ArrowRight size={13} aria-hidden="true" /></button>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table className="arv-recent">
                <thead>
                  <tr><th scope="col">Patient</th><th scope="col">Visit / doctor</th><th scope="col" className="arv-recent-hide">Arrived</th><th scope="col">Payment</th><th scope="col">Status</th></tr>
                </thead>
                <tbody>
                  {isLoading && <tr><td colSpan={5} style={{ color: "var(--color-text-muted)" }}>Loading today's arrivals…</td></tr>}
                  {!isLoading && view.rows.length === 0 && (
                    <tr><td colSpan={5} style={{ textAlign: "center", padding: "28px 10px", color: "var(--color-text-muted)" }}>
                      No arrivals yet today. <button type="button" className="arv-link" onClick={() => navigate(ROUTES.FRONT_DESK.ARRIVAL)}>Start the first one</button>
                    </td></tr>
                  )}
                  {view.rows.map(({ a, bills }) => {
                    const st = stage(a, bills);
                    const total = bills.reduce((s, b) => s + Number(b.total_amount), 0), paid = bills.reduce((s, b) => s + Number(b.paid_amount), 0);
                    const pay = !bills.length ? "Not billed" : total - paid > 0.004 ? `${rupees(total - paid)} due` : `${rupees(paid)} paid`;
                    return (
                      <tr key={a.appointment_id}>
                        <td><b>{a.patient_name}</b></td>
                        <td style={{ color: "var(--color-text-secondary)" }}>{[a.department_name, a.doctor_name ? `Dr. ${a.doctor_name.replace(/^Dr\.?\s+/i, "")}` : ""].filter(Boolean).join(" · ")}</td>
                        <td className="arv-recent-hide">{timeOf(a.created_at)}</td>
                        <td>{pay}</td>
                        <td><span className={`arv-pill ${st.cls}`}>{st.label}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </PageShell>
    </AppShell>
  );
}
