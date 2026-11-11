/** pages/front-desk/BillingPage.jsx */
import { useState, useCallback, useEffect, useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Filter, X, FileText, Wallet, Clock3, CheckCircle2 } from "lucide-react";
import FrontDeskHeader from "../../components/front-desk/FrontDeskHeader";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import { useApi }    from "../../hooks/useApi";
import { useToast }  from "../../hooks/useToast";
import apiClient     from "../../services/api.client";
import { billingApi } from "../../api";
import API_ENDPOINTS from "../../config/api.config";
import { ROUTES } from "../../config/routes.config";
import { openDataUrlInNewTab } from "../../utils/fileViewer";
import PaginationControls from "../../components/common/PaginationControls";
import ServicePicker from "../../components/front-desk/ServicePicker";
import "../../styles/arrival.css";
import { inputStyle } from "../../styles/formStyles";
import { INVOICE_STATUS_BADGE as INVOICE_BADGE } from "../../constants/badges";
import { todayLocal } from "../../utils/dates";

const TODAY = todayLocal();


const labelStyle = { display: "block", fontSize: 12, fontWeight: 600, marginBottom: 5 };

function PatientBalanceSummary({ appointmentId, patientId }) {
  const [summary, setSummary] = useState(null);
  useEffect(() => {
    if (!appointmentId && !patientId) return;
    apiClient.get(API_ENDPOINTS.BILLING.SUMMARY, { params: appointmentId ? { appointment_id: appointmentId } : { patient_id: patientId } })
      .then(r => setSummary(r.data?.data || null))
      .catch(() => setSummary(null));
  }, [appointmentId, patientId]);

  if (!summary) return null;
  const outstanding = Number(summary.grand_outstanding);

  return (
    <div style={{
      display: "flex", gap: 14, flexWrap: "wrap", fontSize: 11.5,
      padding: "8px 12px", borderRadius: 8, background: "var(--color-bg)",
      border: "1px solid var(--color-border)", marginBottom: 14,
    }}>
      {summary.billing && <span><strong>Billing:</strong> ₹{summary.billing.total} ({summary.billing.invoice_count})</span>}
      {summary.lab && <span><strong>Lab:</strong> ₹{summary.lab.total} ({summary.lab.request_count})</span>}
      {summary.pharmacy && <span><strong>Pharmacy (est.):</strong> ₹{summary.pharmacy.estimated_total}</span>}
      {outstanding > 0 && (
        <span style={{ color: "var(--color-error)", fontWeight: 700 }}>
          Outstanding across all: ₹{outstanding.toFixed(2)}
        </span>
      )}
    </div>
  );
}

