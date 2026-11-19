/** pages/hospital-admin/EmailSetupPage.jsx — this hospital's own mailbox, used to email a patient's prescription
 * and consultation note once their consultation is signed (only when the patient has an email on file), and
 * their invoice per the invoice_email_mode setting below. */
import { useState, useEffect, useCallback } from "react";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import apiClient     from "../../services/api.client";
import { useToast }  from "../../hooks/useToast";
import API_ENDPOINTS from "../../config/api.config";
import { Mail, ShieldCheck, ShieldAlert, Send, Pencil, AlertTriangle, Receipt } from "lucide-react";

const labelStyle = { display: "block", fontSize: 12.5, fontWeight: 600, marginBottom: 6, color: "var(--color-text-secondary)" };
const hintStyle  = { fontSize: 12.5, color: "var(--color-text-muted)", marginTop: 6, lineHeight: 1.5 };
const cardStyle  = { border: "1px solid var(--color-border)", borderRadius: 12, padding: 20, background: "var(--color-surface)" };

// Fixed, published addresses — nothing for a hospital admin to look up or mistype. "Other" is the only one
// that still needs a typed address, for mailboxes hosted somewhere not listed here (a custom domain host, etc.).
const EMAIL_PROVIDERS = [
  { key: "gmail", label: "Gmail", host: "smtp.gmail.com" },
  { key: "outlook", label: "Outlook / Microsoft 365", host: "smtp.office365.com" },
  { key: "zoho", label: "Zoho Mail", host: "smtp.zoho.com" },
  { key: "other", label: "Other", host: "" },
];

const INVOICE_EMAIL_MODES = [
  { key: "off", label: "Off", hint: "Invoices are never emailed." },
  { key: "on_demand", label: "On demand", hint: "Front desk chooses, per bill, whether to email it." },
  { key: "automatic", label: "Automatic", hint: "Always emailed when the invoice is generated and when a payment is recorded." },
];

function providerForHost(host) {
  const match = EMAIL_PROVIDERS.find(p => p.key !== "other" && p.host === host);
  return match ? match.key : "other";
}

function errorText(err) {
  const fields = err?.errors;
  if (fields && typeof fields === "object") {
    const first = Object.values(fields)[0];
    if (first) return Array.isArray(first) ? String(first[0]) : String(first);
  }
  return err?.message || "Please try again.";
}

function formatDate(value) {
  if (!value) return "";
  return new Date(value).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

function StatusBadge({ verified }) {
  const tone = verified
    ? { bg: "var(--color-success-light)", fg: "var(--color-success)", Icon: ShieldCheck, text: "Verified" }
    : { bg: "var(--color-warning-light)", fg: "var(--color-warning, #b45309)", Icon: ShieldAlert, text: "Not verified" };
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 12px", borderRadius: 999, background: tone.bg, color: tone.fg, fontSize: 12.5, fontWeight: 650 }}>
      <tone.Icon size={14} /> {tone.text}
    </span>
  );
}

/** A plain summary of what's saved — shown instead of the live form once settings are verified, so a saved,
 * working mailbox can't be edited by accident. "Edit settings" is the only way out, and it asks first. */
function SettingsSummary({ settings, onEdit }) {
  const row = { display: "flex", justifyContent: "space-between", gap: 12, padding: "7px 0", fontSize: 13.5 };
  const providerLabel = EMAIL_PROVIDERS.find(p => p.key === providerForHost(settings.smtp_host))?.label || settings.smtp_host;
  return (
    <div>
      <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: 4 }}>
        <div style={row}><span style={{ color: "var(--color-text-muted)" }}>Email provider</span><span>{providerLabel}</span></div>
        <div style={{ ...row, borderTop: "1px solid var(--color-border)" }}><span style={{ color: "var(--color-text-muted)" }}>Mailbox</span><span>{settings.smtp_username}</span></div>
        {settings.from_name && (
          <div style={{ ...row, borderTop: "1px solid var(--color-border)" }}><span style={{ color: "var(--color-text-muted)" }}>Sender name</span><span>{settings.from_name}</span></div>
        )}
        <div style={{ ...row, borderTop: "1px solid var(--color-border)" }}><span style={{ color: "var(--color-text-muted)" }}>Verified</span><span>{formatDate(settings.last_verified_at)}</span></div>
      </div>
      <button type="button" className="btn-outline" onClick={onEdit} style={{ marginTop: 14, fontSize: 13, padding: "8px 16px", display: "inline-flex", alignItems: "center", gap: 6 }}>
        <Pencil size={14} /> Edit settings
      </button>
    </div>
  );
}

