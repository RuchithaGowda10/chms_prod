/** components/patient/DeleteAccountCard.jsx — the patient asks to close their account (Profile page).
 *  A red-tinted card; "Delete account" opens a dialog with what will be removed, what hospitals keep and what happens next on the left,
 *  and the confirmation (password and a tick box) on the right. */
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { TriangleAlert, X, Trash2, Building2, Clock, LogOut, Lock, Eye, EyeOff, Users, FileText, CalendarX2 } from "lucide-react";
import apiClient     from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import ROUTES        from "../../config/routes.config";
import { useAuth }   from "../../hooks/useAuth";
import { useToast }  from "../../hooks/useToast";
import DpdpRef from "../common/DpdpRef";

const RED = "var(--color-error)";
const tint = (pct, base = "var(--color-surface)") => `color-mix(in srgb, ${RED} ${pct}%, ${base})`;

function Fact({ icon: Icon, tone = "red", title, children }) {
  const colors = { red: [tint(10), RED], grey: ["var(--color-bg)", "var(--color-text-secondary)"], amber: ["var(--color-warning-light, #F9F0DC)", "var(--color-warning, #B07C24)"] }[tone];
  return (
    <li style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
      <span aria-hidden="true" style={{ width: 32, height: 32, flexShrink: 0, borderRadius: 10, display: "inline-flex", alignItems: "center", justifyContent: "center", background: colors[0], color: colors[1] }}><Icon size={16} /></span>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: "var(--font-size-base)" }}>{title}</div>
        <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-secondary)", marginTop: 2, lineHeight: 1.5 }}>{children}</div>
      </div>
    </li>
  );
}

