/** components/patient/DeleteAccountCard.jsx — the patient asks to close their account (Profile page). */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import apiClient     from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import ROUTES        from "../../config/routes.config";
import { useAuth }   from "../../hooks/useAuth";
import { useToast }  from "../../hooks/useToast";
import { labelStyle, inputStyle } from "../../styles/formStyles";

export default function DeleteAccountCard() {
  const navigate = useNavigate();
  const { logout } = useAuth();
  const { toastApiError } = useToast();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState("");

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
    <div className="card" style={{ padding: 0, marginTop: 16, overflow: "hidden" }}>
      <div style={{ padding: "14px 20px", borderBottom: "1px solid var(--color-border)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <span style={{ fontWeight: 700, fontSize: 14 }}>Delete my account</span>
        {!done && (
          <button type="button" className="btn-outline" style={{ fontSize: 11, padding: "4px 12px", color: "var(--color-error)", borderColor: "var(--color-error)" }}
            onClick={() => setOpen(o => !o)}>
            {open ? "Cancel" : "Delete account"}
          </button>
        )}
      </div>
      {done ? (
        <div style={{ padding: "16px 20px" }}>
          <p style={{ margin: "0 0 14px", fontSize: 13 }}>{done}</p>
          <button type="button" className="btn-primary" style={{ fontSize: 12, padding: "8px 18px" }} onClick={finish}>OK, sign me out</button>
        </div>
      ) : open && (
        <form onSubmit={submit} style={{ padding: "14px 20px", maxWidth: 460 }}>
          <p style={{ margin: "0 0 10px", fontSize: 13 }}>
            This closes your sign-in and removes the documents you uploaded, the health timeline built from them and your bookings. Any child whose only guardian is you is removed too.
          </p>
          <p style={{ margin: "0 0 14px", fontSize: 12, color: "var(--color-text-muted)" }}>
            Hospitals you have visited keep their own medical and billing records, with your name, date of birth, gender and mobile number. We complete the request within 2 to 5 working days. You will be signed out now.
          </p>
          <label style={labelStyle}>Enter your password to confirm</label>
          <input type="password" style={inputStyle} value={password} onChange={e => setPassword(e.target.value)} required />
          <button type="submit" disabled={saving || !password} className="btn-primary"
            style={{ width: "100%", padding: "10px 0", marginTop: 16, fontSize: 13, fontWeight: 700, background: "var(--color-error)" }}>
            {saving ? "Sending…" : "Yes, delete my account"}
          </button>
        </form>
      )}
    </div>
  );
}
