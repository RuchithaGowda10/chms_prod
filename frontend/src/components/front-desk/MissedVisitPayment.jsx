/** components/front-desk/MissedVisitPayment.jsx — what to do with money a patient already paid for a visit they missed, so a patient who turns up later is not asked to pay again.
 *
 * It uses only what billing already offers: the visit's paid amount and the hospital's usual choice (visit settle, GET), moving that money to the patient's advance
 * (visit settle, POST action "AD"), and the advance balance. The Bill window then uses the advance first, so only the difference is collected. */
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import ConfirmDialog from "../common/ConfirmDialog";
import { useToast } from "../../hooks/useToast";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import { ROUTES } from "../../config/routes.config";

export const rupees = (v) => `₹${Number(v || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export default function MissedVisitPayment({ appointmentId, patientId, patientName, onChanged, style }) {
  const { toastSuccess, toastApiError } = useToast();
  const navigate = useNavigate();
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [paid, setPaid] = useState(0);
  const [advance, setAdvance] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [visit, adv] = await Promise.all([
        apiClient.get(API_ENDPOINTS.BILLING.VISIT_SETTLE(appointmentId)),
        patientId ? apiClient.get(API_ENDPOINTS.BILLING.ADVANCES, { params: { patient_id: patientId } }) : Promise.resolve(null),
      ]);
      const v = visit.data?.data || visit.data || {};
      const a = adv ? (adv.data?.data || adv.data || {}) : {};
      setPaid(Number(v.paid) || 0);
      setAdvance(Number(a.balance) || 0);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoaded(true);
    }
  }, [appointmentId, patientId]);

  useEffect(() => { load(); }, [load]);

  async function moveToAdvance() {
    setBusy(true);
    try {
      await apiClient.post(API_ENDPOINTS.BILLING.VISIT_SETTLE(appointmentId), { action: "AD", reason: "Missed visit: kept for the patient's next appointment." });
      toastSuccess(`${rupees(paid)} moved to ${patientName ? `${patientName}'s` : "the patient's"} advance.`);
      setConfirming(false);
      await load();
      onChanged?.();
    } catch (err) {
      toastApiError(err, "Could not move the payment to the advance.");
    } finally {
      setBusy(false);
    }
  }

  if (!loaded) return <div style={{ fontSize: 12, color: "var(--color-text-muted)", ...style }}>Checking what was paid on the missed visit…</div>;
  if (failed) {
    return <div style={{ fontSize: 12, color: "var(--color-text-muted)", ...style }}>Could not check payments on the missed visit. Check Billing before collecting any money.</div>;
  }

  const box = { padding: "14px 16px", borderRadius: 10, border: "1px solid var(--color-border)", background: "var(--color-surface)", fontSize: 13, lineHeight: 1.55, ...style };

  if (paid > 0) {
    return (
      <div style={{ ...box, borderColor: "color-mix(in srgb, var(--color-warning) 40%, transparent)", background: "var(--color-warning-light)" }}>
        <div style={{ fontWeight: 700, marginBottom: 4 }}>{rupees(paid)} was paid for the missed visit and is not settled yet</div>
        <div style={{ color: "var(--color-text-secondary)" }}>
          To save the patient paying again, move it to their advance. It is used first when the new visit is billed, so only any difference is collected.
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
          <button type="button" className="btn-primary" style={{ fontSize: 12, padding: "7px 14px" }} onClick={() => setConfirming(true)}>Use it on the new visit (move to advance)</button>
          <button type="button" className="btn-outline" style={{ fontSize: 12, padding: "7px 14px" }} onClick={() => navigate(ROUTES.FRONT_DESK.BILLING)}>Refund or keep it in Billing</button>
        </div>
        {confirming && (
          <ConfirmDialog title="Move this payment to the patient's advance?" confirmLabel={`Move ${rupees(paid)}`} busy={busy}
            onCancel={() => setConfirming(false)} onConfirm={moveToAdvance}>
            <p style={{ margin: "0 0 8px" }}>{rupees(paid)} paid for the missed visit becomes {patientName ? `${patientName}'s` : "the patient's"} advance, and the missed visit's bill is closed.</p>
            <p style={{ margin: 0 }}>The new visit's bill uses the advance first. Whatever is not used stays in the advance and can still be refunded from Billing.</p>
          </ConfirmDialog>
        )}
      </div>
    );
  }

  if (advance > 0) {
    return (
      <div style={{ ...box, borderColor: "color-mix(in srgb, var(--color-success) 40%, transparent)", background: "var(--color-success-light)" }}>
        <strong>{patientName || "The patient"} has {rupees(advance)} in advance.</strong> It is used first when the new visit is billed, so only the difference is collected.
      </div>
    );
  }

  return (
    <div style={{ ...box, color: "var(--color-text-secondary)" }}>
      Nothing was paid for the missed visit (its unpaid bill was cancelled) and no advance is on file, so there is nothing to carry over. The new visit is billed in the normal way.
    </div>
  );
}