function BillModal({ appointment, patient, replaces, services, onClose, onCreated }) {
  const { toastSuccess, toastApiError } = useToast();
  // A bill is for a visit (from Today's patients) or for a patient found by search, with no visit.
  const who = appointment
    ? { id: appointment.patient_id, name: appointment.patient_name }
    : { id: patient?.patient_id, name: patient?.full_name };
  const [items, setItems] = useState([]);
  const [pageNo, setPageNo] = useState(1);
  const [itemPageSize, setItemPageSize] = useState(5);
  const [saving, setSaving] = useState(false);
  const [feeNote, setFeeNote] = useState(false);
  const [consult, setConsult] = useState(null);          // the doctor's consultation line for a visit
  const [advance, setAdvance] = useState(0);             // what the patient has paid in advance
  const [useAdvance, setUseAdvance] = useState(true);
  const [packages, setPackages] = useState([]);
  const [modes, setModes] = useState([]);
  const [adv, setAdv] = useState({ open: false, amount: "", mode: "" });

  function loadAdvance() {
    if (!who.id) return;
    apiClient.get(API_ENDPOINTS.BILLING.ADVANCES, { params: { patient_id: who.id } }).then(r => setAdvance(Number(r.data?.data?.balance) || 0)).catch(() => {});
  }
  useEffect(() => {
    if (!who.id) return;
    loadAdvance();
    apiClient.get(API_ENDPOINTS.BILLING.PACKAGES, { params: { patient_id: who.id } }).then(r => setPackages((r.data?.data || []).filter(p => p.is_active && p.uses_left > 0))).catch(() => {});
    apiClient.get(API_ENDPOINTS.BILLING.PAYMENT_MODES).then(r => { const l = r.data?.data || []; setModes(l); setAdv(a => ({ ...a, mode: l[0]?.name || "" })); }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [who.id]);

  // The visit's consultation: the doctor, the fee as it was when the visit was booked, and a follow-up inside the doctor's free days costs nothing.
  useEffect(() => {
    if (!appointment?.appointment_id) return;
    apiClient.get(API_ENDPOINTS.BILLING.CONSULTATION_CHARGE, { params: { appointment_id: appointment.appointment_id } })
      .then(r => {
        const c = r.data?.data;
        if (!c) return;
        setConsult(c);
        setItems(list => list.some(it => it.consultation) ? list : [{ service: "", description: `${c.description} — Dr. ${c.doctor_name}`, quantity: 1, unit_price: c.unit_price, tax_rate: c.tax_rate, consultation: true }, ...list.filter(it => it.description || it.unit_price)]);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appointment?.appointment_id]);

  async function takeAdvance() {
    try {
      await apiClient.post(API_ENDPOINTS.BILLING.ADVANCES, { patient_id: who.id, amount: Number(adv.amount), payment_mode: adv.mode, appointment_id: appointment?.appointment_id || undefined });
      toastSuccess("Advance recorded.");
      setAdv(a => ({ ...a, open: false, amount: "" }));
      loadAdvance();
    } catch (err) {
      toastApiError(err, "Could not take the advance.");
    }
  }

  // The registration fee is charged once, on the patient's first bill: add it as the first line when it is still due.
  useEffect(() => {
    if (!who.id) return;
    apiClient.get(API_ENDPOINTS.BILLING.REGISTRATION_FEE, { params: { patient_id: who.id } })
      .then(r => {
        const fee = r.data?.data;
        if (fee?.pending) {
          setItems(list => list.some(it => it.registration) ? list : [...list.filter(it => it.description || it.unit_price), { service: String(fee.service), description: fee.description, quantity: 1, unit_price: fee.unit_price, tax_rate: fee.tax_rate, registration: true }]);
          setFeeNote(true);
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [who.id]);

  function updateItem(i, patch) {
    setItems(list => list.map((it, idx) => idx === i ? { ...it, ...patch } : it));
  }
  function pickService(i, serviceId) {
    const svc = services.find(s => String(s.billing_service_id) === String(serviceId));
    updateItem(i, {
      service: serviceId,
      description: svc?.name || "",
      unit_price: svc?.unit_price || "",
      tax_rate: svc?.tax_rate || 0,
    });
  }
  function addPicked(svc) {
    const id = String(svc.billing_service_id);
    setItems(list => (list.some(it => String(it.service) === id && !it.registration && !it.consultation)
      ? list.map(it => (String(it.service) === id && !it.registration && !it.consultation ? { ...it, quantity: Math.min(99, Number(it.quantity) + 1) } : it))
      : [...list, { service: id, description: svc.name, quantity: 1, unit_price: svc.unit_price, tax_rate: svc.tax_rate }]));
  }
  function addRow() {
    setItems(list => [...list, { service: "", description: "", quantity: 1, unit_price: "", tax_rate: 0 }]);
  }
  function removeRow(i) {
    setItems(list => list.filter((_, idx) => idx !== i));
  }

  const subtotal = items.reduce((sum, it) => sum + (Number(it.quantity) || 0) * (Number(it.unit_price) || 0), 0);
  const itemPages = Math.max(1, Math.ceil(items.length / itemPageSize));
  const itemPage = Math.min(pageNo, itemPages);
  const pageItems = items.map((it, i) => ({ it, i })).slice((itemPage - 1) * itemPageSize, itemPage * itemPageSize);
  const itemPagination = { total_pages: itemPages, has_next: itemPage < itemPages, has_previous: itemPage > 1, total_count: items.length };

  const total = items.reduce((sum, it) => {
    const qty = Number(it.quantity) || 0;
    const price = Number(it.unit_price) || 0;
    const tax = Number(it.tax_rate) || 0;
    return sum + qty * price * (1 + tax / 100);
  }, 0);

  async function handleSubmit(e) {
    e.preventDefault();
    const validItems = items.filter(it => it.description && (Number(it.unit_price) > 0 || it.consultation));
    if (validItems.length === 0) {
      toastApiError({ message: "Add at least one billable item." }, "Nothing to bill.");
      return;
    }
    setSaving(true);
    try {
      await apiClient.post(API_ENDPOINTS.BILLING.INVOICES, {
        ...(appointment ? { appointment_id: appointment.appointment_id } : { patient: who.id }),
        ...(replaces ? { replaces } : {}),
        ...(advance > 0 && useAdvance ? { use_advance: true } : {}),
        items: validItems.map(it => ({
          service: it.service || null,
          description: it.description,
          quantity: Number(it.quantity) || 1,
          unit_price: Number(it.unit_price),
          tax_rate: Number(it.tax_rate) || 0,
        })),
      });
      toastSuccess("Invoice created.");
      onCreated();
      onClose();
    } catch (err) {
      toastApiError(err, "Could not create invoice.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <div style={{ background: "var(--color-surface)", borderRadius: 16, width: "100%", maxWidth: 840, maxHeight: "90vh", overflowY: "auto", padding: 32, boxShadow: "0 20px 60px rgba(0,0,0,0.3)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Bill — {who.name}</h2>
          <button onClick={onClose} style={{ background: "none", border: "none", fontSize: 20, cursor: "pointer" }}>✕</button>
        </div>
        <div style={{ fontSize: 12, color: "var(--color-text-muted)", marginBottom: 14 }}>
          {appointment
            ? <>Doctor: <strong>Dr. {(consult?.doctor_name || appointment.doctor_name || "").replace(/^Dr\.?\s+/i, "")}</strong> · Token #{appointment.token_number}</>
            : <>{patient?.uhid}{patient?.mobile ? ` · ${patient.mobile}` : ""} · no visit linked to this bill</>}
        </div>

        <PatientBalanceSummary appointmentId={appointment?.appointment_id} patientId={appointment ? null : who.id} />
        {feeNote && (
          <div style={{ fontSize: 12, padding: "8px 12px", borderRadius: 8, background: "var(--color-accent-light)", marginBottom: 12 }}>
            The registration fee is added to this bill because the patient has not been charged it yet.
          </div>
        )}

        {replaces && (
          <div style={{ fontSize: 12, padding: "8px 12px", borderRadius: 8, background: "var(--color-info-light)", color: "var(--color-info)", marginBottom: 12 }}>
            This bill corrects a cancelled bill. It will say which bill it replaces.
          </div>
        )}
        {consult?.note && (
          <div style={{ fontSize: 12, padding: "8px 12px", borderRadius: 8, background: "var(--color-success-light)", color: "var(--color-success)", marginBottom: 12 }}>{consult.note}</div>
        )}
        {packages.length > 0 && (
          <div style={{ fontSize: 12, padding: "8px 12px", borderRadius: 8, background: "var(--color-info-light)", color: "var(--color-info)", marginBottom: 12 }}>
            {packages.map(p => `${p.name}: ${p.uses_left} use${p.uses_left === 1 ? "" : "s"} left for ${p.covers}`).join(" · ")}. Billing that service uses the package at no charge.
          </div>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", fontSize: 12.5, marginBottom: 12 }}>
          {advance > 0 ? (
            <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input type="checkbox" checked={useAdvance} onChange={e => setUseAdvance(e.target.checked)} /> Use the patient's advance of ₹{advance.toFixed(2)} on this bill
            </label>
          ) : <span style={{ color: "var(--color-text-muted)" }}>No advance on file.</span>}
          <button type="button" className="btn-outline" style={{ fontSize: 11, padding: "4px 10px" }} onClick={() => setAdv(a => ({ ...a, open: !a.open }))}>Take an advance</button>
        </div>
        {adv.open && (
          <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", padding: 10, borderRadius: 8, background: "var(--color-bg)", marginBottom: 12 }}>
            <div><label style={labelStyle}>Amount (₹)</label><input style={{ ...inputStyle, width: 120 }} type="number" min="0" step="0.01" value={adv.amount} onChange={e => setAdv(a => ({ ...a, amount: e.target.value }))} /></div>
            <div><label style={labelStyle}>Mode</label>
              <select style={{ ...inputStyle, width: 130 }} value={adv.mode} onChange={e => setAdv(a => ({ ...a, mode: e.target.value }))}>{modes.map(m => <option key={m.list_item_id} value={m.name}>{m.name}</option>)}</select>
            </div>
            <button type="button" className="btn-primary" style={{ fontSize: 12, padding: "8px 14px" }} disabled={!(Number(adv.amount) > 0)} onClick={takeAdvance}>Save advance</button>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="arv-addrow" style={{ marginTop: 0 }}>
            <div style={{ flex: "1 1 260px", minWidth: 0 }}>
              <ServicePicker services={services.filter(s => !s.is_registration_fee)} onPick={addPicked} />
            </div>
            <button type="button" onClick={addRow} className="btn-outline" style={{ fontSize: 12.5, padding: "0 14px", minHeight: 42 }}>+ Custom item</button>
          </div>

          <div style={{ overflowX: "auto" }}>
            <table className="arv-table">
              <thead><tr><th scope="col">Service</th><th scope="col" className="num">Qty</th><th scope="col" className="num">Price</th><th scope="col" className="num">Tax</th><th scope="col" className="num">Amount</th><th scope="col"><span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Remove</span></th></tr></thead>
              <tbody>
                {items.length === 0 && <tr><td colSpan={6} style={{ color: "var(--color-text-muted)" }}>Nothing on the bill yet. Search the price list above to add a service.</td></tr>}
                {pageItems.map(({ it, i }) => {
                  const custom = !it.service && !it.registration && !it.consultation;
                  const base = (Number(it.quantity) || 0) * (Number(it.unit_price) || 0);
                  const tax = Math.round(base * (Number(it.tax_rate) || 0)) / 100;
                  return (
                    <tr key={i}>
                      <td>{custom
                        ? <input style={{ ...inputStyle, minWidth: 150 }} placeholder="Description" aria-label="Description" value={it.description} onChange={e => updateItem(i, { description: e.target.value })} />
                        : <><b>{it.description}</b>{it.registration && <div className="arv-hint">Charged once, on the first bill</div>}</>}</td>
                      <td className="num"><input className="arv-qty" type="number" min="1" max="99" aria-label={`Quantity of ${it.description || "item"}`} value={it.quantity} disabled={it.registration || it.consultation}
                        onChange={e => updateItem(i, { quantity: Math.max(1, Math.min(99, Number(e.target.value) || 1)) })} /></td>
                      <td className="num">{custom
                        ? <input className="arv-qty" style={{ width: 90 }} type="number" min="0" step="0.01" aria-label="Unit price" value={it.unit_price} onChange={e => updateItem(i, { unit_price: e.target.value })} />
                        : `₹${Number(it.unit_price || 0).toLocaleString("en-IN")}`}</td>
                      <td className="num">{custom
                        ? <input className="arv-qty" style={{ width: 70 }} type="number" min="0" max="100" step="0.01" aria-label="Tax percent" value={it.tax_rate} onChange={e => updateItem(i, { tax_rate: e.target.value })} />
                        : Number(it.tax_rate) > 0 ? <>{Number(it.tax_rate)}%<div className="arv-hint" style={{ marginTop: 0 }}>₹{tax}</div></> : <span style={{ color: "var(--color-text-muted)" }}>None</span>}</td>
                      <td className="num"><b>₹{(base + tax).toLocaleString("en-IN", { maximumFractionDigits: 2 })}</b></td>
                      <td><button type="button" className="arv-iconbtn" aria-label={`Remove ${it.description || "item"}`} onClick={() => removeRow(i)}>✕</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {items.length > 5 && (
            <PaginationControls pagination={itemPagination} page={itemPage} pageSize={itemPageSize} pageSizeOptions={[5, 10, 25]} onPageChange={setPageNo} onPageSizeChange={(n) => { setItemPageSize(n); setPageNo(1); }} />
          )}

          <div style={{ maxWidth: 340, marginLeft: "auto", marginTop: 12 }}>
            <div className="arv-sumrow"><span>Subtotal</span><span>₹{subtotal.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span></div>
            <div className="arv-sumrow"><span>Tax</span><span>₹{(total - subtotal).toLocaleString("en-IN", { maximumFractionDigits: 2 })}</span></div>
            <div className="arv-total"><span>TOTAL</span><strong>₹{total.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</strong></div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 20, paddingTop: 16, borderTop: "1.5px solid var(--color-border)" }}>
            <button type="button" onClick={onClose} className="btn-outline" style={{ padding: "9px 18px" }}>Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary" style={{ padding: "9px 18px" }}>{saving ? "Creating…" : "Create Invoice"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function PaymentModal({ invoice, onClose, onRecorded }) {
  const { toastSuccess, toastApiError } = useToast();
  const outstanding = Number(invoice.total_amount) - Number(invoice.paid_amount);
  const [amount, setAmount] = useState(outstanding > 0 ? outstanding.toFixed(2) : "0");
  const [modes, setModes] = useState([]);
  const [mode, setMode] = useState("");
  const [ref, setRef] = useState("");
  const [saving, setSaving] = useState(false);
  const [extraToAdvance, setExtraToAdvance] = useState(false);
  const [thirdParty, setThirdParty] = useState(false);
  const [advance, setAdvance] = useState(0);

  useEffect(() => {
    apiClient.get(API_ENDPOINTS.BILLING.ADVANCES, { params: { patient_id: invoice.patient } }).then(r => setAdvance(Number(r.data?.data?.balance) || 0)).catch(() => {});
  }, [invoice.patient]);

  async function useTheAdvance() {
    setSaving(true);
    try {
      await apiClient.post(API_ENDPOINTS.BILLING.ADVANCE_APPLY, { invoice_id: invoice.invoice_id });
      toastSuccess("Advance used.");
      onRecorded();
      onClose();
    } catch (err) {
      toastApiError(err, "Could not use the advance.");
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    apiClient.get(API_ENDPOINTS.BILLING.PAYMENT_MODES)
      .then(r => {
        const list = r.data?.data || [];
        setModes(list);
        if (list.length) setMode(list[0].name);
      })
      .catch(() => {});
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await billingApi.recordPayment({
        invoice: invoice.invoice_id,
        amount: Number(amount),
        payment_mode: mode,
        transaction_ref: ref,
        ...(extraToAdvance ? { excess_to_advance: true } : {}),
        ...(thirdParty ? { is_third_party: true } : {}),
      });
      toastSuccess("Payment recorded.");
      onRecorded();
      onClose();
    } catch (err) {
      toastApiError(err, "Could not record payment.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <div style={{ background: "var(--color-surface)", borderRadius: 16, width: "100%", maxWidth: 420, padding: 32, boxShadow: "0 20px 60px rgba(0,0,0,0.3)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Record Payment</h2>
          <button onClick={onClose} style={{ background: "none", border: "none", fontSize: 20, cursor: "pointer" }}>✕</button>
        </div>
        <div style={{ fontSize: 12, color: "var(--color-text-muted)", marginBottom: 18 }}>
          {invoice.invoice_number} · Outstanding: ₹{outstanding.toFixed(2)}
        </div>
        <form onSubmit={handleSubmit}>
          <div style={{ display: "grid", gap: 14 }}>
            <div><label style={labelStyle}>Amount (₹)</label>
              <input style={inputStyle} type="number" min="0" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} required />
            </div>
            {Number(amount) > 0 && Number(amount) < outstanding - 0.004 && (
              <div style={{ fontSize: 12, padding: "8px 12px", borderRadius: 8, background: "var(--color-warning-light)", color: "var(--color-warning)" }}>
                Part payment: ₹{(outstanding - Number(amount)).toLocaleString("en-IN", { maximumFractionDigits: 2 })} will stay due and can be paid later.
              </div>
            )}
            <div><label style={labelStyle}>Payment Mode</label>
              <select style={inputStyle} value={mode} onChange={e => setMode(e.target.value)}>
                {modes.map(m => <option key={m.list_item_id} value={m.name}>{m.name}</option>)}
              </select>
            </div>
            <div><label style={labelStyle}>Transaction Ref (optional)</label>
              <input style={inputStyle} value={ref} onChange={e => setRef(e.target.value)} placeholder="UPI/txn ID" />
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, cursor: "pointer" }}>
              <input type="checkbox" checked={extraToAdvance} onChange={e => setExtraToAdvance(e.target.checked)} /> If the patient pays more than is due, keep the extra as advance
            </label>
            {Number(invoice.payer_amount) > 0 && (
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, cursor: "pointer" }}>
                <input type="checkbox" checked={thirdParty} onChange={e => setThirdParty(e.target.checked)} /> This is paid by {invoice.payer_name || "the payer"}, not the patient
              </label>
            )}
            {advance > 0 && outstanding > 0 && (
              <button type="button" className="btn-outline" disabled={saving} onClick={useTheAdvance} style={{ fontSize: 12, padding: "7px 12px" }}>
                Use the patient's advance (₹{advance.toFixed(2)})
              </button>
            )}
          </div>
          <div style={{ display: "flex", gap: 10, marginTop: 22 }}>
            <button type="button" onClick={onClose} className="btn-outline" style={{ flex: 1, padding: "9px 0" }}>Cancel</button>
            <button type="submit" disabled={saving} className="btn-primary" style={{ flex: 2, padding: "9px 0" }}>
              {saving ? "Recording…" : "Record Payment"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function InvoiceDetailModal({ invoiceId, onClose, onChanged, onReplace }) {
  const { toastSuccess, toastApiError } = useToast();
  const [invoice, setInvoice] = useState(null);
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [discount, setDiscount] = useState("");
  const [savingDiscount, setSavingDiscount] = useState(false);
  const [newItem, setNewItem] = useState({ service: "", description: "", quantity: 1, unit_price: "", tax_rate: 0 });
  const [addingItem, setAddingItem] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [discountReason, setDiscountReason] = useState("");
  const [editLine, setEditLine] = useState(null);       // { line_id, description, quantity, unit_price, tax_rate, reason }
  const [removeLine, setRemoveLine] = useState(null);   // { line_id, description, reason }
  const [lineBusy, setLineBusy] = useState(false);
  const [refund, setRefund] = useState(null);           // { payment_id, amount, reason }
  const [cancelling, setCancelling] = useState(null);   // { reason }
  const [payer, setPayer] = useState({ name: "", amount: "" });
  const [moneyBusy, setMoneyBusy] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      apiClient.get(API_ENDPOINTS.BILLING.INVOICE(invoiceId)),
      apiClient.get(API_ENDPOINTS.BILLING.SERVICES),
    ]).then(([invRes, svcRes]) => {
      const inv = invRes.data?.data;
      setInvoice(inv);
      setDiscount(inv?.discount_amount ?? "0");
      setDiscountReason(inv?.discount_reason || "");
      setPayer({ name: inv?.payer_name || "", amount: inv && Number(inv.payer_amount) > 0 ? String(inv.payer_amount) : "" });
      setServices(svcRes.data?.data || []);
    }).catch(() => setInvoice(null))
      .finally(() => setLoading(false));
  }, [invoiceId]);
  useEffect(() => { load(); }, [load]);

  async function saveDiscount() {
    setSavingDiscount(true);
    try {
      await apiClient.patch(API_ENDPOINTS.BILLING.INVOICE(invoiceId), { discount_amount: Number(discount) || 0, discount_reason: discountReason });
      toastSuccess("Discount applied.");
      load();
      onChanged();
    } catch (err) {
      toastApiError(err, "Could not apply discount.");
    } finally {
      setSavingDiscount(false);
    }
  }

  function pickService(serviceId) {
    const svc = services.find(s => String(s.billing_service_id) === String(serviceId));
    setNewItem({
      service: serviceId,
      description: svc?.name || "",
      quantity: 1,
      unit_price: svc?.unit_price || "",
      tax_rate: svc?.tax_rate || 0,
    });
  }

  async function addItem(e) {
    e.preventDefault();
    if (!newItem.description || !Number(newItem.unit_price)) return;
    setAddingItem(true);
    try {
      await apiClient.post(API_ENDPOINTS.BILLING.INVOICE_ITEMS(invoiceId), {
        service: newItem.service || null,
        description: newItem.description,
        quantity: Number(newItem.quantity) || 1,
        unit_price: Number(newItem.unit_price),
        tax_rate: Number(newItem.tax_rate) || 0,
      });
      toastSuccess("Item added.");
      setNewItem({ service: "", description: "", quantity: 1, unit_price: "", tax_rate: 0 });
      load();
      onChanged();
    } catch (err) {
      toastApiError(err, "Could not add item.");
    } finally {
      setAddingItem(false);
    }
  }

  const canEdit = invoice && (invoice.status === "draft" || invoice.status === "issued");
  // A line can be changed only while nothing has been paid on the bill; after a payment, refund first.
  const canEditLines = canEdit && Number(invoice.paid_amount) === 0;

  async function saveLine() {
    if (!editLine.reason.trim()) { toastApiError({ message: "Give a reason for the change." }, "Reason needed."); return; }
    setLineBusy(true);
    try {
      await apiClient.patch(API_ENDPOINTS.BILLING.INVOICE_ITEM(invoiceId, editLine.line_id), {
        description: editLine.description, quantity: Number(editLine.quantity) || 1, unit_price: Number(editLine.unit_price), tax_rate: Number(editLine.tax_rate) || 0, reason: editLine.reason,
      });
      toastSuccess("Line updated.");
      setEditLine(null);
      load();
      onChanged();
    } catch (err) {
      toastApiError(err, "Could not change the line.");
    } finally {
      setLineBusy(false);
    }
  }

  async function giveRefund() {
    if (!refund.reason.trim()) { toastApiError({ message: "Give a reason for the refund." }, "Reason needed."); return; }
    setMoneyBusy(true);
    try {
      await apiClient.post(API_ENDPOINTS.BILLING.REFUNDS, { payment_id: refund.payment_id, amount: Number(refund.amount), reason: refund.reason });
      toastSuccess("Refunded.");
      setRefund(null);
      load();
      onChanged();
    } catch (err) {
      toastApiError(err, "Could not refund.");
    } finally {
      setMoneyBusy(false);
    }
  }

  async function cancelBill() {
    if (!cancelling.reason.trim()) { toastApiError({ message: "Give a reason for cancelling the bill." }, "Reason needed."); return; }
    setMoneyBusy(true);
    try {
      await apiClient.patch(API_ENDPOINTS.BILLING.INVOICE(invoiceId), { status: "cancelled", cancel_reason: cancelling.reason });
      toastSuccess("Bill cancelled.");
      setCancelling(null);
      load();
      onChanged();
    } catch (err) {
      toastApiError(err, "Could not cancel the bill.");
    } finally {
      setMoneyBusy(false);
    }
  }

  async function savePayer() {
    setMoneyBusy(true);
    try {
      await apiClient.patch(API_ENDPOINTS.BILLING.INVOICE(invoiceId), { payer_name: payer.name, payer_amount: Number(payer.amount) || 0 });
      toastSuccess("Saved.");
      load();
      onChanged();
    } catch (err) {
      toastApiError(err, "Could not save the payer's share.");
    } finally {
      setMoneyBusy(false);
    }
  }

  async function confirmRemoveLine() {
    if (!removeLine.reason.trim()) { toastApiError({ message: "Give a reason for removing the line." }, "Reason needed."); return; }
    setLineBusy(true);
    try {
      await apiClient.delete(API_ENDPOINTS.BILLING.INVOICE_ITEM(invoiceId, removeLine.line_id), { data: { reason: removeLine.reason } });
      toastSuccess("Line removed.");
      setRemoveLine(null);
      load();
      onChanged();
    } catch (err) {
      toastApiError(err, "Could not remove the line.");
    } finally {
      setLineBusy(false);
    }
  }

  async function downloadPdf() {
    const win = window.open("", "_blank");
    setPdfLoading(true);
    try {
      const res = await apiClient.get(API_ENDPOINTS.BILLING.INVOICE_PDF(invoiceId));
      const data = res.data?.data || res.data;
      if (data?.file_data) {
        openDataUrlInNewTab(win, data.file_data);
      } else if (win) {
        win.close();
      }
    } catch (err) {
      toastApiError(err, "Could not generate the invoice PDF.");
      if (win) win.close();
    } finally {
      setPdfLoading(false);
    }
  }

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <div style={{ background: "var(--color-surface)", borderRadius: 16, width: "100%", maxWidth: 640, maxHeight: "90vh", overflowY: "auto", padding: 32, boxShadow: "0 20px 60px rgba(0,0,0,0.3)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>{invoice?.invoice_number || "Invoice"}</h2>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            {invoice && (
              <button type="button" onClick={downloadPdf} disabled={pdfLoading}
                className="btn-outline" style={{ fontSize: 12, padding: "6px 14px" }}>
                {pdfLoading ? "Preparing…" : "Print / PDF"}
              </button>
            )}
            <button onClick={onClose} style={{ background: "none", border: "none", fontSize: 20, cursor: "pointer" }}>✕</button>
          </div>
        </div>

        {loading || !invoice ? (
          <div style={{ padding: 32, textAlign: "center", color: "var(--color-text-muted)" }}>Loading…</div>
        ) : (
          <>
            <span className={`badge ${INVOICE_BADGE[invoice.status] || "badge--neutral"}`}>{invoice.status?.replace("_", " ")}</span>
            {invoice.replaces_number && <span style={{ marginLeft: 8, fontSize: 12, color: "var(--color-text-muted)" }}>Replaces {invoice.replaces_number}</span>}
            {invoice.status === "cancelled" && (
              <div style={{ marginTop: 10, fontSize: 12.5, padding: "8px 12px", borderRadius: 8, background: "var(--color-error-light)", color: "var(--color-error)" }}>
                Cancelled{invoice.cancel_reason ? `: ${invoice.cancel_reason}` : ""}
                {onReplace && <button type="button" className="btn-outline" style={{ marginLeft: 10, fontSize: 11, padding: "3px 10px" }} onClick={() => onReplace(invoice)}>Make a corrected bill</button>}
              </div>
            )}

            <div style={{ marginTop: 18, marginBottom: 6, fontSize: 12, fontWeight: 700, color: "var(--color-text-muted)" }}>ITEMS</div>
            <div style={{ display: "grid", gap: 6, marginBottom: 14 }}>
              {(invoice.items || []).map((it, idx) => (
                <div key={it.line_id || idx} style={{ borderBottom: "1px solid var(--color-border)", padding: "6px 0" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13, gap: 8 }}>
                    <span>{it.description} {it.quantity > 1 && `× ${it.quantity}`}</span>
                    <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      ₹{it.total}{Number(it.tax_rate) > 0 && ` (+${it.tax_rate}% tax)`}
                      {canEditLines && (
                        <>
                          <button type="button" title="Edit this line" aria-label={`Edit ${it.description}`}
                            onClick={() => { setRemoveLine(null); setEditLine({ line_id: it.line_id, description: it.description, quantity: it.quantity, unit_price: it.unit_price, tax_rate: it.tax_rate, reason: "" }); }}
                            style={{ background: "none", border: "none", cursor: "pointer", fontSize: 11, fontWeight: 600, color: "var(--color-primary)" }}>Edit</button>
                          <button type="button" title="Remove this line" aria-label={`Remove ${it.description}`}
                            onClick={() => { setEditLine(null); setRemoveLine({ line_id: it.line_id, description: it.description, reason: "" }); }}
                            style={{ background: "none", border: "none", cursor: "pointer", fontSize: 11, fontWeight: 600, color: "var(--color-error)" }}>Remove</button>
                        </>
                      )}
                    </span>
                  </div>
                  {editLine && editLine.line_id === it.line_id && (
                    <div style={{ display: "grid", gap: 6, marginTop: 8, padding: 10, borderRadius: 8, background: "var(--color-bg)" }}>
                      <div style={{ display: "grid", gridTemplateColumns: "1.6fr 0.5fr 0.8fr 0.6fr", gap: 6 }}>
                        <input style={inputStyle} aria-label="Description" value={editLine.description} onChange={e => setEditLine(f => ({ ...f, description: e.target.value }))} />
                        <input style={inputStyle} aria-label="Quantity" type="number" min="1" value={editLine.quantity} onChange={e => setEditLine(f => ({ ...f, quantity: e.target.value }))} />
                        <input style={inputStyle} aria-label="Unit price" type="number" min="0" step="0.01" value={editLine.unit_price} onChange={e => setEditLine(f => ({ ...f, unit_price: e.target.value }))} />
                        <input style={inputStyle} aria-label="Tax percent" type="number" min="0" step="0.01" value={editLine.tax_rate} onChange={e => setEditLine(f => ({ ...f, tax_rate: e.target.value }))} />
                      </div>
                      <input style={inputStyle} aria-label="Reason for the change" placeholder="Reason for the change (required)" value={editLine.reason} onChange={e => setEditLine(f => ({ ...f, reason: e.target.value }))} />
                      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                        <button type="button" className="btn-outline" style={{ fontSize: 11, padding: "5px 12px" }} onClick={() => setEditLine(null)}>Cancel</button>
                        <button type="button" className="btn-primary" style={{ fontSize: 11, padding: "5px 12px" }} disabled={lineBusy} onClick={saveLine}>{lineBusy ? "Saving…" : "Save change"}</button>
                      </div>
                    </div>
                  )}
                  {removeLine && removeLine.line_id === it.line_id && (
                    <div style={{ display: "grid", gap: 6, marginTop: 8, padding: 10, borderRadius: 8, background: "var(--color-error-light)" }}>
                      <input style={inputStyle} aria-label="Reason for removing" placeholder="Why is this line removed? (required)" value={removeLine.reason} onChange={e => setRemoveLine(f => ({ ...f, reason: e.target.value }))} />
                      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                        <button type="button" className="btn-outline" style={{ fontSize: 11, padding: "5px 12px" }} onClick={() => setRemoveLine(null)}>Keep it</button>
                        <button type="button" disabled={lineBusy} onClick={confirmRemoveLine}
                          style={{ fontSize: 11, padding: "5px 12px", borderRadius: 8, border: "none", cursor: "pointer", background: "var(--color-error)", color: "#fff", fontWeight: 600 }}>{lineBusy ? "Removing…" : "Remove line"}</button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
              {(invoice.items || []).length === 0 && <div style={{ fontSize: 12, color: "var(--color-text-muted)", fontStyle: "italic" }}>No items.</div>}
            </div>

            {canEdit && (
              <form onSubmit={addItem} style={{ display: "grid", gridTemplateColumns: "1.4fr 0.6fr 0.8fr 0.6fr auto", gap: 8, alignItems: "end", marginBottom: 18, padding: 10, borderRadius: 8, background: "var(--color-bg)" }}>
                <div>
                  <select style={inputStyle} value={newItem.service} onChange={e => e.target.value ? pickService(e.target.value) : setNewItem(f => ({ ...f, service: "" }))}>
                    <option value="">Custom item</option>
                    {services.map(s => <option key={s.billing_service_id} value={s.billing_service_id}>{s.name} (₹{s.unit_price})</option>)}
                  </select>
                  {!newItem.service && (
                    <input style={{ ...inputStyle, marginTop: 6 }} placeholder="Description" value={newItem.description}
                      onChange={e => setNewItem(f => ({ ...f, description: e.target.value }))} />
                  )}
                </div>
                <input style={inputStyle} type="number" min="1" value={newItem.quantity} placeholder="Qty"
                  onChange={e => setNewItem(f => ({ ...f, quantity: e.target.value }))} />
                <input style={inputStyle} type="number" min="0" step="0.01" value={newItem.unit_price} placeholder="Price"
                  onChange={e => setNewItem(f => ({ ...f, unit_price: e.target.value }))} />
                <input style={inputStyle} type="number" min="0" step="0.01" value={newItem.tax_rate} placeholder="Tax %"
                  onChange={e => setNewItem(f => ({ ...f, tax_rate: e.target.value }))} />
                <button type="submit" disabled={addingItem} className="btn-outline" style={{ fontSize: 12, padding: "8px 12px" }}>
                  {addingItem ? "…" : "+ Add"}
                </button>
              </form>
            )}

            <div style={{ display: "grid", gap: 4, fontSize: 13, marginBottom: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}><span>Subtotal</span><span>₹{invoice.subtotal}</span></div>
              <div style={{ display: "flex", justifyContent: "space-between" }}><span>Tax</span><span>₹{invoice.tax_amount}</span></div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span>Discount</span>
                {canEdit ? (
                  <span style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <input style={{ ...inputStyle, width: 90, padding: "5px 8px" }} type="number" min="0" step="0.01"
                      value={discount} onChange={e => setDiscount(e.target.value)} />
                    {Number(discount) > 0 && (
                      <input style={{ ...inputStyle, width: 150, padding: "5px 8px" }} aria-label="Reason for the discount" placeholder="Reason (required)"
                        value={discountReason} onChange={e => setDiscountReason(e.target.value)} />
                    )}
                    <button type="button" onClick={saveDiscount} disabled={savingDiscount} className="btn-outline" style={{ fontSize: 11, padding: "5px 10px" }}>
                      {savingDiscount ? "…" : "Apply"}
                    </button>
                  </span>
                ) : <span>₹{invoice.discount_amount}{invoice.discount_reason && <span style={{ color: "var(--color-text-muted)" }}> ({invoice.discount_reason})</span>}</span>}
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 14, borderTop: "1.5px solid var(--color-border)", paddingTop: 6, marginTop: 4 }}>
                <span>Total</span><span>₹{invoice.total_amount}</span>
              </div>
              {Number(invoice.payer_amount) > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", color: "var(--color-text-muted)" }}>
                  <span>Covered by {invoice.payer_name}</span><span>₹{invoice.payer_amount} · patient owes ₹{invoice.patient_due}</span>
                </div>
              )}
              <div style={{ display: "flex", justifyContent: "space-between", color: "var(--color-text-muted)" }}>
                <span>Paid (after refunds)</span><span>₹{invoice.paid_amount}</span>
              </div>
            </div>

            {canEdit && (
              <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", padding: 10, borderRadius: 8, background: "var(--color-bg)", marginBottom: 14 }}>
                <div style={{ flex: "1 1 160px" }}><label style={labelStyle}>Insurer or company covering part</label>
                  <input style={{ ...inputStyle, width: "100%" }} maxLength={100} placeholder="Name (optional)" value={payer.name} onChange={e => setPayer(p => ({ ...p, name: e.target.value }))} /></div>
                <div><label style={labelStyle}>Their share (₹)</label>
                  <input style={{ ...inputStyle, width: 110 }} type="number" min="0" step="0.01" value={payer.amount} onChange={e => setPayer(p => ({ ...p, amount: e.target.value }))} /></div>
                <button type="button" className="btn-outline" style={{ fontSize: 11, padding: "7px 12px" }} disabled={moneyBusy} onClick={savePayer}>Save</button>
              </div>
            )}

            {(invoice.payments || []).length > 0 && (
              <>
                <div style={{ marginBottom: 6, fontSize: 12, fontWeight: 700, color: "var(--color-text-muted)" }}>PAYMENTS</div>
                <div style={{ display: "grid", gap: 4, marginBottom: 14 }}>
                  {invoice.payments.map(p => (
                    <div key={p.payment_id}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5, gap: 8 }}>
                        <span style={{ color: p.kind === "RF" ? "var(--color-error)" : "inherit" }}>
                          {p.kind === "RF" ? "Refund" : "Payment"} · {p.payment_mode}{p.transaction_ref && ` · ${p.transaction_ref}`}{p.is_third_party && " · payer"}{p.reason && ` · ${p.reason}`}
                        </span>
                        <span style={{ display: "flex", alignItems: "center", gap: 8, color: p.kind === "RF" ? "var(--color-error)" : "inherit" }}>
                          {p.kind === "RF" ? "−" : ""}₹{p.amount}
                          {p.kind === "PA" && Number(p.refundable) > 0 && invoice.status !== "cancelled" && (
                            <button type="button" onClick={() => setRefund({ payment_id: p.payment_id, amount: p.refundable, reason: "" })}
                              style={{ background: "none", border: "none", cursor: "pointer", fontSize: 11, fontWeight: 600, color: "var(--color-error)" }}>Refund</button>
                          )}
                        </span>
                      </div>
                      {refund && refund.payment_id === p.payment_id && (
                        <div style={{ display: "grid", gap: 6, marginTop: 6, padding: 10, borderRadius: 8, background: "var(--color-error-light)" }}>
                          <div style={{ display: "grid", gridTemplateColumns: "0.5fr 1.5fr", gap: 6 }}>
                            <input style={inputStyle} type="number" min="0" step="0.01" aria-label="Refund amount" value={refund.amount} onChange={e => setRefund(r => ({ ...r, amount: e.target.value }))} />
                            <input style={inputStyle} aria-label="Reason for the refund" placeholder="Reason (required)" value={refund.reason} onChange={e => setRefund(r => ({ ...r, reason: e.target.value }))} />
                          </div>
                          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                            <button type="button" className="btn-outline" style={{ fontSize: 11, padding: "5px 12px" }} onClick={() => setRefund(null)}>Cancel</button>
                            <button type="button" disabled={moneyBusy} onClick={giveRefund}
                              style={{ fontSize: 11, padding: "5px 12px", borderRadius: 8, border: "none", cursor: "pointer", background: "var(--color-error)", color: "#fff", fontWeight: 600 }}>{moneyBusy ? "Refunding…" : "Give refund"}</button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}

            {invoice.status !== "cancelled" && (
              <div style={{ marginBottom: 14 }}>
                {Number(invoice.paid_amount) > 0 ? (
                  <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>To cancel this bill, refund the payments on it first.</div>
                ) : cancelling ? (
                  <div style={{ display: "grid", gap: 6, padding: 10, borderRadius: 8, background: "var(--color-error-light)" }}>
                    <input style={inputStyle} aria-label="Reason for cancelling" placeholder="Why is this bill cancelled? (required)" value={cancelling.reason} onChange={e => setCancelling({ reason: e.target.value })} />
                    <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                      <button type="button" className="btn-outline" style={{ fontSize: 11, padding: "5px 12px" }} onClick={() => setCancelling(null)}>Keep the bill</button>
                      <button type="button" disabled={moneyBusy} onClick={cancelBill}
                        style={{ fontSize: 11, padding: "5px 12px", borderRadius: 8, border: "none", cursor: "pointer", background: "var(--color-error)", color: "#fff", fontWeight: 600 }}>{moneyBusy ? "Cancelling…" : "Cancel the bill"}</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => setCancelling({ reason: "" })} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 12, fontWeight: 600, color: "var(--color-error)", padding: 0 }}>Cancel this bill…</button>
                )}
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button type="button" onClick={onClose} className="btn-outline" style={{ padding: "9px 18px" }}>Close</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ── a cancelled or missed visit that has money paid on it: refund it, move it to the patient's advance, or keep it ──
const SETTLE_CHOICES = [["RF", "Refund it"], ["AD", "Move to advance"], ["RT", "Keep it"]];

function SettleRow({ visit, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const [choice, setChoice] = useState(null);
  const [busy, setBusy] = useState(false);
  const a = visit.appointment;

  async function confirm() {
    setBusy(true);
    try {
      await apiClient.post(API_ENDPOINTS.BILLING.VISIT_SETTLE(a.appointment_id), { action: choice });
      toastSuccess("Done.");
      setChoice(null);
      onDone();
    } catch (err) {
      toastApiError(err, "Could not settle the money.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", padding: "12px 20px", borderBottom: "1px solid var(--color-border)" }}>
      <div>
        <div style={{ fontWeight: 600, fontSize: 13 }}>{a.patient_name} <span className="badge badge--neutral" style={{ marginLeft: 6, fontSize: 10 }}>{a.status === "no_show" ? "Did not come" : "Cancelled"}</span></div>
        <div style={{ fontSize: 11, color: "var(--color-text-muted)" }}>Token #{a.token_number} · {a.doctor_name} · ₹{visit.paid.toFixed(2)} paid</div>
      </div>
      {choice ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
          <span>{SETTLE_CHOICES.find(c => c[0] === choice)[1]}: ₹{visit.paid.toFixed(2)}?</span>
          <button className="btn-outline" style={{ fontSize: 11, padding: "5px 12px" }} onClick={() => setChoice(null)}>No</button>
          <button className="btn-primary" style={{ fontSize: 11, padding: "5px 12px" }} disabled={busy} onClick={confirm}>{busy ? "Working…" : "Yes"}</button>
        </div>
      ) : (
        <div style={{ display: "flex", gap: 8 }}>
          {SETTLE_CHOICES.map(([code, label]) => <button key={code} className="btn-outline" style={{ fontSize: 11, padding: "5px 12px" }} onClick={() => setChoice(code)}>{label}</button>)}
        </div>
      )}
    </div>
  );
}

function ChangeDoctorModal({ appointment, onClose, onChanged }) {
  const { toastSuccess, toastApiError } = useToast();
  const [doctors, setDoctors] = useState([]);
  const [doctorId, setDoctorId] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiClient.get(API_ENDPOINTS.ORG.DOCTORS).then(r => {
      const list = r.data?.data?.results || r.data?.data || [];
      setDoctors(list.filter(d => String(d.staff_user_id) !== String(appointment.doctor_id)));
    }).catch(() => {});
  }, [appointment.doctor_id]);

  async function submit(e) {
    e.preventDefault();
    if (!doctorId) return;
    setBusy(true);
    try {
      const { data } = await apiClient.post(API_ENDPOINTS.OPD.APPOINTMENT_CHANGE_DOCTOR(appointment.appointment_id), { doctor_id: Number(doctorId) });
      const paid = data?.bills_with_money || [];
      toastSuccess(paid.length ? `Doctor changed. ${paid.map(b => b.invoice_number).join(", ")} already has money on it: settle the difference by hand.` : "Doctor changed. Unpaid bills follow the new fee.");
      onChanged();
      onClose();
    } catch (err) {
      toastApiError(err, "Could not change the doctor.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <form onSubmit={submit} style={{ background: "var(--color-surface)", borderRadius: 16, width: "100%", maxWidth: 420, padding: 28, boxShadow: "0 20px 60px rgba(0,0,0,0.3)" }}>
        <h2 style={{ margin: "0 0 6px", fontSize: 18 }}>Change doctor</h2>
        <div style={{ fontSize: 12, color: "var(--color-text-muted)", marginBottom: 16 }}>{appointment.patient_name} · now with {appointment.doctor_name}. The consultation fee follows the new doctor on bills that have no payment yet.</div>
        <label style={labelStyle} htmlFor="new-doctor">New doctor</label>
        <select id="new-doctor" style={inputStyle} value={doctorId} onChange={e => setDoctorId(e.target.value)}>
          <option value="">Choose…</option>
          {doctors.map(d => <option key={d.staff_user_id} value={d.staff_user_id}>{`${d.first_name || ""} ${d.last_name || ""}`.trim() || d.email}{d.specialisation ? ` · ${d.specialisation}` : ""}</option>)}
        </select>
        <div style={{ display: "flex", gap: 10, marginTop: 20 }}>
          <button type="button" className="btn-outline" onClick={onClose} style={{ flex: 1, padding: "9px 0" }}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={!doctorId || busy} style={{ flex: 2, padding: "9px 0" }}>{busy ? "Changing…" : "Change doctor"}</button>
        </div>
      </form>
    </div>
  );
}

export default function BillingPage() {
  const { toastApiError } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  // Arriving from the OPD Queue's "Bill" button for one specific patient —
  const [billModal, setBillModal] = useState(() =>
    location.state?.appointment ? { appointment: location.state.appointment } : location.state?.patient ? { patient: location.state.patient } : null);
  const [payModal, setPayModal] = useState(null);
  const [detailModalId, setDetailModalId] = useState(null);
  const [doctorModal, setDoctorModal] = useState(null);

  useEffect(() => {
    if (location.state) navigate(location.pathname, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { data: apptData, isLoading: apptLoading, refetch: refetchAppts } =
    useApi(API_ENDPOINTS.OPD.APPOINTMENTS, { params: { date: TODAY, page_size: 100 } });
  const allAppointments = apptData?.results || [];
  const appointments = allAppointments.filter(a => a.status !== "cancelled");

  const { data: invData, isLoading: invLoading, refetch: refetchInvoices } =
    useApi(API_ENDPOINTS.BILLING.INVOICES, { params: { page_size: 100 } });
  const invoices = useMemo(() => invData?.results || [], [invData]);

  // Real stat-strip figures — all derived from the same invoices already
  const todayInvoices = useMemo(
    () => invoices.filter(inv => inv.created_at && inv.created_at.slice(0, 10) === TODAY),
    [invoices]
  );
  const billsToday = todayInvoices.length;
  const totalAmountToday = todayInvoices.reduce((s, inv) => s + (Number(inv.total_amount) || 0), 0);
  const pendingInvoices = useMemo(
    () => invoices.filter(inv => (Number(inv.total_amount) || 0) - (Number(inv.paid_amount) || 0) > 0.001),
    [invoices]
  );
  const completedInvoices = useMemo(
    () => invoices.filter(inv => (Number(inv.total_amount) || 0) > 0 && (Number(inv.total_amount) || 0) - (Number(inv.paid_amount) || 0) <= 0.001),
    [invoices]
  );
  const pendingAmount = pendingInvoices.reduce((s, inv) => s + ((Number(inv.total_amount) || 0) - (Number(inv.paid_amount) || 0)), 0);

  const { data: svcData } = useApi(API_ENDPOINTS.BILLING.SERVICES);
  const services = svcData?.data || svcData || [];

  const refreshAll = useCallback(() => { refetchAppts(); refetchInvoices(); }, [refetchAppts, refetchInvoices]);

  // Each visit's bill (a cancelled bill does not count): its row shows how far the bill has got instead of a Bill button.
  const billsByAppointment = useMemo(() => {
    const map = {};
    invoices.forEach(inv => {
      if (inv.appointment_id && inv.status !== "cancelled") (map[inv.appointment_id] = map[inv.appointment_id] || []).push(inv);
    });
    return map;
  }, [invoices]);

  // Visits that were cancelled or missed but still have money paid on their bills: the desk decides what happens to it.
  const visitsToSettle = allAppointments
    .filter(a => a.status === "cancelled" || a.status === "no_show")
    .map(a => ({ appointment: a, bills: billsByAppointment[a.appointment_id] || [] }))
    .map(v => ({ ...v, paid: v.bills.reduce((s, b) => s + Number(b.paid_amount), 0) }))
    .filter(v => v.paid > 0);

  const needsBillingAll = appointments.filter(a => a.payment_preference !== "pay_online" || true);
  // ^ show every non-cancelled appointment today — front desk may need to

  // ── Today's patients: search ────────────────────────────────────────────
  const [patientSearch, setPatientSearch] = useState("");
  const needsBilling = useMemo(() => {
    const q = patientSearch.trim().toLowerCase();
    if (!q) return needsBillingAll;
    return needsBillingAll.filter(a =>
      a.patient_name?.toLowerCase().includes(q) ||
      a.doctor_name?.toLowerCase().includes(q) ||
      String(a.token_number || "").includes(q)
    );
  }, [needsBillingAll, patientSearch]);

  // ── Recent invoices: search + status filter ─────────────────────────────
  const [showInvFilters, setShowInvFilters] = useState(false);
  const [invSearch, setInvSearch] = useState("");
  const [invStatusFilter, setInvStatusFilter] = useState("");
  const hasActiveInvFilters = !!(invSearch || invStatusFilter);
  const filteredInvoices = useMemo(() => {
    const q = invSearch.trim().toLowerCase();
    return invoices.filter(inv => {
      if (q && !(
        inv.invoice_number?.toLowerCase().includes(q) ||
        inv.patient_name?.toLowerCase().includes(q)
      )) return false;
      if (invStatusFilter && inv.status !== invStatusFilter) return false;
      return true;
    });
  }, [invoices, invSearch, invStatusFilter]);
  function clearInvFilters() { setInvSearch(""); setInvStatusFilter(""); }

  return (
    <AppShell>
      <PageShell title="">
        <FrontDeskHeader
          title="Billing"
          subtitle="Generate invoices, process payments, and manage billing records." />

        <div className="fdc-stat-grid">
          <div className="fdc-stat-card">
            <div className="fdc-stat-icon fdc-tint-green"><FileText size={18} /></div>
            <div className="fdc-stat-label">Bills Today</div>
            <div className="fdc-stat-value">{invLoading ? "—" : billsToday}</div>
          </div>
          <div className="fdc-stat-card">
            <div className="fdc-stat-icon fdc-tint-gold"><Wallet size={18} /></div>
            <div className="fdc-stat-label">Total Amount (Today)</div>
            <div className="fdc-stat-value">{invLoading ? "—" : `₹${totalAmountToday.toLocaleString("en-IN")}`}</div>
          </div>
          <div className="fdc-stat-card">
            <div className="fdc-stat-icon fdc-tint-amber"><Clock3 size={18} /></div>
            <div className="fdc-stat-label">Pending Payments</div>
            <div className="fdc-stat-value">{invLoading ? "—" : pendingInvoices.length}</div>
            <div className="fdc-stat-delta">{invLoading ? "" : `₹${pendingAmount.toLocaleString("en-IN")} pending`}</div>
          </div>
          <div className="fdc-stat-card">
            <div className="fdc-stat-icon fdc-tint-violet"><CheckCircle2 size={18} /></div>
            <div className="fdc-stat-label">Completed Payments</div>
            <div className="fdc-stat-value">{invLoading ? "—" : completedInvoices.length}</div>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, alignItems: "start" }}>

          {visitsToSettle.length > 0 && (
            <div className="card" style={{ gridColumn: "1 / -1", padding: 0, overflow: "hidden", borderLeft: "4px solid var(--color-warning)" }}>
              <div style={{ padding: "14px 20px", borderBottom: "1px solid var(--color-border)", fontSize: 14, fontWeight: 650 }}>Cancelled visits with money to settle</div>
              {visitsToSettle.map(v => <SettleRow key={v.appointment.appointment_id} visit={v} onDone={refreshAll} />)}
            </div>
          )}

          {/* Today's appointments needing billing */}
          <div className="fdc-panel" style={{ padding: 0, overflow: "hidden" }}>
            <div style={{ padding: "14px 20px", borderBottom: "1px solid var(--color-border)" }}>
              <span className="dot-label dot-label--gold">Today's patients</span>
              <input className="form-input" placeholder="Search patient, doctor, or token…"
                value={patientSearch} onChange={e => setPatientSearch(e.target.value)}
                style={{ marginTop: 10, width: "100%", boxSizing: "border-box" }} />
            </div>
            {apptLoading ? (
              <div style={{ padding: 32, textAlign: "center", color: "var(--color-text-muted)" }}>Loading…</div>
            ) : needsBilling.length === 0 ? (
              <div style={{ padding: 32, textAlign: "center", color: "var(--color-text-muted)", fontSize: 13 }}>
                {needsBillingAll.length === 0 ? "No appointments today." : "No patients match your search."}
              </div>
            ) : (
              <div>
                {needsBilling.map(a => {
                  const bills = billsByAppointment[a.appointment_id] || [];
                  const bill = bills[0];                                          // the newest bill of the visit
                  const billed = bills.reduce((s, b) => s + Number(b.total_amount), 0);
                  const due = bills.reduce((s, b) => s + (Number(b.total_amount) - Number(b.paid_amount)), 0);
                  const unpaidBill = bills.find(b => Number(b.total_amount) - Number(b.paid_amount) > 0.001);
                  const paid = bills.length > 0 && billed > 0 && due <= 0.001;
                  return (
                    <div key={a.appointment_id} style={{
                      display: "flex", alignItems: "center", justifyContent: "space-between",
                      padding: "12px 20px", borderBottom: "1px solid var(--color-border)",
                    }}>
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{a.patient_name || "—"}</div>
                        <div style={{ fontSize: 11, color: "var(--color-text-muted)" }}>
                          Token #{a.token_number} · {a.doctor_name}
                          {!paid && a.payment_preference === "pay_at_desk" && (
                            <span className="badge badge--warning" style={{ marginLeft: 6, fontSize: 10 }}>Pay at desk</span>
                          )}
                        </div>
                        {bill && (
                          <div style={{ fontSize: 11, color: "var(--color-text-muted)", marginTop: 2 }}>
                            {bills.length === 1 ? bill.invoice_number : `${bills.length} bills`} · ₹{billed.toFixed(2)}{!paid && due > 0 && ` · ₹${due.toFixed(2)} due`}
                          </div>
                        )}
                      </div>
                      {!bill ? (
                        <button className="btn-primary" style={{ fontSize: 11, padding: "5px 12px" }} onClick={() => setBillModal({ appointment: a })}>
                          Bill
                        </button>
                      ) : (
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
                          <span className={`badge ${paid ? "badge--success" : due < billed - 0.001 ? "badge--warning" : "badge--neutral"}`}>
                            {paid ? "Paid" : due < billed - 0.001 ? "Part paid" : "Not paid"}
                          </span>
                          {unpaidBill && (
                            <button className="btn-outline" style={{ fontSize: 11, padding: "5px 12px" }} onClick={() => setPayModal(unpaidBill)}>Record Payment</button>
                          )}
                          <button className="btn-outline" style={{ fontSize: 11, padding: "5px 12px" }} onClick={() => setDetailModalId(bill.invoice_id)}>View bill</button>
                          <button className="btn-primary" style={{ fontSize: 11, padding: "5px 12px" }} onClick={() => setBillModal({ appointment: a })}>+ Bill</button>
                          {["scheduled", "waiting", "vitals_done"].includes(a.status) && (
                            <button className="btn-outline" style={{ fontSize: 11, padding: "5px 12px" }} onClick={() => setDoctorModal(a)}>Change doctor</button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Recent invoices */}
          <div className="fdc-panel" style={{ padding: 0, overflow: "hidden" }}>
            <div style={{
              display: "flex", justifyContent: "space-between", alignItems: "center",
              padding: "14px 20px", borderBottom: "1px solid var(--color-border)",
            }}>
              <span className="dot-label dot-label--green">Recent invoices</span>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn-outline" style={{ fontSize: 12, padding: "5px 14px", display: "inline-flex", alignItems: "center", gap: 6 }}
                  onClick={() => setShowInvFilters(s => !s)}>
                  <Filter size={13} /> Filters {hasActiveInvFilters && <span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--color-primary)" }} />}
                </button>
                <button className="btn-outline" style={{ fontSize: 12, padding: "5px 14px" }} onClick={refreshAll}>Refresh</button>
              </div>
            </div>

            {showInvFilters && (
              <div style={{
                padding: "14px 20px", borderBottom: "1px solid var(--color-border)", background: "#FAFAFA",
                display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px,1fr))", gap: 10,
              }}>
                <input className="form-input" placeholder="Search patient or invoice #…"
                  value={invSearch} onChange={e => setInvSearch(e.target.value)} />
                <select className="form-input" value={invStatusFilter} onChange={e => setInvStatusFilter(e.target.value)}>
                  <option value="">All statuses</option>
                  {Object.keys(INVOICE_BADGE).map(s => (
                    <option key={s} value={s}>{s.replace("_", " ")}</option>
                  ))}
                </select>
                {hasActiveInvFilters && (
                  <button className="btn-outline" style={{ fontSize: 12, padding: "5px 14px", display: "inline-flex", alignItems: "center", gap: 6, justifySelf: "start" }}
                    onClick={clearInvFilters}>
                    <X size={13} /> Clear
                  </button>
                )}
              </div>
            )}

            {invLoading ? (
              <div style={{ padding: 32, textAlign: "center", color: "var(--color-text-muted)" }}>Loading…</div>
            ) : filteredInvoices.length === 0 ? (
              <div style={{ padding: 32, textAlign: "center", color: "var(--color-text-muted)", fontSize: 13 }}>
                {invoices.length === 0 ? "No invoices yet — bill a patient from the left." : "No invoices match your filters."}
              </div>
            ) : (
              <div>
                {filteredInvoices.map(inv => {
                  const outstanding = Number(inv.total_amount) - Number(inv.paid_amount);
                  return (
                    <div key={inv.invoice_id} style={{
                      display: "flex", alignItems: "center", justifyContent: "space-between",
                      padding: "12px 20px", borderBottom: "1px solid var(--color-border)",
                    }}>
                      <div>
                        <button onClick={() => setDetailModalId(inv.invoice_id)}
                          style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontWeight: 600, fontSize: 13, color: "var(--color-primary)", textDecoration: "underline" }}>
                          {inv.invoice_number}
                        </button>
                        {inv.patient_name && (
                          <div style={{ fontSize: 12, fontWeight: 600, marginTop: 2 }}>{inv.patient_name}</div>
                        )}
                        <div style={{ fontSize: 11, color: "var(--color-text-muted)" }}>
                          ₹{inv.total_amount} total
                          {outstanding > 0 && ` · ₹${outstanding.toFixed(2)} due`}
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span className={`badge ${INVOICE_BADGE[inv.status] || "badge--neutral"}`}>{inv.status?.replace("_", " ")}</span>
                        {outstanding > 0 && (
                          <button className="btn-outline" style={{ fontSize: 11, padding: "5px 12px" }} onClick={() => setPayModal(inv)}>
                            Record Payment
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {billModal && (
          <BillModal
            appointment={billModal.appointment}
            patient={billModal.patient}
            replaces={billModal.replaces}
            services={services}
            onClose={() => setBillModal(null)}
            onCreated={refreshAll}
          />
        )}
        {payModal && (
          <PaymentModal
            invoice={payModal}
            onClose={() => setPayModal(null)}
            onRecorded={refreshAll}
          />
        )}
        {detailModalId && (
          <InvoiceDetailModal
            invoiceId={detailModalId}
            onClose={() => setDetailModalId(null)}
            onChanged={refreshAll}
            onReplace={inv => { setDetailModalId(null); setBillModal({ patient: { patient_id: inv.patient, full_name: inv.patient_name, uhid: inv.patient_uhid }, replaces: inv.invoice_id }); }}
          />
        )}
        {doctorModal && <ChangeDoctorModal appointment={doctorModal} onClose={() => setDoctorModal(null)} onChanged={refreshAll} />}
      </PageShell>
    </AppShell>
  );
}
