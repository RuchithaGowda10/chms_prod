/** pages/front-desk/BillingPage.jsx */
import { useState, useCallback, useEffect, useMemo } from "react";
import { useListPager } from "../../components/common/PaginationControls";
import { useLocation, useNavigate } from "react-router-dom";
import { FileText, Clock3, CheckCircle2, Mail } from "lucide-react";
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
import "../../styles/billing-desk.css";
import { inputStyle } from "../../styles/formStyles";
import { INVOICE_STATUS_BADGE as INVOICE_BADGE } from "../../constants/badges";
import { todayLocal } from "../../utils/dates";

const TODAY = todayLocal();


/** What the desk sees for a bill: one word for how far it has got. */
const STATE_TEXT = { draft: "Saved, not final", issued: "Unpaid", partially_paid: "Part paid", paid: "Paid", cancelled: "Cancelled" };
const STATE_BADGE = { draft: "badge--neutral", issued: "badge--warning", partially_paid: "badge--warning", paid: "badge--success", cancelled: "badge--error" };
const money = (v) => `₹${Number(v || 0).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

const labelStyle = { display: "block", fontSize: 12, fontWeight: 600, marginBottom: 5 };

/** Explicitly asks the backend to email this invoice now — only ever called for on_demand mode (the checkbox
 * the desk ticked). Automatic mode needs no client-side call at all: the backend already queues it on its own,
 * unconditionally, the moment the invoice is generated or paid — calling this too would just email it twice. */
async function queueInvoiceEmail(invoiceId, toastApiError) {
  try {
    await apiClient.post(API_ENDPOINTS.BILLING.INVOICE_EMAIL(invoiceId));
  } catch (err) {
    toastApiError(err, "Saved, but queuing the invoice email failed.");
  }
}

/** A clearly visible "email this to the patient" option — shown wherever the invoice is about to become final
 * (Generate invoice) or get paid (Record Payment). Hidden entirely when the hospital has invoice emailing off. */
function EmailSendOption({ mode, checked, onChange, style }) {
  if (mode === "off") return null;
  const automatic = mode === "automatic";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", borderRadius: 10, background: "var(--color-info-light)", border: "1px solid var(--color-info)", marginBottom: 16, ...style }}>
      <Mail size={18} style={{ color: "var(--color-info)", flexShrink: 0 }} aria-hidden="true" />
      <label style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 13.5, fontWeight: 650, color: "var(--color-text)", cursor: automatic ? "default" : "pointer", flex: 1 }}>
        <input type="checkbox" checked={checked} disabled={automatic} onChange={e => onChange(e.target.checked)} style={{ width: 17, height: 17 }} />
        Send invoice to the patient by email{automatic ? " — sent automatically" : ""}
      </label>
    </div>
  );
}

function BillModal({ appointment, replaces, services, onClose, onCreated }) {
  const { toastSuccess, toastApiError } = useToast();
  // A bill is always for a visit: nobody is billed without one.
  const who = { id: appointment?.patient_id, name: appointment?.patient_name };
  const [items, setItems] = useState([]);
  const [pageNo, setPageNo] = useState(1);
  const [itemPageSize, setItemPageSize] = useState(5);
  const [saving, setSaving] = useState(false);
  const [feeNote, setFeeNote] = useState(false);
  const [consult, setConsult] = useState(null);          // the doctor's consultation line for a visit
  const [packages, setPackages] = useState([]);

  useEffect(() => {
    if (!who.id) return;
    apiClient.get(API_ENDPOINTS.BILLING.PACKAGES, { params: { patient_id: who.id } }).then(r => setPackages((r.data?.data || []).filter(p => p.is_active && p.uses_left > 0))).catch(() => {});
     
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
     
  }, [appointment?.appointment_id]);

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
        appointment_id: appointment.appointment_id,
        ...(replaces ? { replaces } : {}),
        items: validItems.map(it => ({
          service: it.service || null,
          description: it.description,
          quantity: Number(it.quantity) || 1,
          unit_price: Number(it.unit_price),
          tax_rate: Number(it.tax_rate) || 0,
        })),
      });
      toastSuccess("Bill saved. Open it from Saved to add anything, or take payment.");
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
          Doctor: <strong>Dr. {(consult?.doctor_name || appointment.doctor_name || "").replace(/^Dr\.?\s+/i, "")}</strong>
          {appointment.token_number != null && <> · Token #{appointment.token_number}</>}
        </div>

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
            <button type="submit" disabled={saving} className="btn-primary" style={{ padding: "9px 18px" }}>{saving ? "Saving…" : "Save bill"}</button>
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
  const [thirdParty, setThirdParty] = useState(false);
  const [invoiceEmailMode, setInvoiceEmailMode] = useState("off");
  const [sendEmail, setSendEmail] = useState(false);

  useEffect(() => {
    apiClient.get(API_ENDPOINTS.BILLING.PAYMENT_MODES)
      .then(r => {
        const list = r.data?.data || [];
        setModes(list);
        if (list.length) setMode(list[0].name);
      })
      .catch(() => {});
    apiClient.get(API_ENDPOINTS.ORG.EMAIL_SETTINGS)
      .then(r => { const m = r.data?.data?.invoice_email_mode || "off"; setInvoiceEmailMode(m); setSendEmail(m === "automatic"); })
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
        ...(thirdParty ? { is_third_party: true } : {}),
      });
      toastSuccess("Payment recorded.");
      if (invoiceEmailMode === "on_demand" && sendEmail) queueInvoiceEmail(invoice.invoice_id, toastApiError);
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
          <h2 style={{ margin: 0, fontSize: 18 }}>Record payment</h2>
          <button onClick={onClose} style={{ background: "none", border: "none", fontSize: 20, cursor: "pointer" }}>✕</button>
        </div>
        <div style={{ fontSize: 12, color: "var(--color-text-muted)", marginBottom: 18 }}>
          {invoice.invoice_number} · Outstanding: ₹{outstanding.toFixed(2)}
        </div>
        <form onSubmit={handleSubmit}>
          <EmailSendOption mode={invoiceEmailMode} checked={sendEmail} onChange={setSendEmail} style={{ marginBottom: 0 }} />
          <div style={{ display: "grid", gap: 14, marginTop: invoiceEmailMode !== "off" ? 14 : 0 }}>
            <div><label style={labelStyle}>Amount (₹)</label>
              <input aria-label="Amount (₹)" style={inputStyle} type="number" min="0" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} required />
            </div>
            {Number(amount) > 0 && Number(amount) < outstanding - 0.004 && (
              <div style={{ fontSize: 12, padding: "8px 12px", borderRadius: 8, background: "var(--color-warning-light)", color: "var(--color-warning)" }}>
                Part payment: ₹{(outstanding - Number(amount)).toLocaleString("en-IN", { maximumFractionDigits: 2 })} will stay due and can be paid later.
              </div>
            )}
            <div><label style={labelStyle}>Payment mode</label>
              <select aria-label="Payment mode" style={inputStyle} value={mode} onChange={e => setMode(e.target.value)}>
                {modes.map(m => <option key={m.list_item_id} value={m.name}>{m.name}</option>)}
              </select>
            </div>
            <div><label style={labelStyle}>Transaction Reference (optional)</label>
              <input aria-label="Transaction Reference (optional)" style={inputStyle} value={ref} onChange={e => setRef(e.target.value)} placeholder="UPI/txn ID" />
            </div>
            {Number(invoice.payer_amount) > 0 && (
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, cursor: "pointer" }}>
                <input type="checkbox" checked={thirdParty} onChange={e => setThirdParty(e.target.checked)} /> This is paid by {invoice.payer_name || "the payer"}, not the patient
              </label>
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

function InvoiceDetailModal({ invoiceId, onClose, onChanged, onReplace, onTakePayment }) {
  const { toastSuccess, toastApiError } = useToast();
  const [invoice, setInvoice] = useState(null);
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [newItem, setNewItem] = useState({ service: "", description: "", quantity: 1, unit_price: "", tax_rate: 0 });
  const [addingItem, setAddingItem] = useState(false);
  const [pdfLoading, setPdfLoading] = useState(false);
  const [editLine, setEditLine] = useState(null);       // { line_id, description, quantity, unit_price, tax_rate, reason }
  const [removeLine, setRemoveLine] = useState(null);   // { line_id, description, reason }
  const [lineBusy, setLineBusy] = useState(false);
  const [cancelling, setCancelling] = useState(null);   // { reason }
  const [payer, setPayer] = useState({ name: "", amount: "" });
  const [moneyBusy, setMoneyBusy] = useState(false);
  const [invoiceEmailMode, setInvoiceEmailMode] = useState("off");
  const [sendEmail, setSendEmail] = useState(false);

  useEffect(() => {
    apiClient.get(API_ENDPOINTS.ORG.EMAIL_SETTINGS)
      .then(r => { const mode = r.data?.data?.invoice_email_mode || "off"; setInvoiceEmailMode(mode); setSendEmail(mode === "automatic"); })
      .catch(() => {});
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    Promise.all([
      apiClient.get(API_ENDPOINTS.BILLING.INVOICE(invoiceId)),
      apiClient.get(API_ENDPOINTS.BILLING.SERVICES),
    ]).then(([invRes, svcRes]) => {
      const inv = invRes.data?.data;
      setInvoice(inv);
      setPayer({ name: inv?.payer_name || "", amount: inv && Number(inv.payer_amount) > 0 ? String(inv.payer_amount) : "" });
      setServices(svcRes.data?.data || []);
    }).catch(() => setInvoice(null))
      .finally(() => setLoading(false));
  }, [invoiceId]);
  useEffect(() => { load(); }, [load]);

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
  // A line can be changed only while nothing has been paid on the bill.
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

  async function generateInvoice() {
    setMoneyBusy(true);
    try {
      await apiClient.patch(API_ENDPOINTS.BILLING.INVOICE(invoiceId), { status: "issued" });
      toastSuccess("Invoice generated.");
      if (invoiceEmailMode === "on_demand" && sendEmail) queueInvoiceEmail(invoiceId, toastApiError);
      load();
      onChanged();
    } catch (err) {
      toastApiError(err, "Could not generate the invoice.");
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
                className="btn-outline btn-sm">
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
            <span className={`badge ${STATE_BADGE[invoice.status] || "badge--neutral"}`}>{STATE_TEXT[invoice.status] || invoice.status}</span>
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
                        <button type="button" className="btn-outline btn-sm" onClick={() => setEditLine(null)}>Cancel</button>
                        <button type="button" className="btn-primary btn-sm" disabled={lineBusy} onClick={saveLine}>{lineBusy ? "Saving…" : "Save change"}</button>
                      </div>
                    </div>
                  )}
                  {removeLine && removeLine.line_id === it.line_id && (
                    <div style={{ display: "grid", gap: 6, marginTop: 8, padding: 10, borderRadius: 8, background: "var(--color-error-light)" }}>
                      <input style={inputStyle} aria-label="Reason for removing" placeholder="Why is this line removed? (required)" value={removeLine.reason} onChange={e => setRemoveLine(f => ({ ...f, reason: e.target.value }))} />
                      <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                        <button type="button" className="btn-outline btn-sm" onClick={() => setRemoveLine(null)}>Keep it</button>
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
                    <input aria-label="Description" style={{ ...inputStyle, marginTop: 6 }} placeholder="Description" value={newItem.description}
                      onChange={e => setNewItem(f => ({ ...f, description: e.target.value }))} />
                  )}
                </div>
                <input aria-label="Qty" style={inputStyle} type="number" min="1" value={newItem.quantity} placeholder="Qty"
                  onChange={e => setNewItem(f => ({ ...f, quantity: e.target.value }))} />
                <input aria-label="Price" style={inputStyle} type="number" min="0" step="0.01" value={newItem.unit_price} placeholder="Price"
                  onChange={e => setNewItem(f => ({ ...f, unit_price: e.target.value }))} />
                <input aria-label="Tax %" style={inputStyle} type="number" min="0" step="0.01" value={newItem.tax_rate} placeholder="Tax %"
                  onChange={e => setNewItem(f => ({ ...f, tax_rate: e.target.value }))} />
                <button type="submit" disabled={addingItem} className="btn-outline btn-sm">
                  {addingItem ? "…" : "+ Add"}
                </button>
              </form>
            )}

            <div style={{ display: "grid", gap: 4, fontSize: 13, marginBottom: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}><span>Subtotal</span><span>₹{invoice.subtotal}</span></div>
              <div style={{ display: "flex", justifyContent: "space-between" }}><span>Tax</span><span>₹{invoice.tax_amount}</span></div>
              <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 14, borderTop: "1.5px solid var(--color-border)", paddingTop: 6, marginTop: 4 }}>
                <span>Total</span><span>₹{invoice.total_amount}</span>
              </div>
              {Number(invoice.payer_amount) > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", color: "var(--color-text-muted)" }}>
                  <span>Covered by {invoice.payer_name}</span><span>₹{invoice.payer_amount} · patient owes ₹{invoice.patient_due}</span>
                </div>
              )}
              <div style={{ display: "flex", justifyContent: "space-between", color: "var(--color-text-muted)" }}>
                <span>Paid</span><span>₹{invoice.paid_amount}</span>
              </div>
            </div>

            {invoice.status === "draft" && <EmailSendOption mode={invoiceEmailMode} checked={sendEmail} onChange={setSendEmail} />}

            {canEdit && (
              <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", padding: 10, borderRadius: 8, background: "var(--color-bg)", marginBottom: 14 }}>
                <div style={{ flex: "1 1 160px" }}><label style={labelStyle}>Insurer or company covering part</label>
                  <input aria-label="Insurer or company covering part" style={{ ...inputStyle, width: "100%" }} maxLength={100} placeholder="Name (optional)" value={payer.name} onChange={e => setPayer(p => ({ ...p, name: e.target.value }))} /></div>
                <div><label style={labelStyle}>Their share (₹)</label>
                  <input aria-label="Their share (₹)" style={{ ...inputStyle, width: 110 }} type="number" min="0" step="0.01" value={payer.amount} onChange={e => setPayer(p => ({ ...p, amount: e.target.value }))} /></div>
                <button type="button" className="btn-outline btn-sm" disabled={moneyBusy} onClick={savePayer}>Save</button>
              </div>
            )}

            {(invoice.payments || []).length > 0 && (
              <>
                <div style={{ marginBottom: 6, fontSize: 12, fontWeight: 700, color: "var(--color-text-muted)" }}>PAYMENTS</div>
                <div style={{ display: "grid", gap: 4, marginBottom: 14 }}>
                  {invoice.payments.map(p => (
                    <div key={p.payment_id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5, gap: 8 }}>
                      <span>Payment · {p.payment_mode}{p.transaction_ref && ` · ${p.transaction_ref}`}{p.is_third_party && " · payer"}</span>
                      <span>₹{p.amount}</span>
                    </div>
                  ))}
                </div>
              </>
            )}

            {invoice.status !== "cancelled" && (
              <div style={{ marginBottom: 14 }}>
                {Number(invoice.paid_amount) > 0 ? (
                  <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>A bill with a payment on it cannot be cancelled.</div>
                ) : cancelling ? (
                  <div style={{ display: "grid", gap: 6, padding: 10, borderRadius: 8, background: "var(--color-error-light)" }}>
                    <input style={inputStyle} aria-label="Reason for cancelling" placeholder="Why is this bill cancelled? (required)" value={cancelling.reason} onChange={e => setCancelling({ reason: e.target.value })} />
                    <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                      <button type="button" className="btn-outline btn-sm" onClick={() => setCancelling(null)}>Keep the bill</button>
                      <button type="button" disabled={moneyBusy} onClick={cancelBill}
                        style={{ fontSize: 11, padding: "5px 12px", borderRadius: 8, border: "none", cursor: "pointer", background: "var(--color-error)", color: "#fff", fontWeight: 600 }}>{moneyBusy ? "Cancelling…" : "Cancel the bill"}</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => setCancelling({ reason: "" })} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 12, fontWeight: 600, color: "var(--color-error)", padding: 0 }}>Cancel this bill…</button>
                )}
              </div>
            )}

            {invoice.status === "draft" && (
              <div style={{ fontSize: 12.5, padding: "8px 12px", borderRadius: 8, background: "var(--color-info-light)", color: "var(--color-info)", marginBottom: 14 }}>
                This bill is saved but not final. Add or change anything you need, then generate the invoice. Taking a payment also makes it final.
              </div>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button type="button" onClick={onClose} className="btn-outline" style={{ padding: "9px 18px" }}>Close</button>
              {invoice.status === "draft" && (
                <button type="button" onClick={generateInvoice} disabled={moneyBusy || Number(invoice.total_amount) <= 0} className="btn-primary" style={{ padding: "9px 18px" }}>
                  {moneyBusy ? "Generating…" : "Generate invoice"}
                </button>
              )}
              {["issued", "partially_paid"].includes(invoice.status) && (
                <button type="button" onClick={() => { onClose(); onTakePayment?.(invoice); }} className="btn-primary" style={{ padding: "9px 18px" }}>Take payment</button>
              )}
            </div>
          </>
        )}
      </div>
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
  // Arriving from the OPD Queue's "Bill" button for one specific patient.
  const [billModal, setBillModal] = useState(() =>
    location.state?.appointment ? { appointment: location.state.appointment } : null);
  const [payModal, setPayModal] = useState(null);
  const [detailModalId, setDetailModalId] = useState(null);
  const [doctorModal, setDoctorModal] = useState(null);
  const [tab, setTab] = useState("tobill");
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (location.state) navigate(location.pathname, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { data: apptData, isLoading: apptLoading, refetch: refetchAppts } =
    useApi(API_ENDPOINTS.OPD.APPOINTMENTS, { params: { date: TODAY, page_size: 100 } });
  const appointments = useMemo(() => (apptData?.results || []).filter(a => a.status !== "cancelled"), [apptData]);

  const { data: invData, isLoading: invLoading, refetch: refetchInvoices } =
    useApi(API_ENDPOINTS.BILLING.INVOICES, { params: { page_size: 100 } });
  const invoices = useMemo(() => invData?.results || [], [invData]);

  const { data: svcData } = useApi(API_ENDPOINTS.BILLING.SERVICES);
  const services = svcData?.data || svcData || [];

  const refreshAll = useCallback(() => { refetchAppts(); refetchInvoices(); }, [refetchAppts, refetchInvoices]);

  // A visit has one bill (a cancelled one does not count). Its state is the one word the desk acts on.
  const billOf = useMemo(() => {
    const map = {};
    invoices.forEach(inv => { if (inv.appointment_id && inv.status !== "cancelled") map[inv.appointment_id] = inv; });
    return map;
  }, [invoices]);

  const visits = useMemo(() => appointments.map(a => ({ a, bill: billOf[a.appointment_id] || null, state: billOf[a.appointment_id]?.status || "none" })), [appointments, billOf]);
  const counts = {
    tobill: visits.filter(v => v.state === "none").length,
    saved: visits.filter(v => v.state === "draft").length,
    topay: visits.filter(v => v.state === "issued" || v.state === "partially_paid").length,
    paid: visits.filter(v => v.state === "paid").length,
  };
  const unpaid = invoices.filter(i => ["issued", "partially_paid"].includes(i.status));
  const owed = unpaid.reduce((t, i) => t + Number(i.total_amount) - Number(i.paid_amount), 0);
  const collectedToday = invoices.filter(i => i.created_at?.slice(0, 10) === TODAY).reduce((t, i) => t + Number(i.paid_amount || 0), 0);

  const q = search.trim().toLowerCase();
  const rows = useMemo(() => {
    const wanted = { tobill: ["none"], saved: ["draft"], topay: ["issued", "partially_paid"], paid: ["paid"] }[tab] || [];
    return visits.filter(v => wanted.includes(v.state) && (!q || v.a.patient_name?.toLowerCase().includes(q) || v.a.doctor_name?.toLowerCase().includes(q) || String(v.a.token_number || "").includes(q)));
  }, [visits, tab, q]);
  const invoiceRows = useMemo(() => invoices.filter(i => !q || i.invoice_number?.toLowerCase().includes(q) || i.patient_name?.toLowerCase().includes(q)), [invoices, q]);

  const [pageRows, rowsPager] = useListPager(rows, 10, "visits");
  const [pageInvoices, invoicesPager] = useListPager(invoiceRows, 10, "invoices");
  const TABS = [["tobill", "To bill", counts.tobill], ["saved", "Saved", counts.saved], ["topay", "To pay", counts.topay], ["paid", "Paid", counts.paid], ["all", "All invoices", null]];
  const loading = apptLoading || invLoading;

  function action(v) {
    const { a, bill, state } = v;
    if (state === "none") return <button className="btn-primary bl-act" onClick={() => setBillModal({ appointment: a })}>Create bill</button>;
    if (state === "draft") return <button className="btn-primary bl-act" onClick={() => setDetailModalId(bill.invoice_id)}>Open bill</button>;
    if (state === "paid") return <button className="btn-outline bl-act" onClick={() => setDetailModalId(bill.invoice_id)}>View invoice</button>;
    return <>
      <button className="btn-outline bl-act" onClick={() => setDetailModalId(bill.invoice_id)}>View</button>
      <button className="btn-primary bl-act" onClick={() => setPayModal(bill)}>Take payment</button>
    </>;
  }

  return (
    <AppShell>
      <PageShell title="">
        <FrontDeskHeader title="Billing" subtitle="Bill each visit, save it for later if you need to, and take payment when the patient is ready." />

        <div className="fdc-stat-grid bl-stats">
          <div className="fdc-stat-card">
            <div className="fdc-stat-icon fdc-tint-green"><FileText size={18} /></div>
            <div className="fdc-stat-label">Waiting to be billed</div>
            <div className="fdc-stat-value">{loading ? "—" : counts.tobill + counts.saved}</div>
            <div className="fdc-stat-delta">{loading ? "" : `${counts.saved} saved for later`}</div>
          </div>
          <div className="fdc-stat-card">
            <div className="fdc-stat-icon fdc-tint-amber"><Clock3 size={18} /></div>
            <div className="fdc-stat-label">Unpaid bills, all days</div>
            <div className="fdc-stat-value">{loading ? "—" : money(owed)}</div>
            <div className="fdc-stat-delta">{loading ? "" : `${unpaid.length} bill${unpaid.length === 1 ? "" : "s"} · ${counts.topay} from today's visits`}</div>
          </div>
          <div className="fdc-stat-card">
            <div className="fdc-stat-icon fdc-tint-violet"><CheckCircle2 size={18} /></div>
            <div className="fdc-stat-label">Collected today</div>
            <div className="fdc-stat-value">{loading ? "—" : money(collectedToday)}</div>
          </div>
        </div>

        <div className="app-tabs" role="tablist" aria-label="Billing">
          {TABS.map(([key, label, n]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} className="app-tab" onClick={() => setTab(key)}>
              {label}{n !== null && <span className="app-tab-count">{n}</span>}
            </button>
          ))}
        </div>

        <div className="fdc-panel" style={{ padding: 0, overflow: "hidden" }}>
          <div style={{ padding: "14px 20px", borderBottom: "1px solid var(--color-border)" }}>
            <input className="form-input" type="search" aria-label={tab === "all" ? "Search by patient or invoice number" : "Search by patient, doctor or token"} placeholder={tab === "all" ? "Search by patient or invoice number…" : "Search by patient, doctor or token…"}
              value={search} onChange={e => setSearch(e.target.value)} style={{ width: "100%", boxSizing: "border-box" }} />
          </div>

          {loading ? (
            <div className="bl-empty">Loading…</div>
          ) : tab === "all" ? (
            invoiceRows.length === 0 ? <div className="bl-empty">No invoices found.</div> : pageInvoices.map(inv => (
              <div className="bl-row" key={inv.invoice_id}>
                <div className="bl-main">
                  <b>{inv.patient_name || "—"}</b>
                  <small>{inv.invoice_number} · {money(inv.total_amount)}{inv.status === "partially_paid" || inv.status === "issued" ? ` · ${money(Number(inv.total_amount) - Number(inv.paid_amount))} to pay` : ""}</small>
                </div>
                <span className={`badge ${STATE_BADGE[inv.status] || "badge--neutral"}`}>{STATE_TEXT[inv.status] || inv.status}</span>
                <div className="bl-acts">
                  <button className="btn-outline bl-act" onClick={() => setDetailModalId(inv.invoice_id)}>{inv.status === "draft" ? "Open" : "View"}</button>
                  {["issued", "partially_paid"].includes(inv.status) && <button className="btn-primary bl-act" onClick={() => setPayModal(inv)}>Take payment</button>}
                </div>
              </div>
            ))
          ) : rows.length === 0 ? (
            <div className="bl-empty">{{ tobill: "Every visit today has a bill.", saved: "No saved bills.", topay: "Nothing is waiting for payment.", paid: "No paid visits yet." }[tab]}</div>
          ) : pageRows.map(v => (
            <div className="bl-row" key={v.a.appointment_id}>
              <div className="bl-main">
                <b>{v.a.patient_name || "—"}</b>
                <small>Token #{v.a.token_number} · {v.a.doctor_name}{v.bill ? ` · ${v.bill.invoice_number} · ${money(v.bill.total_amount)}` : ""}</small>
              </div>
              {v.bill && <span className={`badge ${STATE_BADGE[v.state]}`}>{STATE_TEXT[v.state]}{v.state === "partially_paid" ? ` · ${money(Number(v.bill.total_amount) - Number(v.bill.paid_amount))} left` : ""}</span>}
              <div className="bl-acts">
                {v.state === "none" && ["scheduled", "waiting", "vitals_done"].includes(v.a.status) && (
                  <button className="btn-outline bl-act" onClick={() => setDoctorModal(v.a)}>Change doctor</button>
                )}
                {action(v)}
              </div>
            </div>
          ))}
          {!loading && (tab === "all" ? invoicesPager : rowsPager)}
        </div>

        {billModal && (
          <BillModal
            appointment={billModal.appointment}
            replaces={billModal.replaces}
            services={services}
            onClose={() => setBillModal(null)}
            onCreated={() => { refreshAll(); setTab("saved"); }}
          />
        )}
        {payModal && <PaymentModal invoice={payModal} onClose={() => setPayModal(null)} onRecorded={refreshAll} />}
        {detailModalId && (
          <InvoiceDetailModal
            invoiceId={detailModalId}
            onClose={() => setDetailModalId(null)}
            onChanged={refreshAll}
            onTakePayment={setPayModal}
            onReplace={inv => {
              if (!inv.appointment_id) { toastApiError({ message: "This bill was made without a visit, so it cannot be replaced here. Create the visit first, then bill it." }, "No visit."); return; }
              setDetailModalId(null);
              // the corrected bill stays on the visit the cancelled bill was for
              setBillModal({ appointment: { appointment_id: inv.appointment_id, patient_id: inv.patient, patient_name: inv.patient_name }, replaces: inv.invoice_id });
            }}
          />
        )}
        {doctorModal && <ChangeDoctorModal appointment={doctorModal} onClose={() => setDoctorModal(null)} onChanged={refreshAll} />}
      </PageShell>
    </AppShell>
  );
}
