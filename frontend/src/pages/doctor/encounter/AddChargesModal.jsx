/** pages/doctor/encounter/AddChargesModal.jsx — the doctor adds billable services (a procedure, an injection, a test) to this visit's bill. */
import { useState, useEffect } from "react";
import apiClient from "../../../services/api.client";
import API_ENDPOINTS from "../../../config/api.config";
import { useToast } from "../../../hooks/useToast";
import { X } from "lucide-react";
import { editorInputStyle as inputStyle } from "../../../styles/formStyles";

export function AddChargesModal({ encounterId, patientName, onClose }) {
  const { toastSuccess, toastApiError } = useToast();
  const [services, setServices] = useState([]);
  const [rows, setRows] = useState([{ service: "", quantity: 1 }]);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    apiClient.get(API_ENDPOINTS.BILLING.SERVICES)
      .then(r => setServices((r.data?.data || []).filter(s => !(s.package_uses > 0))))
      .catch(() => setServices([]))
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const set = (i, patch) => setRows(list => list.map((r, idx) => idx === i ? { ...r, ...patch } : r));
  const chosen = rows.filter(r => r.service);
  const total = chosen.reduce((sum, r) => {
    const s = services.find(x => String(x.billing_service_id) === String(r.service));
    return sum + (s ? Number(s.unit_price) * (Number(r.quantity) || 1) * (1 + Number(s.tax_rate) / 100) : 0);
  }, 0);

  async function submit(e) {
    e.preventDefault();
    if (chosen.length === 0) return;
    setBusy(true);
    try {
      await apiClient.post(API_ENDPOINTS.OPD.ENCOUNTER_CHARGES(encounterId), { items: chosen.map(r => ({ service: Number(r.service), quantity: Number(r.quantity) || 1 })) });
      toastSuccess("Added to the bill. Front desk will collect it.");
      onClose();
    } catch (err) {
      toastApiError(err, "Could not add the charges.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(15,23,20,0.5)", display: "grid", placeItems: "center", padding: 16 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby="charges-title"
        style={{ width: "100%", maxWidth: 520, maxHeight: "calc(100vh - 32px)", overflowY: "auto", background: "var(--color-surface)", borderRadius: 16, boxShadow: "0 24px 60px rgba(0,0,0,0.28)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "18px 22px", borderBottom: "1px solid var(--color-border)" }}>
          <div>
            <h3 id="charges-title" style={{ margin: 0, fontSize: 16 }}>Add charges to the bill</h3>
            <div style={{ fontSize: 12, color: "var(--color-text-muted)", marginTop: 2 }}>{patientName}</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" style={{ background: "none", border: "none", cursor: "pointer", color: "var(--color-text-muted)" }}><X size={18} /></button>
        </div>

        <div style={{ padding: 22, display: "grid", gap: 12 }}>
          {!loaded && <div style={{ fontSize: 13, color: "var(--color-text-muted)" }}>Loading the price list…</div>}
          {loaded && services.length === 0 && <div style={{ fontSize: 13, color: "var(--color-text-muted)" }}>The hospital has no services in its price list yet.</div>}
          {loaded && services.length > 0 && rows.map((r, i) => (
            <div key={i} style={{ display: "grid", gridTemplateColumns: "1fr 80px auto", gap: 8, alignItems: "center" }}>
              <select aria-label="Service" style={{ ...inputStyle, width: "100%" }} value={r.service} onChange={e => set(i, { service: e.target.value })}>
                <option value="">Choose a service…</option>
                {services.map(s => <option key={s.billing_service_id} value={s.billing_service_id}>{s.name} (₹{s.unit_price})</option>)}
              </select>
              <input aria-label="Quantity" style={{ ...inputStyle, width: "100%" }} type="number" min="1" value={r.quantity} onChange={e => set(i, { quantity: e.target.value })} />
              <button type="button" aria-label="Remove this row" onClick={() => setRows(list => list.length > 1 ? list.filter((_, idx) => idx !== i) : list)}
                style={{ background: "none", border: "none", cursor: "pointer", color: "var(--color-error)", fontSize: 18 }}>✕</button>
            </div>
          ))}
          {loaded && services.length > 0 && (
            <button type="button" className="btn-outline" style={{ fontSize: 12, padding: "6px 14px", justifySelf: "start" }} onClick={() => setRows(list => [...list, { service: "", quantity: 1 }])}>+ Add another</button>
          )}
          <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>These go on this visit's open bill, marked as added by you. If the bill is already paid, a new bill is made.</div>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "14px 22px", borderTop: "1px solid var(--color-border)" }}>
          <div style={{ fontSize: 13.5, fontWeight: 700 }}>Total with tax: ₹{total.toFixed(2)}</div>
          <div style={{ display: "flex", gap: 10 }}>
            <button type="button" className="btn-outline" onClick={onClose} style={{ fontSize: 13, padding: "8px 16px" }}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy || chosen.length === 0} style={{ fontSize: 13, padding: "8px 18px" }}>{busy ? "Adding…" : "Add to bill"}</button>
          </div>
        </div>
      </form>
    </div>
  );
}