/** Asked once, before the verified form is reopened for editing — editing clears is_verified on save (see the
 * backend), so this is the one chance to back out before that happens. */
function EditConfirmModal({ onCancel, onConfirm }) {
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 700, background: "rgba(15,23,20,0.5)", display: "grid", placeItems: "center", padding: 16 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="email-edit-confirm-title" style={{ width: "100%", maxWidth: 400, background: "var(--color-surface)", borderRadius: 16, padding: 22, boxShadow: "0 24px 60px rgba(0,0,0,0.28)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
          <span aria-hidden="true" style={{ width: 32, height: 32, borderRadius: "50%", background: "var(--color-warning-light)", color: "var(--color-warning, #b45309)", display: "grid", placeItems: "center", flexShrink: 0 }}>
            <AlertTriangle size={16} />
          </span>
          <h3 id="email-edit-confirm-title" style={{ margin: 0, fontSize: 16 }}>Edit email settings?</h3>
        </div>
        <p style={{ margin: "0 0 20px", fontSize: 13.5, color: "var(--color-text-secondary)", lineHeight: 1.55 }}>
          These settings are verified and working. Changing them clears that verification — emails won't send to patients again until you send a new test and it succeeds.
        </p>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
          <button type="button" className="btn-outline" onClick={onCancel} style={{ fontSize: 13, padding: "8px 16px" }}>Cancel</button>
          <button type="button" onClick={onConfirm} style={{ fontSize: 13, padding: "8px 16px", borderRadius: 10, border: "none", cursor: "pointer", background: "var(--color-warning, #b45309)", color: "#fff", fontWeight: 600 }}>
            Edit settings
          </button>
        </div>
      </div>
    </div>
  );
}

/** Same locked-summary-with-Edit pattern as the SMTP account above, so the two cards read consistently: the
 * current choice is shown plainly, and changing it is a deliberate act, not a stray click. */
function InvoiceModeSummary({ mode, onEdit }) {
  const current = INVOICE_EMAIL_MODES.find(m => m.key === mode) || INVOICE_EMAIL_MODES[0];
  return (
    <div>
      <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: 4 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "7px 0", fontSize: 13.5 }}>
          <span style={{ color: "var(--color-text-muted)" }}>Current setting</span><span style={{ fontWeight: 650 }}>{current.label}</span>
        </div>
      </div>
      <div style={{ ...hintStyle, marginTop: 8 }}>{current.hint}</div>
      <button type="button" className="btn-outline" onClick={onEdit} style={{ marginTop: 14, fontSize: 13, padding: "8px 16px", display: "inline-flex", alignItems: "center", gap: 6 }}>
        <Pencil size={14} /> Edit
      </button>
    </div>
  );
}

/** Confirms the specific change before it's applied — picking a radio only stages it; nothing is saved until
 * this is accepted. */
