/** pages/lab/RequestsPage.jsx — the lab's work list. A doctor's order arrives on the visit's bill; once the patient has paid at the front desk, the lab attaches the
 *  report and delivers it, and it appears in the patient's My Reports. */
import { useMemo, useRef, useState } from "react";
import { useListPager } from "../../components/common/PaginationControls";
import { CheckCircle2, CreditCard, FileUp, Search, TestTube2 } from "lucide-react";
import { AppShell } from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import Modal from "../../components/common/Modal";
import { useApi } from "../../hooks/useApi";
import { useToast } from "../../hooks/useToast";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";

// paid, or on an inpatient stay's bill (settled at discharge): the lab may go ahead
const cleared = (r) => r.payment_status === "paid" || r.payment_status === "on_stay";

const TABS = [
  ["pay", "Waiting for payment", (r) => !cleared(r) && r.status !== "completed" && r.status !== "cancelled"],
  ["collect", "To collect", (r) => cleared(r) && r.status === "ordered"],
  ["process", "In process", (r) => cleared(r) && (r.status === "collected" || r.status === "processing")],
  ["done", "Completed", (r) => r.status === "completed"],
  ["all", "All", () => true],
];
const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" }) : "");
const small = { fontSize: "var(--font-size-sm)", padding: "4px 12px" };

const toDataUri = (file) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(file); });

function ReportDialog({ req, onClose, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const [summary, setSummary] = useState(req.report?.result_summary || "");
  const [file, setFile] = useState(null);
  const [items, setItems] = useState(req.report?.items?.length ? req.report.items : []);
  const [busy, setBusy] = useState(false);
  const input = useRef(null);

  const setItem = (i, k, v) => setItems((l) => l.map((x, n) => (n === i ? { ...x, [k]: v } : x)));

  async function send(deliver) {
    setBusy(true);
    try {
      const body = { result_summary: summary, deliver, items: items.filter((i) => i.parameter_name && i.result_value) };
      if (file) body.file_data = await toDataUri(file);
      await apiClient.post(API_ENDPOINTS.LAB.REQUEST_REPORT(req.id), body);
      toastSuccess(deliver ? "Report delivered to the patient." : "Saved as a draft.");
      onDone();
    } catch (e) { toastApiError(e, "Could not save the report."); }
    finally { setBusy(false); }
  }

  const field = { width: "100%", boxSizing: "border-box", padding: "9px 11px", border: "1.5px solid var(--color-border-strong, #b8c2bd)", borderRadius: 10, font: "inherit" };
  return (
    <Modal title={`Report: ${req.test_name}`} subtitle={`${req.patient_name} · ${req.patient_uhid} · ${req.request_number || ""}`} icon={FileUp} width={760} onClose={onClose} busy={busy} closeOnBackdrop={false}>
      <label style={{ fontWeight: 600, fontSize: "var(--font-size-sm)" }}>Report file (PDF or image)</label>
      <div style={{ display: "flex", gap: 10, alignItems: "center", margin: "4px 0 14px", flexWrap: "wrap" }}>
        <input ref={input} type="file" accept="application/pdf,image/png,image/jpeg" hidden onChange={(e) => setFile(e.target.files?.[0] || null)} />
        <button type="button" className="btn-outline" onClick={() => input.current?.click()}>{file ? "Choose another file" : "Choose a file"}</button>
        <span style={{ color: "var(--color-text-muted)" }}>{file ? file.name : req.report?.file_name ? `Already attached: ${req.report.file_name}` : "No file chosen"}</span>
      </div>

      <label style={{ fontWeight: 600, fontSize: "var(--font-size-sm)" }}>Summary (optional)</label>
      <textarea aria-label="Summary (optional)" style={{ ...field, margin: "4px 0 14px" }} rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="e.g. Haemoglobin low; rest within range" />

      <div style={{ display: "flex", alignItems: "center", marginBottom: 6 }}>
        <b style={{ fontSize: "var(--font-size-sm)" }}>Result values (optional)</b>
        <button type="button" className="btn-outline" style={{ ...small, marginLeft: "auto" }} onClick={() => setItems((l) => [...l, { parameter_name: "", result_value: "", unit: "", reference_range: "", is_abnormal: false }])}>+ Add a value</button>
      </div>
      {items.map((it, i) => (
        <div key={i} style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 1.4fr auto auto", gap: 8, marginBottom: 6, alignItems: "center" }}>
          <input aria-label="Parameter" style={field} placeholder="Parameter" value={it.parameter_name} onChange={(e) => setItem(i, "parameter_name", e.target.value)} />
          <input aria-label="Value" style={field} placeholder="Value" value={it.result_value} onChange={(e) => setItem(i, "result_value", e.target.value)} />
          <input aria-label="Unit" style={field} placeholder="Unit" value={it.unit} onChange={(e) => setItem(i, "unit", e.target.value)} />
          <input aria-label="Reference range" style={field} placeholder="Reference range" value={it.reference_range} onChange={(e) => setItem(i, "reference_range", e.target.value)} />
          <label style={{ display: "inline-flex", gap: 4, alignItems: "center", fontSize: "var(--font-size-sm)" }}><input type="checkbox" checked={it.is_abnormal} onChange={(e) => setItem(i, "is_abnormal", e.target.checked)} /> Abnormal</label>
          <button type="button" className="btn-outline" style={small} onClick={() => setItems((l) => l.filter((_, n) => n !== i))} aria-label="Remove this value">✕</button>
        </div>
      ))}

      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 16, flexWrap: "wrap" }}>
        <button type="button" className="btn-outline" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn-outline" onClick={() => send(false)} disabled={busy}>Save as draft</button>
        <button type="button" className="btn-primary" onClick={() => send(true)} disabled={busy || (!file && !req.report?.file_name)}>{busy ? "Saving…" : "Deliver to the patient"}</button>
      </div>
      <p style={{ color: "var(--color-text-muted)", fontSize: "var(--font-size-sm)", margin: "10px 0 0" }}>Delivering puts the report in the patient&apos;s My Reports. A file is needed to deliver.</p>
    </Modal>
  );
}

