/** components/patient/IdentityBlock.jsx
 *  The account's identity at the top of Personal Details: the AWPID (permanent) and the sign-in email. The email always shows;
 *  "Change email" opens a two-step dialog: enter the new address (a code is sent to it), then enter the code. The email is saved
 *  only after the code proves the patient owns the new address.
 */
import { useEffect, useState } from "react";
import PhotoDialog, { Avatar } from "./PhotoDialog";
import { Fingerprint, Mail, Lock, X, ShieldCheck } from "lucide-react";
import { useToast } from "../../hooks/useToast";
import { patientApi } from "../../api/patient";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";

const stat = { fontSize: "var(--font-size-xs)", fontWeight: 700, letterSpacing: "0.09em", textTransform: "uppercase", color: "var(--color-text-muted)" };
const field = { width: "100%", boxSizing: "border-box", height: 44, padding: "0 12px", borderRadius: 10, border: "1.5px solid var(--color-border-strong, #A3B8AE)", background: "var(--color-surface)", fontSize: "var(--font-size-base)" };
const backdrop = { position: "fixed", inset: 0, background: "rgba(15,23,42,.45)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 };

function ChangeEmailDialog({ currentEmail, onClose, onChanged }) {
  const { toastSuccess, toastApiError } = useToast();
  const [step, setStep] = useState(1);
  const [newEmail, setNewEmail] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function sendCode(e) {
    e?.preventDefault();
    setBusy(true);
    try {
      const { data } = await apiClient.post(API_ENDPOINTS.PORTAL.EMAIL_CHANGE_REQUEST_OTP, { email: newEmail.trim() });
      setSentTo(data?.data?.masked_identifier || newEmail.trim());
      setCode("");
      setStep(2);
      toastSuccess(data?.message || "Verification code sent.");
    } catch (err) { toastApiError(err, "Couldn’t send a verification code."); } finally { setBusy(false); }
  }

  async function verifyAndSave(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const target = newEmail.trim().toLowerCase();
      const { data } = await apiClient.post(API_ENDPOINTS.AUTH.OTP_VERIFY, { purpose: "email_change_patient", identifier: target, code: code.trim() });
      const { data: res } = await patientApi.updateProfile({ email: target, email_action_token: data.data.action_token });
      onChanged(res?.data?.email || target);
      toastSuccess("Email updated. Use it the next time you sign in.");
      onClose();
    } catch (err) { toastApiError(err, "That code didn’t work."); } finally { setBusy(false); }
  }

  return (
    <div style={backdrop} onMouseDown={() => { if (!busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="change-email-title" className="card" onMouseDown={e => e.stopPropagation()} style={{ width: "min(460px, 100%)", padding: 24 }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 6 }}>
          <span className="icon-chip icon-chip--blue" style={{ width: 38, height: 38, flexShrink: 0 }}><Mail size={18} /></span>
          <div style={{ flex: 1 }}>
            <h3 id="change-email-title" style={{ margin: 0, fontSize: "var(--font-size-lg)" }}>Change email address</h3>
            <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)", marginTop: 2 }}>Step {step} of 2 · {step === 1 ? "Enter your new email" : "Confirm it with a code"}</div>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} disabled={busy} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--color-text-muted)", padding: 4 }}><X size={18} /></button>
        </div>

        <div style={{ margin: "14px 0", padding: "10px 12px", borderRadius: 10, background: "var(--color-bg)", border: "1px solid var(--color-border-strong, #A3B8AE)" }}>
          <div style={stat}>Current email</div>
          <div style={{ fontSize: "var(--font-size-md)", fontWeight: 600, marginTop: 2, wordBreak: "break-all" }}>{currentEmail || "Not set"}</div>
        </div>

        {step === 1 ? (
          <form onSubmit={sendCode}>
            <label htmlFor="new-email" style={{ display: "block", fontSize: "var(--font-size-sm)", fontWeight: 600, marginBottom: 6 }}>New email address</label>
            <input id="new-email" type="email" required autoFocus style={field} placeholder="name@example.com" value={newEmail} onChange={e => setNewEmail(e.target.value)} />
            <p style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)", margin: "8px 0 0", display: "flex", gap: 6 }}>
              <ShieldCheck size={15} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>We’ll send a 6-digit code to the new address. Your email only changes after you enter it, and you’ll sign in with the new one from then on.</span>
            </p>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 18 }}>
              <button type="button" className="btn-outline" style={{ padding: "9px 20px" }} onClick={onClose} disabled={busy}>Cancel</button>
              <button type="submit" className="btn-primary" style={{ padding: "9px 22px" }} disabled={busy || !newEmail.trim()}>{busy ? "Sending…" : "Send code"}</button>
            </div>
          </form>
        ) : (
          <form onSubmit={verifyAndSave}>
            <div style={{ fontSize: "var(--font-size-base)", marginBottom: 10 }}>We sent a code to <b>{sentTo}</b>. It’s valid for a few minutes.</div>
            <label htmlFor="email-code" style={{ display: "block", fontSize: "var(--font-size-sm)", fontWeight: 600, marginBottom: 6 }}>Verification code</label>
            <input id="email-code" required autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="••••••"
              style={{ ...field, letterSpacing: "0.4em", textAlign: "center", fontSize: "var(--font-size-lg)", fontWeight: 700 }}
              value={code} onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
            <div style={{ display: "flex", gap: 14, marginTop: 10, fontSize: "var(--font-size-sm)" }}>
              <button type="button" onClick={sendCode} disabled={busy} style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--color-primary-text, var(--color-primary))", fontWeight: 600 }}>Resend code</button>
              <button type="button" onClick={() => setStep(1)} disabled={busy} style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--color-primary-text, var(--color-primary))", fontWeight: 600 }}>Use a different email</button>
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 18 }}>
              <button type="button" className="btn-outline" style={{ padding: "9px 20px" }} onClick={onClose} disabled={busy}>Cancel</button>
              <button type="submit" className="btn-primary" style={{ padding: "9px 22px" }} disabled={busy || code.length < 6}>{busy ? "Verifying…" : "Verify & update email"}</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export default function IdentityBlock({ awpid, email, onEmailChanged, editing = false, photo, initials, photoEndpoint, onPhotoChanged }) {
  const [open, setOpen] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  return (
    <div style={{ padding: 16, border: "1px solid var(--color-border-strong, #A3B8AE)", borderRadius: 14, background: "var(--color-surface)", marginBottom: 14 }}>
      <div style={{ display: "flex", flexWrap: "wrap", rowGap: 14 }}>
        <div style={{ flex: "1 1 260px", minWidth: 0, paddingRight: 20 }}>
          <div style={{ ...stat, marginBottom: 8 }}>Profile photo</div>
          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <Avatar photo={photo} initials={initials} size={56} />
            {editing && <button type="button" className="btn-outline" style={{ fontSize: "var(--font-size-sm)", padding: "6px 14px" }} onClick={() => setPhotoOpen(true)}>{photo ? "Change photo" : "Upload photo"}</button>}
          </div>
        </div>
        <div style={{ flex: "1 1 260px", display: "flex", gap: 10, alignItems: "flex-start", padding: "0 20px", borderLeft: "1px solid var(--color-border-strong, #A3B8AE)" }}>
          <span className="icon-chip icon-chip--gold" style={{ width: 30, height: 30, flexShrink: 0 }}><Fingerprint size={14} /></span>
          <div style={{ minWidth: 0 }}>
            <div style={stat}>AWPID</div>
            <div style={{ fontSize: "var(--font-size-md)", fontWeight: 600, marginTop: 2 }}>{awpid || "—"}</div>
            <div style={{ fontSize: "var(--font-size-xs)", color: "var(--color-text-muted)", marginTop: 2, display: "flex", alignItems: "center", gap: 4 }}>
              <Lock size={11} /> Your permanent health ID. It can’t be changed.
            </div>
          </div>
        </div>
        <div style={{ flex: "1 1 320px", display: "flex", gap: 10, alignItems: "center", paddingLeft: 20, borderLeft: "1px solid var(--color-border-strong, #A3B8AE)", minWidth: 0 }}>
          <span className="icon-chip icon-chip--blue" style={{ width: 30, height: 30, flexShrink: 0 }}><Mail size={14} /></span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={stat}>Email · used to sign in</div>
            <div style={{ fontSize: "var(--font-size-md)", fontWeight: 600, marginTop: 2, wordBreak: "break-all" }}>{email || "Not set"}</div>
          </div>
          {editing && <button type="button" className="btn-outline" style={{ fontSize: "var(--font-size-sm)", padding: "6px 14px", flexShrink: 0 }} onClick={() => setOpen(true)}>Change email</button>}
        </div>
      </div>
      {photoOpen && editing && <PhotoDialog photo={photo} initials={initials} endpoint={photoEndpoint} onClose={() => setPhotoOpen(false)} onSaved={onPhotoChanged} />}
      {open && editing && <ChangeEmailDialog currentEmail={email} onClose={() => setOpen(false)} onChanged={onEmailChanged} />}
    </div>
  );
}
