/** pages/doctor/encounter/LabOrderSection.jsx — order lab tests for this consultation. Each test goes on the visit's bill (its price is the one in Billing Setup); the lab attaches the
 *  report once the patient has paid at the front desk, and it reaches the patient's My Reports. */
import { useState } from "react";
import { FlaskConical } from "lucide-react";
import { useApi } from "../../../hooks/useApi";
import { useToast } from "../../../hooks/useToast";
import apiClient from "../../../services/api.client";
import API_ENDPOINTS from "../../../config/api.config";

const chip = (bg, fg) => ({ fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 999, background: bg, color: fg, whiteSpace: "nowrap" });
const STATUS = { ordered: "Ordered", collected: "Sample taken", processing: "Processing", completed: "Report ready", cancelled: "Cancelled" };

export function LabOrderSection({ encounterId, isClosed }) {
  const { toastSuccess, toastApiError } = useToast();
  const { data: catalog } = useApi(API_ENDPOINTS.LAB.CATALOG);
  const { data: ordersData, refetch } = useApi(API_ENDPOINTS.LAB.REQUESTS, { params: { encounter_id: encounterId } });
  const orders = ordersData?.results || [];
  const ordered = new Set(orders.filter((o) => o.status !== "cancelled").map((o) => o.test));

  const [picked, setPicked] = useState([]);                       // test ids chosen, not yet ordered
  const [choice, setChoice] = useState("");
  const [urgency, setUrgency] = useState("routine");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  const available = (catalog || []).filter((t) => !ordered.has(t.id) && !picked.includes(t.id));
  const byId = Object.fromEntries((catalog || []).map((t) => [t.id, t]));
  const total = picked.reduce((n, id) => n + Number(byId[id]?.price || 0), 0);

  async function order() {
    setBusy(true);
    try {
      await apiClient.post(API_ENDPOINTS.LAB.REQUESTS, { encounter_id: Number(encounterId), tests: picked, urgency, clinical_notes: notes });
      toastSuccess("Ordered and added to the bill.");
      setPicked([]); setNotes(""); refetch();
    } catch (e) { toastApiError(e, "Could not order the tests."); }
    finally { setBusy(false); }
  }

  return (
    <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px dashed var(--color-border)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 650, marginBottom: 8 }}><FlaskConical size={16} /> Lab tests</div>

      {!isClosed && (catalog || []).length === 0 && <div style={{ color: "var(--color-text-muted)", fontSize: 13 }}>No lab tests are set up yet. Ask the lab or the hospital admin to add them.</div>}

      {!isClosed && (catalog || []).length > 0 && (
        <>
          <div style={{ display: "flex", gap: 8 }}>
            <select className="form-input" value={choice} onChange={(e) => { if (e.target.value) { setPicked((p) => [...p, Number(e.target.value)]); } setChoice(""); }} aria-label="Add a lab test">
              <option value="">Add a test…</option>
              {available.map((t) => <option key={t.id} value={t.id}>{t.name}: ₹{t.price}</option>)}
            </select>
          </div>
          {picked.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {picked.map((id) => (
                  <span key={id} style={{ ...chip("var(--color-primary-light, #e9f1ec)", "var(--color-primary)"), display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12 }}>
                    {byId[id]?.name}
                    <button type="button" aria-label={`Remove ${byId[id]?.name}`} onClick={() => setPicked((p) => p.filter((x) => x !== id))} style={{ border: "none", background: "none", cursor: "pointer", color: "inherit", padding: 0 }}>✕</button>
                  </span>
                ))}
              </div>
              <div style={{ display: "flex", gap: 8, margin: "8px 0" }}>
                <select className="form-input" value={urgency} onChange={(e) => setUrgency(e.target.value)} aria-label="Urgency" style={{ maxWidth: 130 }}>
                  <option value="routine">Routine</option><option value="urgent">Urgent</option>
                </select>
                <input aria-label="Notes for the lab (optional)" className="form-input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes for the lab (optional)" />
              </div>
              <button type="button" className="btn-primary" onClick={order} disabled={busy} style={{ fontSize: 13, padding: "6px 14px" }}>
                {busy ? "Ordering…" : `Order and add ₹${total} to the bill`}
              </button>
            </div>
          )}
        </>
      )}

      {orders.length > 0 && (
        <div style={{ display: "grid", gap: 6, marginTop: 10 }}>
          {orders.map((o) => (
            <div key={o.id} style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 13, padding: "6px 10px", border: "1px solid var(--color-border)", borderRadius: 8 }}>
              <b style={{ flex: "1 1 120px" }}>{o.test_name}</b>
              <span style={chip("#eef2ff", "#4338ca")}>{STATUS[o.status] || o.status}</span>
              <span style={o.payment_status === "paid" ? chip("#dcfce7", "#15803d") : chip("#fef3c7", "#b45309")}>{o.payment_status === "paid" ? "Paid" : "On the bill, unpaid"}</span>
              {o.status === "completed" && o.report?.file_data && <a href={o.report.file_data} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>View report</a>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default LabOrderSection;
