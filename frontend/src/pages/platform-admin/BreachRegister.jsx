/** pages/platform-admin/BreachRegister.jsx — the register of personal data breaches (DPDP Act section 8(6)): record one, track when the Data Protection Board and the
 *  affected patients were told, and get drafts of both messages. */
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Copy, FileText, Plus } from "lucide-react";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import { useToast } from "../../hooks/useToast";
import Modal from "../../components/common/Modal";
import DpdpRef from "../../components/common/DpdpRef";

const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const localInput = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const label = { display: "block", fontSize: "var(--font-size-sm)", fontWeight: 600, margin: "12px 0 4px" };
const input = { width: "100%", boxSizing: "border-box", padding: "10px 12px", border: "1.5px solid var(--color-border-strong, #b8c2bd)", borderRadius: 10, font: "inherit", background: "var(--color-surface, #fff)" };

function NewBreach({ onClose, onSaved }) {
  const { toastSuccess, toastApiError } = useToast();
  const [f, setF] = useState({ title: "", description: "", data_involved: "", patients_affected: "", discovered_at: localInput() });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => { setF((x) => ({ ...x, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: "" })); };

  async function save(e) {
    e.preventDefault();
    setSaving(true); setErrors({});
    try {
      await apiClient.post(API_ENDPOINTS.PLATFORM.BREACHES, { ...f, discovered_at: new Date(f.discovered_at).toISOString() });
      toastSuccess("Recorded. The Board must be told without delay.");
      onSaved();
    } catch (err) { if (err?.errors) setErrors(err.errors); toastApiError(err, "Could not save."); }
    finally { setSaving(false); }
  }
  const err = (k) => errors[k] && <div style={{ color: "var(--color-danger)", fontSize: "var(--font-size-sm)", marginTop: 3 }}>{errors[k]}</div>;

  return (
    <Modal title="Record a personal data breach" subtitle="Section 8(6): the Board and each affected patient must be told" icon={AlertTriangle} width={640} onClose={onClose} busy={saving} closeOnBackdrop={false}>
      <form onSubmit={save}>
        <label style={{ ...label, marginTop: 0 }} htmlFor="b-title">Short title</label>
        <input id="b-title" style={input} value={f.title} onChange={set("title")} maxLength={150} required placeholder="e.g. Reports link sent to the wrong patients" />{err("title")}
        <label style={label} htmlFor="b-desc">What happened, how it was found, what was done about it</label>
        <textarea id="b-desc" style={input} rows={4} value={f.description} onChange={set("description")} maxLength={4000} required />{err("description")}
        <label style={label} htmlFor="b-data">Kinds of personal data involved</label>
        <input id="b-data" style={input} value={f.data_involved} onChange={set("data_involved")} maxLength={2000} placeholder="e.g. names, mobile numbers, lab reports" />{err("data_involved")}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
          <div><label style={label} htmlFor="b-when">When it was discovered</label><input id="b-when" type="datetime-local" style={input} value={f.discovered_at} onChange={set("discovered_at")} required />{err("discovered_at")}</div>
          <div><label style={label} htmlFor="b-n">Patients affected (if known)</label><input id="b-n" type="number" min="0" style={input} value={f.patients_affected} onChange={set("patients_affected")} />{err("patients_affected")}</div>
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 18 }}>
          <button type="button" className="btn-outline" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? "Saving…" : "Record breach"}</button>
        </div>
      </form>
    </Modal>
  );
}

function Drafts({ breach, onClose }) {
  const { toastSuccess, toastApiError } = useToast();
  const [d, setD] = useState(null);
  useEffect(() => { apiClient.get(API_ENDPOINTS.PLATFORM.BREACH_DRAFTS(breach.id)).then(({ data }) => setD(data?.data)).catch((e) => toastApiError(e, "Could not load the drafts.")); }, [breach.id, toastApiError]);
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); toastSuccess("Copied."); } catch { toastApiError(null, "Could not copy: select the text and copy it."); } };
  const box = (title, text) => (
    <div style={{ marginBottom: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}><b>{title}</b><span style={{ flex: 1 }} /><button type="button" className="btn-outline" style={{ padding: "3px 10px", fontSize: "var(--font-size-sm)", display: "inline-flex", gap: 5, alignItems: "center" }} onClick={() => copy(text)}><Copy size={13} /> Copy</button></div>
      <pre style={{ margin: 0, whiteSpace: "pre-wrap", font: "inherit", fontSize: "var(--font-size-sm)", padding: 12, border: "1px solid var(--color-border)", borderRadius: 10, background: "var(--color-bg)" }}>{text}</pre>
    </div>
  );
  return (
    <Modal title="Drafts for this breach" subtitle="Outlines only. Fill the gaps and have counsel check them before sending." icon={FileText} width={760} onClose={onClose}>
      {!d ? <div style={{ color: "var(--color-text-muted)" }}>Loading…</div> : <>{box("Report to the Data Protection Board", d.board_report)}{box("Message to affected patients", d.patient_notice)}</>}
    </Modal>
  );
}