function InvoiceModeConfirmModal({ fromLabel, toLabel, saving, onCancel, onConfirm }) {
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 700, background: "rgba(15,23,20,0.5)", display: "grid", placeItems: "center", padding: 16 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onCancel(); }}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="invoice-mode-confirm-title" style={{ width: "100%", maxWidth: 400, background: "var(--color-surface)", borderRadius: 16, padding: 22, boxShadow: "0 24px 60px rgba(0,0,0,0.28)" }}>
        <h3 id="invoice-mode-confirm-title" style={{ margin: "0 0 10px", fontSize: 16 }}>Change invoice emailing?</h3>
        <p style={{ margin: "0 0 20px", fontSize: 13.5, color: "var(--color-text-secondary)", lineHeight: 1.55 }}>
          Switch from <strong>{fromLabel}</strong> to <strong>{toLabel}</strong>. This applies to every invoice from now on.
        </p>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
          <button type="button" className="btn-outline" onClick={onCancel} disabled={saving} style={{ fontSize: 13, padding: "8px 16px" }}>Cancel</button>
          <button type="button" onClick={onConfirm} disabled={saving} className="btn-primary" style={{ fontSize: 13, padding: "8px 16px" }}>
            {saving ? "Saving…" : "Confirm"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function EmailSetupPage() {
  const { toastSuccess, toastApiError } = useToast();
  const [settings, setSettings] = useState(null);
  const [failed, setFailed] = useState(false);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});
  const [testTo, setTestTo] = useState("");
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState("");
  const [editing, setEditing] = useState(false);
  const [showEditConfirm, setShowEditConfirm] = useState(false);
  const [savingMode, setSavingMode] = useState(false);
  const [editingMode, setEditingMode] = useState(false);
  const [pendingMode, setPendingMode] = useState(null);
  const locked = !!settings?.is_verified && !editing;

  const load = useCallback(() => {
    setFailed(false);
    apiClient.get(API_ENDPOINTS.ORG.EMAIL_SETTINGS)
      .then(r => {
        const data = r.data?.data || {};
        setSettings(data);
        const provider = data.smtp_host ? providerForHost(data.smtp_host) : "gmail";
        const resolvedHost = EMAIL_PROVIDERS.find(p => p.key === provider)?.host;
        setForm({ provider, smtp_host: data.smtp_host || resolvedHost || "", smtp_username: data.smtp_username || "",
                  smtp_password: "", from_name: data.from_name || "" });
      })
      .catch(err => { setFailed(true); toastApiError(err, "Could not load your email settings."); });
  }, [toastApiError]);
  useEffect(() => { load(); }, [load]);

  const set = (k) => (e) => {
    setForm(f => ({ ...f, [k]: e.target.value }));
    setErrors(er => ({ ...er, [k]: undefined }));
  };

  function setProvider(key) {
    const found = EMAIL_PROVIDERS.find(p => p.key === key);
    setForm(f => ({ ...f, provider: key, smtp_host: found.key === "other" ? (providerForHost(f.smtp_host) === "other" ? f.smtp_host : "") : found.host }));
    setErrors(er => ({ ...er, smtp_host: undefined }));
  }

  function validate() {
    const er = {};
    if (!form.smtp_host.trim()) er.smtp_host = form.provider === "other" ? "Enter your mail server's address." : "Pick your email provider.";
    if (!form.smtp_username.trim()) er.smtp_username = "Enter the mailbox's email address.";
    if (!settings?.has_password && !form.smtp_password.trim()) er.smtp_password = "Enter the mailbox's password.";
    setErrors(er);
    return Object.keys(er).length === 0;
  }

  async function save(e) {
    e.preventDefault();
    if (!validate()) return;
    setSaving(true);
    const payload = {
      smtp_host: form.smtp_host.trim(), smtp_username: form.smtp_username.trim(),
      from_name: form.from_name.trim(),
    };
    if (form.smtp_password.trim()) payload.smtp_password = form.smtp_password.trim();
    try {
      const { data } = await apiClient.patch(API_ENDPOINTS.ORG.EMAIL_SETTINGS, payload);
      const updated = data?.data || {};
      setSettings(updated);
      setForm(f => ({ ...f, smtp_password: "" }));
      toastSuccess(updated.is_verified ? "Email settings saved." : "Email settings saved. Send a test email below to start using them.");
    } catch (err) {
      const fields = err?.errors || {};
      const mapped = {};
      Object.keys(fields).forEach(k => { mapped[k] = Array.isArray(fields[k]) ? fields[k][0] : String(fields[k]); });
      if (Object.keys(mapped).length) setErrors(mapped);
      else toastApiError(err, "Could not save your email settings.");
    } finally {
      setSaving(false);
    }
  }

  async function sendTest(e) {
    e.preventDefault();
    if (!testTo.trim()) { setTestError("Enter an email address to send the test to."); return; }
    setTesting(true);
    setTestError("");
    try {
      const { data } = await apiClient.post(API_ENDPOINTS.ORG.EMAIL_SETTINGS_TEST, { to: testTo.trim() });
      const updated = data?.data || settings;
      setSettings(updated);
      if (updated?.is_verified) setEditing(false); // back to the locked summary now that it's verified again
      toastSuccess(`Test email sent to ${testTo.trim()}.`);
    } catch (err) {
      setTestError(errorText(err));
      // A failed test also updates is_verified/last_test_error on the server — re-load so the badge reflects it.
      load();
    } finally {
      setTesting(false);
    }
  }

  async function confirmInvoiceEmailMode() {
    if (!pendingMode) return;
    setSavingMode(true);
    try {
      const { data } = await apiClient.patch(API_ENDPOINTS.ORG.EMAIL_SETTINGS, { invoice_email_mode: pendingMode });
      setSettings(data?.data || {});
      toastSuccess("Invoice email setting saved.");
      setPendingMode(null);
      setEditingMode(false);
    } catch (err) {
      toastApiError(err, "Could not save the invoice email setting.");
    } finally {
      setSavingMode(false);
    }
  }

  return (
    <AppShell>
      <PageShell title="Email Setup">
        <p style={{ margin: "-8px 0 20px", fontSize: 13.5, color: "var(--color-text-muted)", maxWidth: 740, lineHeight: 1.55 }}>
          Connect your hospital's own mailbox. Once verified, a patient's prescription and consultation note are
          emailed to them automatically when their consultation is signed — only if they have an email on file.
          Nothing is sent until a test email succeeds.
        </p>

        {!form && !failed && <div style={{ fontSize: 13, color: "var(--color-text-muted)" }}>Loading…</div>}
        {failed && !form && <button className="btn-outline" onClick={load} style={{ fontSize: 13, padding: "7px 16px" }}>Try again</button>}

        {form && (
          <div style={{ display: "grid", gap: 16, maxWidth: 980 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 16, alignItems: "start" }}>
            <div style={cardStyle}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 14 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span aria-hidden="true" style={{ width: 32, height: 32, borderRadius: 9, background: "var(--color-primary-light)", color: "var(--color-primary)", display: "grid", placeItems: "center" }}><Mail size={16} /></span>
                  <h3 style={{ margin: 0, fontSize: 15, fontWeight: 650 }}>SMTP account</h3>
                </div>
                <StatusBadge verified={!!settings?.is_verified} />
              </div>

              {locked ? (
                <SettingsSummary settings={settings} onEdit={() => setShowEditConfirm(true)} />
              ) : (
              <form onSubmit={save} noValidate style={{ display: "grid", gap: 14 }}>
                <div>
                  <label style={labelStyle} htmlFor="em-provider">Email provider</label>
                  <select id="em-provider" className="form-input" style={{ width: "100%" }} value={form.provider} onChange={e => setProvider(e.target.value)}>
                    {EMAIL_PROVIDERS.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
                  </select>
                  {form.provider === "other" ? (
                    <div style={{ marginTop: 10 }}>
                      <label style={labelStyle} htmlFor="em-host">Mail server address</label>
                      <input id="em-host" className="form-input" style={{ width: "100%", ...(errors.smtp_host ? { borderColor: "var(--color-error)" } : null) }}
                        value={form.smtp_host} onChange={set("smtp_host")} placeholder="e.g. mail.yourhospitaldomain.com" maxLength={255} />
                      <div style={hintStyle}>Ask whoever hosts your email for this — it's usually in their email setup instructions.</div>
                    </div>
                  ) : (
                    <div style={hintStyle}>Uses <strong>{form.smtp_host}</strong>, port <strong>587</strong> with <strong>TLS</strong> — nothing else to enter here.</div>
                  )}
                  {errors.smtp_host && <div role="alert" style={{ fontSize: 12.5, color: "var(--color-error)", marginTop: 6 }}>{errors.smtp_host}</div>}
                </div>

                <div>
                  <label style={labelStyle} htmlFor="em-user">Mailbox email address</label>
                  <input id="em-user" className="form-input" type="email" style={{ width: "100%", ...(errors.smtp_username ? { borderColor: "var(--color-error)" } : null) }}
                    value={form.smtp_username} onChange={set("smtp_username")} placeholder="e.g. clinic@yourhospital.com" maxLength={255} />
                  {errors.smtp_username && <div role="alert" style={{ fontSize: 12.5, color: "var(--color-error)", marginTop: 6 }}>{errors.smtp_username}</div>}
                </div>

                <div>
                  <label style={labelStyle} htmlFor="em-pass">Mailbox password{settings?.has_password ? " (leave blank to keep the saved one)" : ""}</label>
                  <input id="em-pass" className="form-input" type="password" style={{ width: "100%", ...(errors.smtp_password ? { borderColor: "var(--color-error)" } : null) }}
                    value={form.smtp_password} onChange={set("smtp_password")} placeholder={settings?.has_password ? "••••••••" : "Mailbox password or app password"} autoComplete="new-password" />
                  {errors.smtp_password && <div role="alert" style={{ fontSize: 12.5, color: "var(--color-error)", marginTop: 6 }}>{errors.smtp_password}</div>}
                  <div style={hintStyle}>
                    If your provider uses two-factor sign-in (most Gmail and Outlook accounts do), you need an
                    <strong> app password</strong> here, not your regular sign-in password — your provider's account
                    security settings will have an option to create one.
                  </div>
                </div>

                <div>
                  <label style={labelStyle} htmlFor="em-from">Sender name <span style={{ fontWeight: 400, color: "var(--color-text-muted)" }}>(optional)</span></label>
                  <input id="em-from" className="form-input" style={{ width: "100%" }} value={form.from_name} onChange={set("from_name")} placeholder="e.g. Novacare Hospital" maxLength={100} />
                </div>

                <div>
                  <button type="submit" className="btn-primary" disabled={saving} style={{ fontSize: 13, padding: "9px 18px", minHeight: 40 }}>
                    {saving ? "Saving…" : "Save settings"}
                  </button>
                </div>
              </form>
              )}
            </div>

            <div style={cardStyle}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                <span aria-hidden="true" style={{ width: 32, height: 32, borderRadius: 9, background: "var(--color-primary-light)", color: "var(--color-primary)", display: "grid", placeItems: "center" }}><Receipt size={16} /></span>
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 650 }}>Invoice emails</h3>
              </div>
              <div style={hintStyle}>
                Whether a bill's PDF is emailed to the patient, from Generate Invoice and Record Payment. Uses the mailbox on the left, so it needs to be verified first.
              </div>
              <div style={{ marginTop: 14 }}>
                {editingMode ? (
                  <div style={{ display: "grid", gap: 10 }}>
                    {INVOICE_EMAIL_MODES.map(m => (
                      <label key={m.key} style={{ display: "flex", alignItems: "flex-start", gap: 10, padding: "10px 12px", borderRadius: 10, border: "1px solid var(--color-border)", cursor: "pointer", background: settings?.invoice_email_mode === m.key ? "var(--color-primary-light)" : "transparent" }}>
                        <input type="radio" name="invoice_email_mode" checked={settings?.invoice_email_mode === m.key}
                          onChange={() => { if (m.key !== settings?.invoice_email_mode) setPendingMode(m.key); }} style={{ marginTop: 2 }} />
                        <span>
                          <span style={{ display: "block", fontSize: 13.5, fontWeight: 600 }}>{m.label}</span>
                          <span style={{ display: "block", fontSize: 12.5, color: "var(--color-text-muted)", marginTop: 2 }}>{m.hint}</span>
                        </span>
                      </label>
                    ))}
                    <button type="button" className="btn-outline" onClick={() => setEditingMode(false)} style={{ fontSize: 13, padding: "8px 16px", justifySelf: "start" }}>Done</button>
                  </div>
                ) : (
                  <InvoiceModeSummary mode={settings?.invoice_email_mode || "off"} onEdit={() => setEditingMode(true)} />
                )}
              </div>
            </div>
          </div>

            <div style={cardStyle}>
              <h3 style={{ margin: "0 0 4px", fontSize: 15, fontWeight: 650 }}>Send a test email</h3>
              <div style={hintStyle}>
                {settings?.is_verified
                  ? <>Verified{settings.last_verified_at ? ` on ${formatDate(settings.last_verified_at)}` : ""}. Send another test any time you change your settings.</>
                  : "Not verified yet — nothing is emailed to patients until a test email succeeds."}
              </div>
              <form onSubmit={sendTest} style={{ marginTop: 12 }}>
                <label style={labelStyle} htmlFor="em-test-to">
                  Send the test to this address <span style={{ color: "var(--color-error)" }}>*</span>
                </label>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <input id="em-test-to" type="email" className="form-input" style={{ flex: "1 1 240px", minWidth: 0 }} value={testTo}
                    onChange={e => { setTestTo(e.target.value); setTestError(""); }} placeholder="e.g. admin@yourhospital.com" />
                  <button type="submit" className="btn-outline" disabled={testing} style={{ fontSize: 13, padding: "9px 16px", minHeight: 40, display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <Send size={14} /> {testing ? "Sending…" : "Send test email"}
                  </button>
                </div>
              </form>
              {testError && <div role="alert" style={{ fontSize: 12.5, color: "var(--color-error)", marginTop: 8 }}>{testError}</div>}
              {!testError && settings?.last_test_error && !settings?.is_verified && (
                <div style={{ fontSize: 12.5, color: "var(--color-error)", marginTop: 8 }}>Last attempt failed: {settings.last_test_error}</div>
              )}
            </div>
          </div>
        )}

        {showEditConfirm && (
          <EditConfirmModal
            onCancel={() => setShowEditConfirm(false)}
            onConfirm={() => { setEditing(true); setShowEditConfirm(false); }}
          />
        )}

        {pendingMode && (
          <InvoiceModeConfirmModal
            fromLabel={INVOICE_EMAIL_MODES.find(m => m.key === settings?.invoice_email_mode)?.label || "Off"}
            toLabel={INVOICE_EMAIL_MODES.find(m => m.key === pendingMode)?.label}
            saving={savingMode}
            onCancel={() => setPendingMode(null)}
            onConfirm={confirmInvoiceEmailMode}
          />
        )}
      </PageShell>
    </AppShell>
  );
}
