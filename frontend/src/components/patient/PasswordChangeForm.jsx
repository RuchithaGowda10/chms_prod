/** components/patient/PasswordChangeForm.jsx
 *  Change-password dialog for the patient profile: three fields with show/hide toggles, a live strength meter, and a checklist of
 *  what makes a good password. The state and the request live in the page; this only draws it.
 */
import { useEffect, useState } from "react";
import { KeyRound, Lock, Eye, EyeOff, Check, ShieldCheck } from "lucide-react";

const label = { display: "block", fontSize: "var(--font-size-sm)", fontWeight: 600, color: "var(--color-text-secondary)", marginBottom: 6 };

function PasswordInput({ id, text, value, onChange, autoComplete, icon: Icon = Lock }) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <label htmlFor={id} style={label}>{text}</label>
      <div style={{ position: "relative" }}>
        <Icon size={16} aria-hidden="true" style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-muted)", pointerEvents: "none" }} />
        <input id={id} type={show ? "text" : "password"} autoComplete={autoComplete} required minLength={id === "pw-current" ? undefined : 8}
          className="profile-edit-input" value={value} onChange={onChange}
          style={{ width: "100%", boxSizing: "border-box", height: 44, padding: "0 44px 0 38px", borderRadius: 10, border: "1.5px solid var(--color-border-strong, #A3B8AE)", background: "var(--color-surface)", fontSize: "var(--font-size-base)" }} />
        <button type="button" onClick={() => setShow(s => !s)} aria-label={show ? "Hide password" : "Show password"} title={show ? "Hide" : "Show"}
          style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)", width: 32, height: 32, background: "none", border: "none", cursor: "pointer", color: "var(--color-text-muted)", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
          {show ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </div>
    </div>
  );
}

const LEVELS = [
  { text: "Too short", color: "var(--color-error)" },
  { text: "Weak", color: "var(--color-error)" },
  { text: "Fair", color: "var(--color-warning, #B07C24)" },
  { text: "Good", color: "var(--color-info, #2C5D7C)" },
  { text: "Strong", color: "var(--color-success, #1B5E43)" },
];

function strength(p) {
  if (!p) return 0;
  if (p.length < 8) return 0;
  let n = 1;
  if (/[A-Za-z]/.test(p) && /\d/.test(p)) n += 1;
  if (p.length >= 12) n += 1;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p) && /[^A-Za-z0-9]/.test(p)) n += 1;
  return n;
}

export default function PasswordChangeForm({ pw, setPw, onSubmit, onCancel, saving }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !saving) onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saving, onCancel]);
  const set = (k) => (e) => setPw(p => ({ ...p, [k]: e.target.value }));
  const score = strength(pw.new_password);
  const level = LEVELS[score];
  const rules = [
    [pw.new_password.length >= 8, "At least 8 characters"],
    [/[A-Za-z]/.test(pw.new_password) && /\d/.test(pw.new_password), "Letters and numbers together"],
    [pw.new_password.length >= 12, "12 or more characters for extra safety"],
    [!!pw.confirm_password && pw.new_password === pw.confirm_password, "Both new passwords match"],
  ];

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.45)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
      onMouseDown={() => { if (!saving) onCancel(); }}>
    <form role="dialog" aria-modal="true" aria-labelledby="pw-title" onSubmit={onSubmit} onMouseDown={e => e.stopPropagation()}
      style={{ width: "min(820px, 100%)", maxHeight: "92vh", overflowY: "auto", border: "1px solid var(--color-border-strong, #A3B8AE)", borderRadius: 16, background: "var(--color-surface)", boxShadow: "var(--shadow-modal)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 18px", borderBottom: "1px solid var(--color-border-strong, #A3B8AE)", background: "var(--color-bg)" }}>
        <span className="icon-chip icon-chip--rose" style={{ width: 30, height: 30 }}><KeyRound size={15} /></span>
        <div>
          <div id="pw-title" style={{ fontWeight: 700, fontSize: "var(--font-size-md)" }}>Change your password</div>
          <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)" }}>You’ll need your current password to confirm it’s you.</div>
        </div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 340px", minWidth: 0, padding: 18, display: "grid", gap: 14, alignContent: "start" }}>
          <PasswordInput id="pw-current" text="Current password" autoComplete="current-password" value={pw.current_password} onChange={set("current_password")} />
          <PasswordInput id="pw-new" text="New password" autoComplete="new-password" icon={KeyRound} value={pw.new_password} onChange={set("new_password")} />
          <div aria-live="polite">
            <div style={{ display: "flex", gap: 4 }}>
              {[1, 2, 3, 4].map(i => (
                <span key={i} style={{ flex: 1, height: 5, borderRadius: 3, background: pw.new_password && score >= i ? level.color : "var(--color-border-strong, #A3B8AE)", transition: "background 150ms ease" }} />
              ))}
            </div>
            <div style={{ fontSize: "var(--font-size-sm)", marginTop: 5, color: pw.new_password ? level.color : "var(--color-text-muted)", fontWeight: 600 }}>
              {pw.new_password ? `Strength: ${level.text}` : "Strength shows as you type"}
            </div>
          </div>
          <PasswordInput id="pw-confirm" text="Confirm new password" autoComplete="new-password" icon={KeyRound} value={pw.confirm_password} onChange={set("confirm_password")} />
        </div>

        <div style={{ flex: "1 1 260px", padding: 18, display: "flex", flexDirection: "column", borderLeft: "1px solid var(--color-border-strong, #A3B8AE)", background: "color-mix(in srgb, var(--color-primary-light) 45%, var(--color-surface))" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: "var(--font-size-base)", marginBottom: 12 }}>
            <ShieldCheck size={17} color="var(--color-primary)" /> A good password
          </div>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 9 }}>
            {rules.map(([ok, text]) => (
              <li key={text} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: "var(--font-size-base)", color: ok ? "var(--color-text)" : "var(--color-text-muted)", fontWeight: ok ? 600 : 400 }}>
                <span aria-hidden="true" style={{ width: 20, height: 20, flexShrink: 0, borderRadius: "50%", display: "inline-flex", alignItems: "center", justifyContent: "center",
                  background: ok ? "var(--color-success, #1B5E43)" : "var(--color-border-strong, #A3B8AE)", color: "#fff" }}>
                  {ok && <Check size={12} strokeWidth={3} />}
                </span>
                {text}
              </li>
            ))}
          </ul>
          <p style={{ margin: "14px 0 0", fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)", lineHeight: 1.5 }}>
            Avoid your name, birth date or a password you use on other sites. After you change it you stay signed in on this device.
          </p>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap", marginTop: "auto", paddingTop: 18 }}>
            <button type="button" className="btn-outline" style={{ padding: "9px 22px" }} onClick={onCancel} disabled={saving}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={saving} style={{ padding: "9px 26px", fontSize: "var(--font-size-base)", fontWeight: 700 }}>
              {saving ? "Updating…" : "Update password"}
            </button>
          </div>
        </div>
      </div>

    </form>
    </div>
  );
}
