/** components/common/ChangePasswordCard.jsx — "Password and security": one button opens the three fields; nothing is asked until the person chooses to change it. */
import { useState } from "react";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import { useToast } from "../../hooks/useToast";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import "../../styles/admin-ui.css";
import "../../styles/my-profile.css";

export default function ChangePasswordCard({ flush = false }) {
  const { toastSuccess, toastApiError } = useToast();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});

  function reset() { setCurrent(""); setNext(""); setConfirm(""); setErrors({}); setShow(false); }

  async function handleSubmit(e) {
    e.preventDefault();
    setErrors({});
    if (next !== confirm) { setErrors({ confirm_password: "The two new passwords do not match." }); return; }
    setSaving(true);
    try {
      await apiClient.post(API_ENDPOINTS.AUTH.CHANGE_PASSWORD, { current_password: current, new_password: next, confirm_password: confirm });
      toastSuccess("Password changed.");
      reset();
      setOpen(false);
    } catch (err) {
      if (err?.errors) setErrors(err.errors);
      toastApiError(err, "Could not change the password.");
    } finally { setSaving(false); }
  }

  const type = show ? "text" : "password";
  const field = (id, label, value, set, error, extra = {}) => (
    <div className={`ad-field${error ? " ad-field--error" : ""}`}>
      <label htmlFor={id}>{label}</label>
      <input id={id} type={type} value={value} onChange={(e) => set(e.target.value)} required {...extra} />
      {error && <small role="alert" className="ad-error">{error}</small>}
    </div>
  );

  return (
    <section className="mp-card" style={flush ? undefined : { marginTop: 20 }}>
      <header>
        <span className="mp-card-icon"><KeyRound size={17} aria-hidden="true" /></span>
        <div><h3>Password and security</h3><p>The password you sign in with. Change it if you think someone else knows it.</p></div>
        {!open && <button type="button" className="btn-outline mp-edit" onClick={() => setOpen(true)}>Change password</button>}
      </header>

      {open && (
        <form onSubmit={handleSubmit} className="mp-form">
          {field("pw-current", "Current password", current, setCurrent, errors.current_password, { autoComplete: "current-password" })}
          {field("pw-new", "New password", next, setNext, errors.new_password, { autoComplete: "new-password", minLength: 8, placeholder: "At least 8 characters" })}
          {field("pw-confirm", "Confirm the new password", confirm, setConfirm, errors.confirm_password, { autoComplete: "new-password" })}
          <label className="mp-show"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />{show ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />} Show the passwords</label>
          <div className="mp-actions">
            <button type="button" className="btn-outline ad-btn" onClick={() => { reset(); setOpen(false); }} disabled={saving}>Cancel</button>
            <button type="submit" className="btn-primary ad-btn" disabled={saving}>{saving ? "Saving…" : "Save new password"}</button>
          </div>
        </form>
      )}
    </section>
  );
}
