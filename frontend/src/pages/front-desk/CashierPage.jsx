/** pages/front-desk/CashierPage.jsx — the cashier's shift (open, close with the counted cash) and the day-end report. */
import { useState, useEffect, useCallback } from "react";
import FrontDeskHeader from "../../components/front-desk/FrontDeskHeader";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import apiClient     from "../../services/api.client";
import { useToast }  from "../../hooks/useToast";
import API_ENDPOINTS from "../../config/api.config";
import { Wallet, CalendarDays } from "lucide-react";
import { editorInputStyle as inputStyle } from "../../styles/formStyles";

const money = (v) => `₹${Number(v || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const today = () => new Date().toISOString().slice(0, 10);
const labelStyle = { display: "block", fontSize: 12, fontWeight: 600, marginBottom: 6, color: "var(--color-text-secondary)" };
const thStyle = { padding: "9px 14px", fontSize: 11.5, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--color-text-muted)", background: "var(--color-table-header)", textAlign: "left", whiteSpace: "nowrap" };
const tdStyle = { padding: "10px 14px", fontSize: 13.5, borderTop: "1px solid var(--color-border)" };
const num = { textAlign: "right", fontVariantNumeric: "tabular-nums" };

function Card({ icon: Icon, title, subtitle, children, right }) {
  return (
    <section className="card" style={{ padding: 0, marginBottom: 20, overflow: "hidden" }}>
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", padding: "16px 20px", borderBottom: "1px solid var(--color-border)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ width: 34, height: 34, borderRadius: 10, background: "var(--color-primary-light)", color: "var(--color-primary)", display: "grid", placeItems: "center" }}><Icon size={17} /></span>
          <div>
            <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 650 }}>{title}</h2>
            {subtitle && <div style={{ fontSize: 12.5, color: "var(--color-text-muted)", marginTop: 2 }}>{subtitle}</div>}
          </div>
        </div>
        {right}
      </header>
      <div style={{ padding: 20 }}>{children}</div>
    </section>
  );
}

function ShiftCard() {
  const { toastSuccess, toastApiError } = useToast();
  const [shift, setShift] = useState(undefined);       // undefined: loading, null: none open
  const [opening, setOpening] = useState("");
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [closed, setClosed] = useState(null);

  const load = useCallback(() => {
    apiClient.get(API_ENDPOINTS.BILLING.SHIFT_CURRENT).then(r => setShift(r.data?.data || null)).catch(() => setShift(null));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function open() {
    setBusy(true);
    try {
      await apiClient.post(API_ENDPOINTS.BILLING.SHIFT_OPEN, { opening_cash: Number(opening) || 0 });
      toastSuccess("Shift opened.");
      setOpening(""); setClosed(null); load();
    } catch (err) { toastApiError(err, "Could not open the shift."); } finally { setBusy(false); }
  }

  async function close() {
    if (counted === "" || Number(counted) < 0) { toastApiError({ message: "Enter the cash you counted." }, "Count the cash first."); return; }
    setBusy(true);
    try {
      const { data } = await apiClient.post(API_ENDPOINTS.BILLING.SHIFT_CLOSE, { counted_cash: Number(counted), note });
      setClosed(data.data);
      toastSuccess("Shift closed.");
      setCounted(""); setNote(""); load();
    } catch (err) { toastApiError(err, "Could not close the shift."); } finally { setBusy(false); }
  }

  const diff = closed ? Number(closed.difference) : null;
  return (
    <Card icon={Wallet} title="My shift" subtitle="Cash payments belong to the shift that is open when they are taken.">
      {shift === undefined && <div style={{ fontSize: 13, color: "var(--color-text-muted)" }}>Loading…</div>}

      {shift === null && (
        <div style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div>
            <label style={labelStyle} htmlFor="open-cash">Cash in the drawer to start</label>
            <input id="open-cash" style={{ ...inputStyle, width: 180 }} type="number" min="0" step="0.01" placeholder="0.00" value={opening} onChange={e => setOpening(e.target.value)} />
          </div>
          <button className="btn-primary" disabled={busy} onClick={open} style={{ fontSize: 13, padding: "9px 18px" }}>{busy ? "Opening…" : "Open my shift"}</button>
        </div>
      )}

      {shift && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12, marginBottom: 18 }}>
            {[["Opened", new Date(shift.opened_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })], ["Opening cash", money(shift.opening_cash)],
              ["Cash taken, less refunds", money(shift.cash_taken)], ["Cash it should hold", money(shift.expected_cash)]].map(([k, v]) => (
              <div key={k} style={{ border: "1px solid var(--color-border)", borderRadius: 12, padding: "12px 14px" }}>
                <div style={{ fontSize: 11.5, color: "var(--color-text-muted)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em" }}>{k}</div>
                <div style={{ fontSize: 17, fontWeight: 700, marginTop: 4 }}>{v}</div>
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
            <div>
              <label style={labelStyle} htmlFor="counted-cash">Cash you counted</label>
              <input id="counted-cash" style={{ ...inputStyle, width: 180 }} type="number" min="0" step="0.01" value={counted} onChange={e => setCounted(e.target.value)} />
            </div>
            <div style={{ flex: "1 1 220px" }}>
              <label style={labelStyle} htmlFor="shift-note">Note (optional)</label>
              <input id="shift-note" style={{ ...inputStyle, width: "100%" }} maxLength={200} value={note} onChange={e => setNote(e.target.value)} />
            </div>
            <button className="btn-primary" disabled={busy} onClick={close} style={{ fontSize: 13, padding: "9px 18px" }}>{busy ? "Closing…" : "Close my shift"}</button>
          </div>
        </>
      )}

      {closed && (
        <div style={{ marginTop: 16, padding: "12px 14px", borderRadius: 10, background: diff === 0 ? "var(--color-success-light)" : "var(--color-warning-light)", fontSize: 13.5 }}>
          Shift closed. It should have held <strong>{money(closed.expected_cash)}</strong>; you counted <strong>{money(closed.counted_cash)}</strong>.{" "}
          {diff === 0 ? "No difference." : diff < 0 ? <strong>Short by {money(Math.abs(diff))}.</strong> : <strong>Over by {money(diff)}.</strong>}
        </div>
      )}
    </Card>
  );
}

function DayEndReport() {
  const { toastApiError } = useToast();
  const [day, setDay] = useState(today());
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true);
    apiClient.get(API_ENDPOINTS.BILLING.DAY_END_REPORT, { params: { date: day } })
      .then(r => setReport(r.data?.data || null))
      .catch(err => { setReport(null); toastApiError(err, "Could not load the report."); })
      .finally(() => setLoading(false));
  }, [day, toastApiError]);
  useEffect(() => { load(); }, [load]);

  return (
    <Card icon={CalendarDays} title="Day-end report" subtitle="What was collected, refunded and taken as advance, by cashier and payment mode."
      right={<input aria-label="Report date" type="date" style={inputStyle} value={day} max={today()} onChange={e => setDay(e.target.value)} />}>
      {loading && <div style={{ fontSize: 13, color: "var(--color-text-muted)" }}>Loading…</div>}
      {!loading && report && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, marginBottom: 18 }}>
            {[["Collected", report.totals.collected], ["Refunded", report.totals.refunded], ["Taken as advance", report.totals.advances], ["Net", report.totals.net]].map(([k, v]) => (
              <div key={k} style={{ border: "1px solid var(--color-border)", borderRadius: 12, padding: "12px 14px" }}>
                <div style={{ fontSize: 11.5, color: "var(--color-text-muted)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em" }}>{k}</div>
                <div style={{ fontSize: 17, fontWeight: 700, marginTop: 4 }}>{money(v)}</div>
              </div>
            ))}
          </div>

          <div style={{ overflowX: "auto", marginBottom: 18 }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 560 }}>
              <thead><tr><th style={thStyle}>Cashier</th><th style={thStyle}>Mode</th><th style={{ ...thStyle, textAlign: "right" }}>Collected</th><th style={{ ...thStyle, textAlign: "right" }}>Refunded</th><th style={{ ...thStyle, textAlign: "right" }}>Net</th></tr></thead>
              <tbody>
                {report.lines.map((l, i) => (
                  <tr key={i}><td style={tdStyle}>{l.cashier || "—"}</td><td style={tdStyle}>{l.payment_mode}</td><td style={{ ...tdStyle, ...num }}>{money(l.collected)}</td><td style={{ ...tdStyle, ...num }}>{money(l.refunded)}</td><td style={{ ...tdStyle, ...num, fontWeight: 600 }}>{money(l.net)}</td></tr>
                ))}
                {report.lines.length === 0 && <tr><td colSpan={5} style={{ ...tdStyle, textAlign: "center", color: "var(--color-text-muted)" }}>No money moved on this day.</td></tr>}
              </tbody>
            </table>
          </div>

          <div style={{ fontSize: 13.5, marginBottom: 18 }}>
            <strong>Bills made this day and still unpaid:</strong> {report.unpaid_bills.count} ({money(report.unpaid_bills.amount)} due)
          </div>

          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--color-text-muted)", marginBottom: 8, textTransform: "uppercase", letterSpacing: "0.05em" }}>Shifts</div>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 620 }}>
              <thead><tr><th style={thStyle}>Cashier</th><th style={thStyle}>Status</th><th style={{ ...thStyle, textAlign: "right" }}>Should hold</th><th style={{ ...thStyle, textAlign: "right" }}>Counted</th><th style={{ ...thStyle, textAlign: "right" }}>Difference</th></tr></thead>
              <tbody>
                {report.shifts.map(s => {
                  const d = s.difference === null ? null : Number(s.difference);
                  return (
                    <tr key={s.shift_id}>
                      <td style={tdStyle}>{s.cashier}</td>
                      <td style={tdStyle}><span className={`badge ${s.status === "OP" ? "badge--warning" : "badge--neutral"}`}>{s.status === "OP" ? "Open" : "Closed"}</span></td>
                      <td style={{ ...tdStyle, ...num }}>{money(s.expected_cash)}</td>
                      <td style={{ ...tdStyle, ...num }}>{s.counted_cash === null ? "—" : money(s.counted_cash)}</td>
                      <td style={{ ...tdStyle, ...num, fontWeight: 600, color: d === null ? "inherit" : d === 0 ? "var(--color-success)" : "var(--color-error)" }}>{d === null ? "—" : d === 0 ? "None" : `${d < 0 ? "−" : "+"}${money(Math.abs(d))}`}</td>
                    </tr>
                  );
                })}
                {report.shifts.length === 0 && <tr><td colSpan={5} style={{ ...tdStyle, textAlign: "center", color: "var(--color-text-muted)" }}>No shifts this day.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

export default function CashierPage() {
  return (
    <AppShell>
      <PageShell title="">
        <FrontDeskHeader title="Cashier" subtitle="Open and close your shift, and see the day's takings." />
        <ShiftCard />
        <DayEndReport />
      </PageShell>
    </AppShell>
  );
}
