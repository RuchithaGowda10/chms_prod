/** components/hospital-admin/DatabaseAccessCard.jsx — the hospital admin's own database login: whether it is set, and a popup to set or change its password.
 *  The password is typed here, sent once over the secure connection, and never shown again by any screen. */
import { useEffect, useState } from "react";
import { Database, Eye, EyeOff, KeyRound, ShieldCheck } from "lucide-react";
import { Dialog, Section, Field } from "../common/Dialog";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import { useToast } from "../../hooks/useToast";

const EMPTY = { new_password: "", confirm_password: "", current_password: "" };

function strength(pw) {
  const checks = [pw.length >= 12, /[A-Za-z]/.test(pw) && /\d/.test(pw), /[^A-Za-z0-9]/.test(pw), pw.length >= 16];
  return checks.filter(Boolean).length;                  // 0 to 4
}

function PasswordDialog({ minLength, hasOwn, onClose, onSaved }) {
  const { toastSuccess, toastApiError } = useToast();
  const [form, setForm] = useState(EMPTY);
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: undefined })); };
  const level = strength(form.new_password);
  const mismatch = form.confirm_password && form.new_password !== form.confirm_password;
  const type = show ? "text" : "password";

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const { data } = await apiClient.post(API_ENDPOINTS.ORG.DATABASE_ACCESS, form);
      toastSuccess("Database password saved.");
      onSaved(data?.data);
    } catch (err) {
      if (err?.errors) setErrors(err.errors);
      toastApiError(err, "Could not save the password.");
    } finally { setSaving(false); }
  }

  return (
    <Dialog
      title={hasOwn ? "Change the database password" : "Set a database password"} icon={KeyRound} size="md" busy={saving} onClose={onClose}
      subtitle="Only you choose this password. It is never shown again on any screen, so keep it somewhere safe."
      footer={<>
        <button type="button" className="btn-outline ad-btn" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" form="db-password-form" className="btn-primary ad-btn" disabled={saving || form.new_password.length < minLength || !!mismatch || !form.current_password}>
          {saving ? "Saving…" : hasOwn ? "Change password" : "Set password"}
        </button>
      </>}
    >
      <form id="db-password-form" onSubmit={submit} autoComplete="off">
        <Section title="New password" hint={`At least ${minLength} characters, with letters and numbers.`}>
          <Field label="Database password" required wide error={errors.new_password}>{(id) => <input id={id} type={type} value={form.new_password} onChange={set("new_password")} autoComplete="new-password" />}</Field>
          <div className="db-meter ad-field--wide" aria-hidden="true">{[1, 2, 3, 4].map((n) => <span key={n} data-on={level >= n ? String(level) : undefined} />)}</div>
          <Field label="Type it again" required wide error={mismatch ? "The two passwords do not match." : errors.confirm_password}>{(id) => <input id={id} type={type} value={form.confirm_password} onChange={set("confirm_password")} autoComplete="new-password" />}</Field>
          <label className="db-show ad-field--wide"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />{show ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />} Show what I type</label>
        </Section>
        <Section title="Confirm it is you" hint="Your own sign-in password, so nobody else can change this from a screen you left open.">
          <Field label="Your sign-in password" required wide error={errors.current_password}>{(id) => <input id={id} type="password" value={form.current_password} onChange={set("current_password")} autoComplete="current-password" />}</Field>
        </Section>
      </form>
    </Dialog>
  );
}

export default function DatabaseAccessCard() {
  const [info, setInfo] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { apiClient.get(API_ENDPOINTS.ORG.DATABASE_ACCESS).then((r) => setInfo(r.data?.data)).catch(() => setInfo({ failed: true })); }, []);
  if (!info || info.failed) return null;

  const when = info.set_at ? new Date(info.set_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";
  return (
    <section className="st-card">
      <header>
        <span className="st-card-icon"><Database size={18} aria-hidden="true" /></span>
        <div><h3>Database access</h3><p>Your hospital's records live in a database of their own. Give it its own login with a password only you choose.</p></div>
      </header>
      <div className={`db-status${info.own_login ? " db-status--on" : ""}`}>
        <span className="db-status-icon"><ShieldCheck size={18} aria-hidden="true" /></span>
        <div>
          {info.own_login
            ? <><b>Your hospital has its own database login</b><small>Password set on {when}. It is stored encrypted and never shown.</small></>
            : <><b>Using the shared system login</b><small>Set a password to give your hospital's database a login of its own, separate from every other hospital's.</small></>}
        </div>
      </div>
      <p className="db-note">Our servers use this password to connect to your hospital's data. It is kept encrypted, is never displayed, and no staff member can see it.</p>
      <button type="button" className="btn-outline st-db-btn" onClick={() => setOpen(true)}><KeyRound size={15} aria-hidden="true" /> {info.own_login ? "Change password" : "Set a password"}</button>
      {open && <PasswordDialog minLength={info.min_length || 12} hasOwn={info.own_login} onClose={() => setOpen(false)} onSaved={(d) => { setInfo(d && { ...d, min_length: info.min_length }); setOpen(false); }} />}
    </section>
  );
}