export default function RequestsPage() {
  const { toastSuccess, toastApiError } = useToast();
  const { data, isLoading, refetch } = useApi(API_ENDPOINTS.LAB.REQUESTS, { params: { page_size: 200 } });
  const [tab, setTab] = useState("pay");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(null);
  const [f, setF] = useState({ test: "", sample: "", urgency: "", days: "" });
  const setFilter = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const filtering = Boolean(q.trim() || f.test || f.sample || f.urgency || f.days);

  const allRows = useMemo(() => data?.results || [], [data]);
  const tests = useMemo(() => [...new Set(allRows.map((r) => r.test_name).filter(Boolean))].sort(), [allRows]);
  const samples = useMemo(() => [...new Set(allRows.map((r) => r.test_sample_type).filter(Boolean))].sort(), [allRows]);
  // the same filters apply on every tab, and the tab counts follow them
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const since = f.days ? (f.days === "today" ? new Date().setHours(0, 0, 0, 0) : Date.now() - Number(f.days) * 86400000) : 0;
    return allRows.filter((r) => (!f.test || r.test_name === f.test) && (!f.sample || r.test_sample_type === f.sample) && (!f.urgency || r.urgency === f.urgency)
      && (!since || new Date(r.ordered_at).getTime() >= since)
      && (!needle || [r.patient_name, r.patient_uhid, r.test_name, r.request_number].some((x) => (x || "").toLowerCase().includes(needle))));
  }, [allRows, q, f]);
  const shown = useMemo(() => rows.filter(TABS.find(([id]) => id === tab)[2]), [rows, tab]);
  const [pageRows, pager] = useListPager(shown, 10, "lab requests");
  const clearFilters = () => { setQ(""); setF({ test: "", sample: "", urgency: "", days: "" }); };

  async function setStatus(r, status) {
    try { await apiClient.patch(API_ENDPOINTS.LAB.REQUEST_STATUS(r.id), { status }); toastSuccess("Updated."); refetch(); }
    catch (e) { toastApiError(e, "Could not update the request."); }
  }

  const pay = (r) => cleared(r)
    ? <span className="badge badge--success" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}><CheckCircle2 size={12} /> {r.payment_status === "on_stay" ? "Inpatient" : "Paid"}</span>
    : <span className="badge badge--warning" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}><CreditCard size={12} /> {r.payment_status === "not_billed" ? "Not billed" : "Pending"}</span>;

  return (
    <AppShell>
      <PageShell title="Lab requests" description="Tests doctors have ordered, from payment to sample collection to the finished report. Work through the tabs from left to right.">
        <div className="app-tabs" role="tablist" aria-label="Lab requests">
          {TABS.map(([id, label, test]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className="app-tab" onClick={() => setTab(id)}>{label} <span style={{ opacity: 0.7 }}>{rows.filter(test).length}</span></button>
          ))}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, border: "1px solid var(--color-border)", borderRadius: 10, padding: "9px 12px", background: "var(--color-surface, #fff)", width: 340, maxWidth: "100%" }}>
            <Search size={15} color="var(--color-text-muted)" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by patient, UHID, test or request number" aria-label="Search requests" style={{ border: "none", outline: "none", flex: 1, background: "transparent", font: "inherit" }} />
          </div>
          {[
            ["test", "Test", tests.map((t) => [t, t])],
            ["sample", "Sample", samples.map((s) => [s, s[0].toUpperCase() + s.slice(1)])],
            ["urgency", "Urgency", [["urgent", "Urgent"], ["routine", "Routine"]]],
            ["days", "Ordered", [["today", "Today"], ["7", "Last 7 days"], ["30", "Last 30 days"]]],
          ].map(([key, label, options]) => (
            <select key={key} value={f[key]} onChange={setFilter(key)} aria-label={`Filter by ${label.toLowerCase()}`}
              style={{ padding: "9px 12px", border: "1px solid var(--color-border)", borderRadius: 10, background: "var(--color-surface, #fff)", font: "inherit", color: f[key] ? "var(--color-text)" : "var(--color-text-muted)" }}>
              <option value="">{label}: all</option>
              {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          ))}
          {filtering && <button type="button" className="btn-outline" style={small} onClick={clearFilters}>Clear filters</button>}
        </div>

        <div className="card" style={{ padding: 0, overflow: "hidden" }}>
          {isLoading ? <div style={{ padding: 40, textAlign: "center", color: "var(--color-text-muted)" }}>Loading…</div>
            : shown.length === 0 ? <div style={{ padding: 40, textAlign: "center", color: "var(--color-text-muted)" }}>
              Nothing here.{filtering && allRows.length > 0 && <div style={{ marginTop: 6, fontSize: "var(--font-size-sm)" }}>No request matches these filters. <button type="button" className="btn-outline" style={small} onClick={clearFilters}>Clear filters</button></div>}{allRows.length === 0 &&<div style={{ marginTop: 6, fontSize: "var(--font-size-sm)" }}>A request appears when a test from the <b>Test catalogue</b> is put on a patient&apos;s bill. If a billed service is missing, add it to the Test Catalogue first.</div>}
            </div> : (
            <table className="data-table">
              <thead><tr><th>Request</th><th>Patient</th><th>Test</th><th>Ordered</th><th>Payment</th><th>Status</th><th style={{ width: 260 }}>Action</th></tr></thead>
              <tbody>
                {pageRows.map((r) => (
                  <tr key={r.id}>
                    <td style={{ fontWeight: 600 }}>{r.request_number || r.id}{r.urgency === "urgent" && <span className="badge badge--danger" style={{ marginLeft: 6 }}>Urgent</span>}</td>
                    <td>{r.patient_name}<div style={{ fontSize: "var(--font-size-xs)", color: "var(--color-text-muted)" }}>{r.patient_uhid}{r.patient_age != null ? ` · ${r.patient_age}y` : ""}</div></td>
                    <td>{r.test_name}<div style={{ fontSize: "var(--font-size-xs)", color: "var(--color-text-muted)", textTransform: "capitalize" }}>{r.test_sample_type}{r.clinical_notes ? ` · ${r.clinical_notes}` : ""}</div></td>
                    <td style={{ fontSize: "var(--font-size-sm)" }}>{when(r.ordered_at)}</td>
                    <td>{pay(r)}{r.invoice_number && <div style={{ fontSize: "var(--font-size-xs)", color: "var(--color-text-muted)" }}>{r.invoice_number}</div>}</td>
                    <td style={{ textTransform: "capitalize" }}>{r.status}</td>
                    <td>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {r.status === "ordered" && <button className="btn-outline" style={small} onClick={() => setStatus(r, "collected")} title="Sample taken"><TestTube2 size={13} /> Collected</button>}
                        {r.status === "collected" && <button className="btn-outline" style={small} onClick={() => setStatus(r, "processing")}>Start processing</button>}
                        {r.status !== "completed" && r.status !== "cancelled" && (
                          <button className="btn-primary" style={small} disabled={!cleared(r)} onClick={() => setOpen(r)}
                            title={!cleared(r) ? "The patient has not paid yet. Ask them to pay at the front desk." : ""}>Attach report</button>
                        )}
                        {r.status === "completed" && r.report?.file_data && <a className="btn-outline" style={{ ...small, textDecoration: "none" }} href={r.report.file_data} target="_blank" rel="noreferrer">View report</a>}
                        {r.status !== "completed" && r.status !== "cancelled" && <button className="btn-outline" style={{ ...small, color: "var(--color-danger)" }} onClick={() => setStatus(r, "cancelled")}>Cancel</button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!isLoading && pager}
        </div>
        {open && <ReportDialog req={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); refetch(); }} />}
      </PageShell>
    </AppShell>
  );
}