export default function DeleteAccountCard() {
  const navigate = useNavigate();
  const { logout } = useAuth();
  const { toastApiError } = useToast();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState("");

  useEffect(() => {
    if (!open || done) return undefined;
    const onKey = (e) => { if (e.key === "Escape" && !saving) close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
     
  }, [open, done, saving]);

  const close = () => { setOpen(false); setPassword(""); setUnderstood(false); setShow(false); };

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const { data } = await apiClient.post(API_ENDPOINTS.PORTAL.DELETE_REQUEST, { password });
      setDone(data?.message || "We've received your request.");
    } catch (err) {
      toastApiError(err, "Could not send your request.");
    } finally {
      setSaving(false);
    }
  }

  function finish() {
    logout();
    navigate(ROUTES.LOGIN, { replace: true });
  }

  return (
    <div className="card" style={{ padding: 0, marginTop: 16, overflow: "hidden", borderColor: `color-mix(in srgb, ${RED} 35%, var(--color-border-strong, #A3B8AE))` }}>
      <div style={{ padding: "14px 20px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, flexWrap: "wrap", background: tint(5) }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0, flex: "1 1 260px" }}>
          <span className="icon-chip icon-chip--rose" style={{ width: 36, height: 36, flexShrink: 0 }}><TriangleAlert size={17} /></span>
          <div>
            <div style={{ fontWeight: 700, fontSize: "var(--font-size-md)", color: RED }}>Delete my account</div>
            <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-secondary)", marginTop: 2 }}>
              Closes your sign-in and removes your uploads and bookings. This can’t be undone, and we ask for your password first. You can ask for this under the Digital Personal Data Protection Act, 2023; records a hospital must keep by law are not erased. <DpdpRef s={["12(3)", "8(7)"]} />
            </div>
          </div>
        </div>
        {!done && (
          <button type="button" className="btn-outline" style={{ fontSize: "var(--font-size-sm)", padding: "6px 16px", color: RED, borderColor: RED }} onClick={() => setOpen(true)}>
            Delete account
          </button>
        )}
      </div>

      {open && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.5)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
          onMouseDown={() => { if (!saving && !done) close(); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="delete-title" className="card" onMouseDown={e => e.stopPropagation()}
            style={{ width: "min(860px, 100%)", maxHeight: "92vh", overflowY: "auto", padding: 0, borderColor: `color-mix(in srgb, ${RED} 35%, var(--color-border-strong, #A3B8AE))` }}>
            <div style={{ padding: "16px 20px", display: "flex", alignItems: "center", gap: 12, background: tint(6) }}>
              <span className="icon-chip icon-chip--rose" style={{ width: 38, height: 38, flexShrink: 0 }}><TriangleAlert size={18} /></span>
              <div style={{ flex: 1 }}>
                <h3 id="delete-title" style={{ margin: 0, fontSize: "var(--font-size-lg)", color: RED }}>Delete your account?</h3>
                <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-secondary)", marginTop: 2 }}>Read this first. It can’t be undone.</div>
              </div>
              {!done && <button type="button" aria-label="Close" onClick={close} disabled={saving} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--color-text-muted)", padding: 4 }}><X size={18} /></button>}
            </div>
            {done ? (
        <div style={{ padding: "18px 20px", borderTop: "1px solid var(--color-border-strong, #A3B8AE)", display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <p style={{ margin: 0, flex: "1 1 320px", fontSize: "var(--font-size-base)" }}>{done}</p>
          <button type="button" className="btn-primary" style={{ fontSize: "var(--font-size-sm)", padding: "9px 20px" }} onClick={finish}>OK, sign me out</button>
        </div>
      ) : (
        <form onSubmit={submit} style={{ borderTop: "1px solid var(--color-border-strong, #A3B8AE)", display: "flex", flexWrap: "wrap" }}>
          <div style={{ flex: "1.3 1 340px", minWidth: 0, padding: 20 }}>
            <div style={{ fontWeight: 700, fontSize: "var(--font-size-base)", marginBottom: 14 }}>What happens when you delete your account</div>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 16 }}>
              <Fact icon={FileText} title="Your uploads and health timeline are removed">The documents you uploaded and the health timeline built from them.</Fact>
              <Fact icon={CalendarX2} title="Your bookings are removed">Appointments you booked through this account.</Fact>
              <Fact icon={Users} title="Family members only you look after are removed too">Everyone on your Family Members list, a child, parent or anyone else, whose only guardian is you. Anyone also linked to another account stays.</Fact>
              <Fact icon={Building2} tone="grey" title="Hospitals keep their own records">Hospitals you visited keep their medical and billing records, with your name, date of birth, gender and mobile number.</Fact>
              <Fact icon={Clock} tone="amber" title="It takes 2 to 5 working days">We complete the request within that time.</Fact>
              <Fact icon={LogOut} tone="amber" title="You’ll be signed out right away">You won’t be able to sign in again once it’s done.</Fact>
            </ul>
          </div>

          <div style={{ flex: "1 1 300px", minWidth: 0, padding: 20, display: "flex", flexDirection: "column", gap: 14, borderLeft: "1px solid var(--color-border-strong, #A3B8AE)", background: tint(4, "var(--color-bg)") }}>
            <div style={{ fontWeight: 700, fontSize: "var(--font-size-base)" }}>Confirm it’s you</div>
            <div>
              <label htmlFor="delete-pw" style={{ display: "block", fontSize: "var(--font-size-sm)", fontWeight: 600, color: "var(--color-text-secondary)", marginBottom: 6 }}>Enter your password</label>
              <div style={{ position: "relative" }}>
                <Lock size={16} aria-hidden="true" style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-muted)", pointerEvents: "none" }} />
                <input id="delete-pw" type={show ? "text" : "password"} autoComplete="current-password" required value={password} onChange={e => setPassword(e.target.value)}
                  style={{ width: "100%", boxSizing: "border-box", height: 44, padding: "0 44px 0 38px", borderRadius: 10, border: "1.5px solid var(--color-border-strong, #A3B8AE)", background: "var(--color-surface)", fontSize: "var(--font-size-base)" }} />
                <button type="button" onClick={() => setShow(v => !v)} aria-label={show ? "Hide password" : "Show password"}
                  style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)", width: 32, height: 32, background: "none", border: "none", cursor: "pointer", color: "var(--color-text-muted)", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                  {show ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>
            <label style={{ display: "flex", gap: 10, alignItems: "flex-start", fontSize: "var(--font-size-sm)", cursor: "pointer", lineHeight: 1.5 }}>
              <input type="checkbox" checked={understood} onChange={e => setUnderstood(e.target.checked)} style={{ marginTop: 3, accentColor: RED }} />
              <span>I understand this can’t be undone and I’ll be signed out.</span>
            </label>
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap", marginTop: "auto", paddingTop: 10 }}>
              <button type="button" className="btn-outline" style={{ padding: "9px 22px" }} onClick={close} disabled={saving}>Cancel</button>
              <button type="submit" disabled={saving || !password || !understood} className="btn-primary"
                style={{ padding: "9px 22px", fontSize: "var(--font-size-base)", fontWeight: 700, background: RED, display: "inline-flex", alignItems: "center", gap: 8 }}>
                <Trash2 size={15} /> {saving ? "Sending…" : "Delete my account"}
              </button>
            </div>
          </div>
        </form>
      )}
          </div>
        </div>
      )}
    </div>
  );
}
