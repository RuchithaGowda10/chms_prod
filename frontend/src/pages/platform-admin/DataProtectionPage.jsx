/** pages/platform-admin/DataProtectionPage.jsx — platform-wide data protection settings: who patients are told to write to about their personal data. */
import { useEffect, useState } from "react";
import { Inbox, Mail, Phone, Send, ShieldCheck, User } from "lucide-react";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import apiClient     from "../../services/api.client";
import { useToast }  from "../../hooks/useToast";
import API_ENDPOINTS from "../../config/api.config";
import DpdpRef from "../../components/common/DpdpRef";
import BreachRegister from "./BreachRegister";
import RetentionCard from "./RetentionCard";

const EMPTY = { name: "", email: "", phone: "" };
const when = (v) => (v ? new Date(v).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");

/** Written requests patients send from the app (complaints, naming someone to act for them, other questions), and the replies. */
function PatientRequests() {
  const { toastSuccess, toastApiError } = useToast();
  const [rows, setRows] = useState(null);
  const [status, setStatus] = useState("OP");
  const [drafts, setDrafts] = useState({});
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    let live = true;
    setRows(null);
    apiClient.get(API_ENDPOINTS.PLATFORM.RIGHTS_REQUESTS, { params: status ? { status } : {} })
      .then(({ data }) => { if (live) setRows(data?.data || []); })
      .catch((e) => { toastApiError(e, "Could not load the requests."); if (live) setRows([]); });
    return () => { live = false; };
  }, [status, toastApiError]);

  async function reply(row) {
    setBusy(row.id);
    try {
      await apiClient.patch(API_ENDPOINTS.PLATFORM.RIGHTS_REQUEST(row.id), { response: drafts[row.id] || "" });
      toastSuccess("Reply sent. The patient sees it in the app.");
      setRows((rs) => (status === "OP" ? rs.filter((r) => r.id !== row.id) : rs.map((r) => (r.id === row.id ? { ...r, status: "CL", status_label: "Answered", response: drafts[row.id] } : r))));
    } catch (e) { toastApiError(e, "Could not send the reply."); }
    finally { setBusy(null); }
  }

  return (
    <div className="card" style={{ padding: "20px 22px", marginTop: 24 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
        <span style={{ width: 38, height: 38, borderRadius: 11, display: "inline-flex", alignItems: "center", justifyContent: "center", background: "var(--color-primary-light, #e9f1ec)", color: "var(--color-primary)" }}><Inbox size={19} /></span>
        <div style={{ fontWeight: 700, fontSize: "var(--font-size-md)", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>Requests from patients <DpdpRef s={["8(10)", "13(1)"]} /></div>
        <div role="group" aria-label="Filter requests" style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
          {[["OP", "Waiting"], ["CL", "Answered"], ["", "All"]].map(([id, label]) => (
            <button key={label} type="button" aria-pressed={status === id} onClick={() => setStatus(id)}
              style={{ padding: "5px 14px", borderRadius: 999, cursor: "pointer", font: "inherit", fontSize: "var(--font-size-sm)", fontWeight: 600,
                       border: `1.5px solid ${status === id ? "var(--color-primary)" : "var(--color-border)"}`, background: status === id ? "var(--color-primary)" : "var(--color-surface, #fff)", color: status === id ? "#fff" : "var(--color-text-secondary)" }}>{label}</button>
          ))}
        </div>
      </div>
      {rows === null ? <div style={{ color: "var(--color-text-muted)" }}>Loading…</div> : rows.length === 0 ? (
        <div style={{ color: "var(--color-text-muted)" }}>{status === "OP" ? "Nothing is waiting for a reply." : "No requests."}</div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          {rows.map((r) => (
            <div key={r.id} style={{ border: "1px solid var(--color-border)", borderRadius: 12, padding: "12px 14px" }}>
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <b>{r.patient_name}</b><span style={{ color: "var(--color-text-muted)", fontSize: "var(--font-size-sm)" }}>{r.awpid}{r.from_guardian ? " · sent by their guardian" : ""}</span>
                <span style={{ fontSize: "var(--font-size-xs)", fontWeight: 700, padding: "2px 10px", borderRadius: 999, background: "var(--color-primary-light, #e9f1ec)", color: "var(--color-primary)" }}>{r.kind_label}</span>
                <span style={{ marginLeft: "auto", color: "var(--color-text-muted)", fontSize: "var(--font-size-sm)" }}>{when(r.created_at)}</span>
              </div>
              <div style={{ margin: "8px 0", whiteSpace: "pre-wrap" }}>{r.message}</div>
              {r.status === "CL" ? (
                <div style={{ padding: "8px 10px", borderRadius: 10, background: "var(--color-primary-light, #e9f1ec)", whiteSpace: "pre-wrap" }}><b>Your reply, {when(r.responded_at)}:</b> {r.response}</div>
              ) : (
                <div>
                  <textarea aria-label="Write the reply the patient will see" rows={3} maxLength={2000} placeholder="Write the reply the patient will see" value={drafts[r.id] || ""} onChange={(e) => setDrafts((d) => ({ ...d, [r.id]: e.target.value }))}
                    style={{ width: "100%", boxSizing: "border-box", padding: "10px 12px", border: "1.5px solid var(--color-border-strong, #b8c2bd)", borderRadius: 10, font: "inherit", resize: "vertical" }} />
                  <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
                    <button type="button" className="btn-primary" onClick={() => reply(r)} disabled={busy === r.id || (drafts[r.id] || "").trim().length < 3} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><Send size={15} /> {busy === r.id ? "Sending…" : "Send reply"}</button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function DataProtectionPage() {
  const { toastSuccess, toastApiError } = useToast();
  const [form, setForm] = useState(EMPTY);
  const [saved, setSaved] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiClient.get(API_ENDPOINTS.PLATFORM.PRIVACY_CONTACT)
      .then(({ data }) => { const d = { ...EMPTY, ...(data?.data || {}) }; setForm(d); setSaved(d); })
      .catch((e) => { toastApiError(e, "Could not load the contact."); setSaved(EMPTY); });
  }, [toastApiError]);

  const dirty = saved && JSON.stringify(form) !== JSON.stringify(saved);
  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: "" })); };

  async function save(e) {
    e.preventDefault();
    setSaving(true); setErrors({});
    try {
      const { data } = await apiClient.put(API_ENDPOINTS.PLATFORM.PRIVACY_CONTACT, form);
      const d = { ...EMPTY, ...(data?.data || {}) };
      setForm(d); setSaved(d);
      toastSuccess("Saved. Patients now see this contact.");
    } catch (err) {
      if (err?.errors) setErrors(err.errors);
      toastApiError(err, "Could not save.");
    } finally { setSaving(false); }
  }

  const field = (key, label, Icon, props = {}) => (
    <div style={{ marginBottom: 14 }}>
      <label htmlFor={`dp-${key}`} style={{ display: "block", fontSize: "var(--font-size-sm)", fontWeight: 600, marginBottom: 5 }}>{label}</label>
      <div style={{ display: "flex", alignItems: "center", gap: 8, border: `1px solid ${errors[key] ? "var(--color-danger)" : "var(--color-border)"}`, borderRadius: 10, padding: "0 12px", background: "var(--color-surface, #fff)" }}>
        <Icon size={16} color="var(--color-text-muted)" aria-hidden="true" />
        <input id={`dp-${key}`} value={form[key]} onChange={set(key)} disabled={!saved} style={{ border: "none", outline: "none", flex: 1, padding: "11px 0", background: "transparent", font: "inherit" }} {...props} />
      </div>
      {errors[key] && <div style={{ color: "var(--color-danger)", fontSize: "var(--font-size-sm)", marginTop: 4 }}>{errors[key]}</div>}
    </div>
  );

  return (
    <AppShell>
      <PageShell title="Data protection">
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 560px) minmax(0, 1fr)", gap: 24, alignItems: "start" }}>
          <form onSubmit={save} className="card" style={{ padding: "20px 22px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
              <span style={{ width: 38, height: 38, borderRadius: 11, display: "inline-flex", alignItems: "center", justifyContent: "center", background: "var(--color-primary-light, #e9f1ec)", color: "var(--color-primary)" }}><ShieldCheck size={19} /></span>
              <div style={{ fontWeight: 700, fontSize: "var(--font-size-md)", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>Privacy contact <DpdpRef s={["8(9)", "6(3)"]} /></div>
            </div>
            <p style={{ color: "var(--color-text-secondary)", margin: "6px 0 18px", lineHeight: 1.55 }}>
              The person patients are told to write to about their personal data: questions, complaints, or using their rights under the Digital Personal Data Protection Act, 2023. The Act requires you to publish the contact of someone who can answer patients&apos; questions about how their data is handled.
            </p>
            {field("name", "Name or role", User, { placeholder: "e.g. Priya Menon, Grievance Officer", maxLength: 100 })}
            {field("email", "Email", Mail, { type: "email", placeholder: "privacy@yourcompany.com" })}
            {field("phone", "Phone (optional)", Phone, { placeholder: "+91 98xxxxxxxx", maxLength: 30 })}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 6 }}>
              <button type="button" className="btn-outline" onClick={() => { setForm(saved); setErrors({}); }} disabled={!dirty || saving}>Reset</button>
              <button type="submit" className="btn-primary" disabled={!dirty || saving}>{saving ? "Saving…" : "Save"}</button>
            </div>
          </form>

          <div className="card" style={{ padding: "18px 20px" }}>
            <div style={{ fontWeight: 650, marginBottom: 8 }}>Where patients see it</div>
            <ul style={{ margin: 0, paddingLeft: 18, color: "var(--color-text-secondary)", lineHeight: 1.7 }}>
              <li>In the patient app, under <b>Privacy &amp; Consent</b>, on the <b>Contact us</b> tab.</li>
              <li>On every consent form a patient signs, printed on the PDF kept in their reports.</li>
            </ul>
            <p style={{ color: "var(--color-text-muted)", fontSize: "var(--font-size-sm)", marginTop: 12 }}>
              Until you save a contact here, the app uses the values in the server's environment file, if any were set.
            </p>
          </div>
        </div>
        <PatientRequests />
        <RetentionCard />
        <BreachRegister />
      </PageShell>
    </AppShell>
  );
}
