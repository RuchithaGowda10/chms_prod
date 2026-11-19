/** pages/hospital-admin/PaymentLedgerPage.jsx — the Payment Ledger: every payment the hospital took, newest first. Choose the time range, search, narrow it down, read it,
 *  or download it as Excel or PDF. The choices live in the page address, so a link opens the same view; the download uses exactly what is on screen.
 *  Nothing is stored: a file is built when asked for. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { FilterX, Info, Wallet } from "lucide-react";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import apiClient     from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import { useToast }  from "../../hooks/useToast";
import FilterBar     from "../../components/reports/FilterBar";
import ExportMenu    from "../../components/reports/ExportMenu";
import ReportTable   from "../../components/reports/ReportTable";
import { CLEARED, FILTER_DEFS, daysBetween, filtersFromParams, formatCell, rangeLabel, toQuery } from "../../components/reports/reportFormat";
import "../../styles/reports.css";

const LEDGER = "ledger";

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.style.display = "none";
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 4000);
}

function Skeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the ledger">
      <div className="rp-kpis" style={{ "--n": 4 }}>{[0, 1, 2, 3].map((i) => <div key={i} className="rp-kpi"><div className="rp-skel" style={{ height: 12, width: "45%" }} /><div className="rp-skel" style={{ height: 28, width: "70%", marginTop: 12 }} /><div className="rp-skel" style={{ height: 11, width: "55%", marginTop: 12 }} /></div>)}</div>
      <div className="rp-card"><div className="rp-card-body">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="rp-skel" style={{ height: 16, marginBottom: 14, width: `${98 - i * 4}%` }} />)}</div></div>
    </div>
  );
}

export default function PaymentLedgerPage() {
  const { toastApiError, toastError } = useToast();
  const [params, setParams] = useSearchParams();
  const [options, setOptions] = useState(null);                  // the choices the filter bar offers
  const [table, setTable] = useState(null);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState("");                          // "xlsx" | "pdf" while a file is being made

  const applied = useMemo(() => filtersFromParams(params), [params]);
  const query = useMemo(() => toQuery(applied).toString(), [applied]);

  useEffect(() => {
    apiClient.get(API_ENDPOINTS.BILLING.REPORTS)
      .then((res) => setOptions((res.data?.data ?? res.data).options))
      .catch((err) => toastApiError(err, "Could not load the ledger."));
  }, [toastApiError]);

  // read the ledger whenever the time range or a filter changes
  useEffect(() => {
    let live = true;
    setLoading(true); setProblem("");
    apiClient.get(`${API_ENDPOINTS.BILLING.REPORT(LEDGER)}?${query}`)
      .then((res) => { if (live) setTable(res.data?.data ?? res.data); })
      .catch((err) => { if (live) { setTable(null); setProblem(err?.message || "Could not read the ledger."); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [query]);

  const commit = useCallback((next) => setParams(toQuery(next)), [setParams]);
  const update = useCallback((patch) => commit({ ...applied, ...patch }), [commit, applied]);
  const clearAll = () => commit({ ...applied, ...CLEARED });
  const anyFilter = !!applied.q.trim() || String(applied.amount_min).trim() !== "" || String(applied.amount_max).trim() !== "" || FILTER_DEFS.some((d) => (d.single ? applied[d.key] !== "all" : applied[d.key].length > 0));
  const days = daysBetween(applied.date_from, applied.date_to);

  async function download(format) {
    setBusy(format);
    try {
      const res = await apiClient.get(`${API_ENDPOINTS.BILLING.REPORT_EXPORT(LEDGER)}?${query}&file=${format}`, { responseType: "blob" });
      const stamp = (d) => d.replaceAll("-", "");
      saveBlob(res.data, `payment-ledger-${stamp(applied.date_from)}-to-${stamp(applied.date_to)}.${format}`);
    } catch (err) {
      let message = err?.message;
      try { if (err?.data instanceof Blob) message = JSON.parse(await err.data.text())?.message || message; } catch { /* keep the general message */ }
      toastError(message || "Could not make the file.");
    } finally { setBusy(""); }
  }

  if (!options) {
    return <AppShell><PageShell title="Payment Ledger"><div className="rp-page"><Skeleton /></div></PageShell></AppShell>;
  }

  const empty = (
    <div className="rp-empty">
      <Wallet size={34} aria-hidden="true" />
      <h4>{anyFilter ? "No payments match" : "No payments in this time range"}</h4>
      <p>{anyFilter ? "Nothing was taken that fits this search and these filters. Try a wider time range, or remove a filter." : "Try a longer time range, such as This month or Last month."}</p>
      {anyFilter && <button type="button" className="rp-btn" onClick={clearAll}><FilterX size={15} aria-hidden="true" /> Clear filters</button>}
    </div>
  );

  const total = Number(table?.cards?.[0]?.value || 0);
  const cards = table?.cards || [];

  return (
    <AppShell>
      <PageShell title="Payment Ledger">
        <div className="rp-page">
          <p className="rp-sub">Every payment taken, newest first · {rangeLabel(applied.date_from, applied.date_to)} ({days} {days === 1 ? "day" : "days"})</p>

          <FilterBar options={options} filters={applied} update={update} clearAll={clearAll} maxDays={366} />

          {problem && <div role="alert" className="rp-error">{problem}</div>}
          {loading && !table && !problem && <Skeleton />}

          {table && (
            <div style={{ opacity: loading ? 0.5 : 1, transition: "opacity .15s" }}>
              {cards.length > 0 && (
                <div className="rp-kpis" data-n={Math.min(cards.length, 5)} style={{ "--n": Math.min(cards.length, 5) }}>
                  {cards.map((c, i) => (
                    <div key={c.label} className={`rp-kpi${i === 0 ? " rp-kpi--lead" : ""}`}>
                      <div className="rp-kpi-label">{c.label}</div>
                      <div className="rp-kpi-value">{formatCell(c.value, c.kind)}</div>
                      <div className="rp-kpi-hint">
                        {i > 0 && total > 0 && <span className="rp-share">{Math.round((Number(c.value) / total) * 100)}%</span>}
                        {c.hint && <span>{c.hint}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <ReportTable table={table} title="Payments" noun="payment" empty={empty} />

              {table.truncated && (
                <p className="rp-count" style={{ margin: "-8px 2px 18px" }}>
                  Showing the latest {table.truncated.shown} of {table.truncated.total} payments. The total above counts all of them. Narrow the time range, or download the file to get every row.
                </p>
              )}
              {table.notes.length > 0 && (
                <details className="rp-note">
                  <summary><Info size={15} aria-hidden="true" /> How these numbers are counted</summary>
                  <ul>{table.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
                </details>
              )}
            </div>
          )}

          {/* Rule for the whole application: Download sits at the bottom right; any "Add" button sits at the top right. */}
          <div className="rp-foot"><ExportMenu disabled={!table || table.rows.length === 0} busy={busy} onPick={download} /></div>
        </div>
      </PageShell>
    </AppShell>
  );
}