export default function BreachRegister() {
  const { toastSuccess, toastApiError } = useToast();
  const [rows, setRows] = useState(null);
  const [adding, setAdding] = useState(false);
  const [drafts, setDrafts] = useState(null);

  const load = useCallback(() => {
    apiClient.get(API_ENDPOINTS.PLATFORM.BREACHES).then(({ data }) => setRows(data?.data || [])).catch((e) => { toastApiError(e, "Could not load the register."); setRows([]); });
  }, [toastApiError]);
  useEffect(() => { load(); }, [load]);

  async function patch(row, body, ok) {
    try { await apiClient.patch(API_ENDPOINTS.PLATFORM.BREACH(row.id), body); toastSuccess(ok); load(); } catch (e) { toastApiError(e, "Could not save."); }
  }
  const now = () => new Date().toISOString();

  const step = (row, field, text) => row[field]
    ? <span style={{ color: "var(--color-primary)", fontWeight: 600 }}>✓ {text}: {when(row[field])}</span>
    : <button type="button" className="btn-outline" style={{ padding: "3px 10px", fontSize: "var(--font-size-sm)" }} onClick={() => patch(row, { [field]: now() }, "Saved.")}>Mark {text.toLowerCase()} now</button>;

  return (
    <div className="card" style={{ padding: "20px 22px", marginTop: 24 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
        <span style={{ width: 38, height: 38, borderRadius: 11, display: "inline-flex", alignItems: "center", justifyContent: "center", background: "#fdf1dc", color: "#b45309" }}><AlertTriangle size={19} /></span>
        <div style={{ fontWeight: 700, fontSize: "var(--font-size-md)", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>Personal data breaches <DpdpRef s="8(6)" /></div>
        <button type="button" className="btn-primary" onClick={() => setAdding(true)} style={{ marginLeft: "auto", display: "inline-flex", gap: 6, alignItems: "center" }}><Plus size={15} /> Record a breach</button>
      </div>
      <p style={{ color: "var(--color-text-secondary)", margin: "0 0 14px", lineHeight: 1.55 }}>
        If personal data is lost, disclosed or accessed without permission, the Data Protection Board and each affected patient must be told. Record it here, mark each step as it is done,
        and use the drafts to write the report. The 72-hour mark shown for the detailed report is a reminder; have counsel confirm the time limits in the Rules.
      </p>
      {rows === null ? <div style={{ color: "var(--color-text-muted)" }}>Loading…</div> : rows.length === 0 ? <div style={{ color: "var(--color-text-muted)" }}>No breaches recorded.</div> : (
        <div style={{ display: "grid", gap: 12 }}>
          {rows.map((r) => (
            <div key={r.id} style={{ border: `1px solid ${r.report_overdue && r.status === "OP" ? "var(--color-danger)" : "var(--color-border)"}`, borderRadius: 12, padding: "12px 14px" }}>
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <b>{r.title}</b>
                <span style={{ fontSize: "var(--font-size-xs)", fontWeight: 700, padding: "2px 10px", borderRadius: 999, background: r.status === "CL" ? "var(--color-primary-light, #e9f1ec)" : "#fdf1dc", color: r.status === "CL" ? "var(--color-primary)" : "#92400e" }}>{r.status_label}</span>
                {r.report_overdue && r.status === "OP" && <span style={{ fontSize: "var(--font-size-xs)", fontWeight: 700, color: "var(--color-danger)" }}>Report overdue (was due {when(r.report_due_at)})</span>}
                <span style={{ marginLeft: "auto", color: "var(--color-text-muted)", fontSize: "var(--font-size-sm)" }}>Found {when(r.discovered_at)}</span>
              </div>
              <div style={{ margin: "6px 0", color: "var(--color-text-secondary)", whiteSpace: "pre-wrap" }}>{r.description}</div>
              <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)" }}>
                {r.data_involved ? `Data: ${r.data_involved}. ` : ""}{r.patients_affected != null ? `${r.patients_affected} patient(s). ` : ""}{r.hospital_name ? `Hospital: ${r.hospital_name}.` : ""}
              </div>
              <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "center", marginTop: 10, fontSize: "var(--font-size-sm)" }}>
                {step(r, "board_told_at", "Board told")}{step(r, "board_report_at", "Detailed report sent")}{step(r, "patients_told_at", "Patients told")}
                <span style={{ flex: 1 }} />
                <button type="button" className="btn-outline" style={{ padding: "3px 10px", fontSize: "var(--font-size-sm)" }} onClick={() => setDrafts(r)}>Drafts</button>
                {r.status === "OP"
                  ? <button type="button" className="btn-outline" style={{ padding: "3px 10px", fontSize: "var(--font-size-sm)" }} onClick={() => patch(r, { status: "CL" }, "Closed.")}>Close</button>
                  : <button type="button" className="btn-outline" style={{ padding: "3px 10px", fontSize: "var(--font-size-sm)" }} onClick={() => patch(r, { status: "OP" }, "Reopened.")}>Reopen</button>}
              </div>
            </div>
          ))}
        </div>
      )}
      {adding && <NewBreach onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />}
      {drafts && <Drafts breach={drafts} onClose={() => setDrafts(null)} />}
    </div>
  );
}
