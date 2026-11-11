/** pages/hospital-admin/BillingSetupPage.jsx — what the hospital charges: the price list, consultation tax, and the billing lists. */
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import PaginationControls from "../../components/common/PaginationControls";
import apiClient     from "../../services/api.client";
import { orgApi } from "../../api";
import { useToast }  from "../../hooks/useToast";
import API_ENDPOINTS from "../../config/api.config";
import { Receipt, Tag, ListChecks, Search, Plus, Pencil, Trash2, Copy, X, ChevronUp, ChevronDown, Info, Check, RefreshCw, Lock } from "lucide-react";
import { editorInputStyle as inputStyle } from "../../styles/formStyles";


const PAGE_SIZES = [10, 25, 50];
const UNCATEGORISED = "__none__";
const MAX_CHIPS = 8;        // more categories than this are chosen from a dropdown instead of a row of chips

const money = (v) => Number(v || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rupees = (v) => `₹${Number(v || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const asDraft = (v) => (v === null || v === undefined || v === "" ? "" : String(Number(v)));

const labelStyle = { display: "block", fontSize: 12.5, fontWeight: 600, marginBottom: 6, color: "var(--color-text-secondary)" };
const hintStyle = { fontSize: 12.5, color: "var(--color-text-muted)", marginTop: 6, lineHeight: 1.5 };
const cardStyle = { border: "1px solid var(--color-border)", borderRadius: 12, padding: 18, background: "var(--color-surface)" };
const cardTitle = { fontSize: 14.5, fontWeight: 650, margin: 0 };

// ── Styles that inline style objects cannot express: tabs, focus rings, the phone layout, touch-size targets ──
const CSS = `
.bs-tabs{display:flex;gap:4px;border-bottom:1px solid var(--color-border);overflow-x:auto;overflow-y:hidden;margin:0 0 20px;scrollbar-width:thin}
.bs-tab{display:inline-flex;align-items:center;gap:8px;padding:0 16px;min-height:46px;background:none;border:none;border-bottom:2px solid transparent;cursor:pointer;font-size:13.5px;font-weight:600;color:var(--color-text-secondary);white-space:nowrap;border-radius:8px 8px 0 0}
.bs-tab:hover{background:var(--color-table-header)}
.bs-tab[aria-selected="true"]{color:var(--color-primary);border-bottom-color:var(--color-primary)}
.bs-dot{width:8px;height:8px;border-radius:50%;background:var(--color-warning,#d97706);flex-shrink:0}
.bs-tab:focus-visible,.bs-switch:focus-visible,.bs-cellbtn:focus-visible,.bs-icon:focus-visible,.bs-chip:focus-visible,.bs-linkbtn:focus-visible{outline:2px solid var(--color-primary);outline-offset:2px}
.bs-switch{display:inline-flex;align-items:center;gap:10px;min-height:44px;padding:0 2px;background:none;border:none;cursor:pointer;font-size:13px;font-weight:600;color:var(--color-text-secondary)}
.bs-track{position:relative;width:42px;height:24px;border-radius:12px;background:var(--color-border);transition:background .15s;flex-shrink:0}
.bs-track[data-on="true"]{background:var(--color-primary)}
.bs-knob{position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:left .15s;box-shadow:0 1px 2px rgba(0,0,0,.25)}
.bs-track[data-on="true"] .bs-knob{left:21px}
.bs-chips{display:flex;flex-wrap:wrap;gap:8px;padding:0 20px 14px}
.bs-chip{display:inline-flex;align-items:center;gap:6px;min-height:34px;padding:0 13px;border-radius:999px;border:1px solid var(--color-border);background:var(--color-surface);color:var(--color-text-secondary);font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap}
.bs-chip:hover{background:var(--color-table-header)}
.bs-chip[aria-pressed="true"]{background:var(--color-primary);border-color:var(--color-primary);color:#fff}
.bs-chip span{opacity:.75;font-weight:500}
.bs-icon{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:8px;border:1px solid transparent;background:transparent;cursor:pointer;color:var(--color-text-muted)}
.bs-icon:hover{background:var(--color-table-header);color:var(--color-text)}
.bs-icon[data-danger="true"]{color:var(--color-error)}
.bs-cellbtn{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 8px;margin:0 -8px;border-radius:8px;border:1px dashed transparent;background:none;cursor:text;font:inherit;color:inherit;font-variant-numeric:tabular-nums}
.bs-cellbtn svg{opacity:0;transition:opacity .12s}
.bs-cellbtn:hover,.bs-cellbtn:focus-visible{border-color:var(--color-border);background:var(--color-table-header)}
.bs-cellbtn:hover svg,.bs-cellbtn:focus-visible svg{opacity:.7}
.bs-linkbtn{background:none;border:none;padding:0;font:inherit;font-size:12.5px;font-weight:600;color:var(--color-primary);cursor:pointer;text-decoration:underline}
.bs-savebar{position:sticky;bottom:12px;z-index:5;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:18px;padding:12px 16px;border-radius:12px;border:1px solid var(--color-border);background:var(--color-surface);box-shadow:0 8px 28px rgba(0,0,0,.16)}
.bs-cards{display:none}
.bs-only-mobile{display:none}
.bs-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.bs-skel{border-radius:8px;background:var(--color-border);opacity:.6}
.bs-intro summary{cursor:pointer;display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:var(--color-primary);min-height:32px}
@media (max-width:639px){
  .bs-table{display:none}
  .bs-cards{display:block}
  .bs-only-mobile{display:block}
  .bs-hide-mobile{display:none}
  .bs-tab{padding:0 12px}
}
@media (pointer:coarse){
  .bs-icon{width:44px;height:44px}
  .bs-cellbtn{min-height:44px}
  .bs-chip{min-height:44px}
  .bs-intro summary{min-height:44px}
}
@media (prefers-reduced-motion:reduce){.bs-track,.bs-knob,.bs-cellbtn svg{transition:none}}
`;

// ── Small shared pieces ──────────────────────────────────────────────────────

function errorText(err) {
  const fields = err?.errors;
  if (fields && typeof fields === "object") {
    const first = Object.values(fields)[0];
    if (first) return Array.isArray(first) ? String(first[0]) : String(first);
  }
  return err?.message || "Please try again.";
}

/** Keeps focus inside a dialog, closes it on Escape and hands focus back to whatever opened it. */
function useDialog(ref, onClose) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const opener = document.activeElement;
    const onKey = (e) => {
      if (e.key === "Escape") { e.stopPropagation(); closeRef.current(); return; }
      if (e.key !== "Tab" || !ref.current) return;
      const items = [...ref.current.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')]
        .filter(el => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); if (opener && document.contains(opener)) opener.focus(); };
  }, [ref]);
}

function Switch({ checked, onChange, label, id }) {
  return (
    <button type="button" id={id} role="switch" aria-checked={checked} aria-label={label} onClick={onChange} className="bs-switch">
      <span className="bs-track" data-on={checked} aria-hidden="true"><span className="bs-knob" /></span>
      <span aria-hidden="true" style={{ minWidth: 24 }}>{checked ? "On" : "Off"}</span>
    </button>
  );
}

function AdornedInput({ prefix, suffix, style, invalid, ...props }) {
  const adorn = { display: "grid", placeItems: "center", padding: "0 11px", border: `1.5px solid ${invalid ? "var(--color-error)" : "var(--color-border)"}`, background: "var(--color-table-header)", color: "var(--color-text-muted)", fontSize: 13 };
  return (
    <div style={{ display: "flex", alignItems: "stretch", ...style }}>
      {prefix && <span style={{ ...adorn, borderRight: "none", borderRadius: "8px 0 0 8px" }}>{prefix}</span>}
      <input {...props} aria-invalid={invalid || undefined}
        style={{ ...inputStyle, flex: 1, minWidth: 0, width: "100%", ...(invalid ? { borderColor: "var(--color-error)" } : null), borderRadius: `${prefix ? 0 : 8}px ${suffix ? 0 : 8}px ${suffix ? 0 : 8}px ${prefix ? 0 : 8}px` }} />
      {suffix && <span style={{ ...adorn, borderLeft: "none", borderRadius: "0 8px 8px 0" }}>{suffix}</span>}
    </div>
  );
}

/** A labelled number box with its error and hint underneath. */
function NumberField({ id, label, prefix, suffix, value, onChange, error, hint, max, step = "0.01", maxWidth = 220 }) {
  return (
    <div>
      <label style={labelStyle} htmlFor={id}>{label}</label>
      <AdornedInput id={id} prefix={prefix} suffix={suffix} type="number" inputMode="decimal" min="0" max={max} step={step} style={{ maxWidth }}
        value={value} onChange={e => onChange(e.target.value)} invalid={Boolean(error)} aria-describedby={`${id}-note`} />
      <div id={`${id}-note`}>
        {error ? <div role="alert" style={{ fontSize: 12.5, color: "var(--color-error)", marginTop: 6 }}>{error}</div> : hint ? <div style={hintStyle}>{hint}</div> : null}
      </div>
    </div>
  );
}

function LoadError({ what, onRetry }) {
  return (
    <div role="alert" style={{ ...cardStyle, textAlign: "center", padding: "36px 20px" }}>
      <div style={{ fontWeight: 650, marginBottom: 6 }}>{what} could not be loaded</div>
      <div style={{ fontSize: 13, color: "var(--color-text-muted)", marginBottom: 14 }}>Check your connection and try again.</div>
      <button className="btn-outline" onClick={onRetry} style={{ fontSize: 13, padding: "8px 16px", display: "inline-flex", alignItems: "center", gap: 6 }}><RefreshCw size={14} /> Try again</button>
    </div>
  );
}

function SettingsSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading settings" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16 }}>
      {[0, 1].map(i => (
        <div key={i} style={cardStyle}>
          <div className="bs-skel" style={{ height: 16, width: "40%", marginBottom: 12 }} />
          <div className="bs-skel" style={{ height: 12, width: "85%", marginBottom: 18 }} />
          <div className="bs-skel" style={{ height: 38, width: "50%" }} />
        </div>
      ))}
    </div>
  );
}

function TabIntro({ icon: Icon, title, children }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 16 }}>
      <span aria-hidden="true" style={{ width: 34, height: 34, borderRadius: 10, background: "var(--color-primary-light)", color: "var(--color-primary)", display: "grid", placeItems: "center", flexShrink: 0 }}><Icon size={17} /></span>
      <div>
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>{title}</h2>
        <div style={{ fontSize: 13, color: "var(--color-text-muted)", marginTop: 2, lineHeight: 1.5, maxWidth: 680 }}>{children}</div>
      </div>
    </div>
  );
}

// ── Settings: one load for the whole page, one way to save ───────────────────

function useBillingSettings() {
  const [settings, setSettings] = useState(null);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(() => {
    setLoadError(false);
    orgApi.getSettings()
      .then(r => setSettings(r.data?.data || r.data))
      .catch(() => setLoadError(true));
  }, []);
  useEffect(() => { load(); }, [load]);

  const save = useCallback(async (patch) => {
    const { data: res } = await orgApi.updateSettings(patch);
    const updated = res.data || {};
    setSettings(s => ({ ...s, ...updated }));
    return updated;
  }, []);

  return { settings, loadError, load, save };
}

/** Number boxes are filled in, checked and saved together: nothing is sent until "Save changes". Errors stay next to the box and what was typed is kept. */
function useNumberForm({ settings, save, announce, fields, onDirty, dirtyKey }) {
  const keys = Object.keys(fields);
  const fromSettings = useCallback(() => Object.fromEntries(keys.map(k => [k, asDraft(settings?.[k])])), [settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState(fromSettings);
  const [touched, setTouched] = useState({});
  const [serverErrors, setServerErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const dirtyRef = useRef(false);

  const changed = keys.filter(k => asDraft(draft[k].trim()) !== asDraft(settings?.[k]));
  const dirty = changed.length > 0;
  dirtyRef.current = dirty;

  useEffect(() => { if (!dirtyRef.current) setDraft(fromSettings()); }, [fromSettings]);
  useEffect(() => { onDirty?.(dirtyKey, dirty); }, [dirty, dirtyKey, onDirty]);

  const validate = (k) => {
    const raw = draft[k].trim(), num = Number(raw), f = fields[k];
    if (raw === "" || Number.isNaN(num)) return `Enter ${f.what}.`;
    if (num < 0) return `${f.label} cannot be below 0.`;
    if (num > f.max) return `${f.label} cannot be above ${f.max.toLocaleString("en-IN")}${f.suffix || ""}.`;
    return "";
  };
  const errorOf = (k) => serverErrors[k] || (touched[k] ? validate(k) : "");

  const set = (k) => (v) => { setDraft(d => ({ ...d, [k]: v })); setServerErrors(e => ({ ...e, [k]: undefined })); setTouched(t => ({ ...t, [k]: true })); };

  async function submit(e) {
    e?.preventDefault();
    if (saving || !dirty) return;
    setTouched(Object.fromEntries(keys.map(k => [k, true])));
    if (changed.some(k => validate(k))) { announce("Some values need fixing before they can be saved."); return; }
    setSaving(true);
    try {
      await save(Object.fromEntries(changed.map(k => [k, Number(draft[k])])));
      setTouched({});
      announce("Changes saved.");
    } catch (err) {
      const fieldErrs = {};
      Object.entries(err?.errors || {}).forEach(([k, v]) => { if (fields[k]) fieldErrs[k] = Array.isArray(v) ? String(v[0]) : String(v); });
      if (Object.keys(fieldErrs).length) setServerErrors(fieldErrs); else setServerErrors({ [changed[0]]: errorText(err) });
      announce("Changes could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  function discard() { setDraft(fromSettings()); setTouched({}); setServerErrors({}); }

  return { draft, set, errorOf, dirty, saving, submit, discard };
}

function SaveBar({ form }) {
  if (!form.dirty) return null;
  return (
    <div className="bs-savebar" role="group" aria-label="Unsaved changes">
      <span style={{ fontSize: 13, fontWeight: 600 }}>You have unsaved changes</span>
      <span style={{ display: "flex", gap: 10 }}>
        <button type="button" className="btn-outline" onClick={form.discard} disabled={form.saving} style={{ fontSize: 13, padding: "9px 16px", minHeight: 40 }}>Discard</button>
        <button type="submit" className="btn-primary" disabled={form.saving} style={{ fontSize: 13, padding: "9px 18px", minHeight: 40 }}>{form.saving ? "Saving…" : "Save changes"}</button>
      </span>
    </div>
  );
}

// ── Tab: consultation tax ────────────────────────────────────────────────────
const FEE_FIELDS = {
  default_tax_rate: { label: "The tax rate", what: "a tax rate (0 if consultations are not taxed)", max: 100, suffix: "%" },
};

function FeesTab({ bs, announce, onDirty, goToPrices }) {
  const { settings, save } = bs;
  const form = useNumberForm({ settings, save, announce, fields: FEE_FIELDS, onDirty, dirtyKey: "fees" });
  if (!settings) return null;
  const rate = Number(form.draft.default_tax_rate) || 0;
  const row = { display: "flex", gap: 10, alignItems: "flex-start", padding: "10px 0", borderTop: "1px solid var(--color-border)", fontSize: 13, lineHeight: 1.5 };
  const tag = (on) => ({ flexShrink: 0, minWidth: 96, fontSize: 11.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.04em", color: on ? "var(--color-primary)" : "var(--color-text-muted)" });

  return (
    <form onSubmit={form.submit} noValidate>
      <TabIntro icon={Receipt} title="Consultation tax">The tax added to a doctor's consultation fee when the consultation bill is made automatically.</TabIntro>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16, alignItems: "start" }}>
        <div style={cardStyle}>
          <h3 style={cardTitle}>Consultation tax rate</h3>
          <div style={hintStyle}>A doctor's fee is set on their profile and has no tax of its own, so this rate is added on top of it. Leave it at 0 if consultations are not taxed.</div>
          <div style={{ marginTop: 14 }}>
            <NumberField id="default-tax" label="Rate" suffix="%" value={form.draft.default_tax_rate} onChange={form.set("default_tax_rate")}
              error={form.errorOf("default_tax_rate")} max={100} maxWidth={170}
              hint={`Example: a ${rupees(500)} consultation is billed as ${rupees(500 + (500 * rate) / 100)} (${rupees((500 * rate) / 100)} tax).`} />
          </div>
        </div>

        <div style={cardStyle}>
          <h3 style={cardTitle}>Where tax comes from on a bill</h3>
          <div style={{ marginTop: 8 }}>
            <div style={{ ...row, borderTop: "none" }}><span style={tag(true)}>This rate</span><span>Consultation fees, added automatically when a visit is billed.</span></div>
            <div style={row}><span style={tag(false)}>Price list</span>
              <span>Every service uses the tax set on it. Change it in the <button type="button" className="bs-linkbtn" onClick={goToPrices}>Price list</button>, in the Tax column.</span></div>
            <div style={row}><span style={tag(false)}>Registration fee</span><span>Uses the tax of the service marked as the registration fee.</span></div>
            <div style={row}><span style={tag(false)}>Custom lines</span><span>A line typed in by hand is taxed only if the person billing enters a rate. Otherwise 0%.</span></div>
          </div>
        </div>
      </div>
      <SaveBar form={form} />
    </form>
  );
}

// ── Add / edit / duplicate a service ─────────────────────────────────────────
const EMPTY_SERVICE = { name: "", code: "", category: "", unit_price: "", tax_rate: "", is_registration_fee: false };

function formFrom(service, duplicate) {
  if (!service) return EMPTY_SERVICE;
  return {
    name: duplicate ? `${service.name} (copy)` : service.name, code: duplicate ? "" : (service.code || ""), category: service.category || "",
    unit_price: String(service.unit_price), tax_rate: Number(service.tax_rate) ? String(Number(service.tax_rate)) : "",
    is_registration_fee: duplicate ? false : Boolean(service.is_registration_fee),
  };
}

function ServiceModal({ service, duplicate, categories, services, onClose, onSaved, onCategoryAdded, announce }) {
  const { toastApiError } = useToast();
  const editing = Boolean(service) && !duplicate;
  const [form, setForm] = useState(() => formFrom(service, duplicate));
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});
  const [newCategory, setNewCategory] = useState(null);       // null = closed, otherwise the text being typed
  const [addingCategory, setAddingCategory] = useState(false);
  const dialogRef = useRef(null);
  const firstRef = useRef(null);
  useDialog(dialogRef, onClose);
  useEffect(() => { firstRef.current?.focus(); firstRef.current?.select?.(); }, []);

  const set = (k) => (e) => { setForm(f => ({ ...f, [k]: e.target.value })); setErrors(er => ({ ...er, [k]: undefined })); };
  const price = Number(form.unit_price);
  const tax = Number(form.tax_rate || 0);
  const withTax = Number.isFinite(price) ? price + (price * (Number.isFinite(tax) ? tax : 0)) / 100 : 0;

  function validate() {
    const er = {};
    if (!form.name.trim()) er.name = "Enter the service name.";
    if (form.unit_price === "" || Number.isNaN(price) || price < 0) er.unit_price = "Enter a price of 0 or more.";
    if (form.tax_rate !== "" && (Number.isNaN(tax) || tax < 0 || tax > 100)) er.tax_rate = "Tax must be between 0 and 100.";
    setErrors(er);
    const firstBad = Object.keys(er)[0];
    if (firstBad) {
      const ids = { name: "svc-name", unit_price: "svc-price", tax_rate: "svc-tax" };
      document.getElementById(ids[firstBad])?.focus();
      announce(er[firstBad]);
    }
    return !firstBad;
  }

  async function submit(e) {
    e.preventDefault();
    if (!validate()) return;
    setSaving(true);
    const payload = {
      name: form.name.trim(), code: form.code.trim(), category: form.category || null,
      unit_price: price, tax_rate: form.tax_rate === "" ? 0 : tax, is_registration_fee: form.is_registration_fee,
    };
    try {
      if (editing) await apiClient.patch(API_ENDPOINTS.BILLING.SERVICE(service.billing_service_id), payload);
      else await apiClient.post(API_ENDPOINTS.BILLING.SERVICES, payload);
      announce(editing ? `${payload.name} updated.` : `${payload.name} added.`);
      onSaved(editing ? "Service updated." : "Service added.");
    } catch (err) {
      const fields = err?.errors || {};
      const mapped = {};
      Object.keys(fields).forEach(k => { mapped[k] = Array.isArray(fields[k]) ? fields[k][0] : String(fields[k]); });
      if (Object.keys(mapped).length) setErrors(mapped);
      else toastApiError(err, "Could not save the service.");
    } finally {
      setSaving(false);
    }
  }

  async function addCategory() {
    const name = (newCategory || "").trim();
    if (!name) { setErrors(er => ({ ...er, newCategory: "Enter a category name." })); return; }
    setAddingCategory(true);
    try {
      await apiClient.post(API_ENDPOINTS.BILLING.SERVICE_CATEGORIES, { name });
      onCategoryAdded();
      setForm(f => ({ ...f, category: name }));
      setNewCategory(null);
      announce(`Category ${name} added.`);
    } catch (err) {
      setErrors(er => ({ ...er, newCategory: errorText(err) }));
    } finally {
      setAddingCategory(false);
    }
  }

  const fieldErr = (k) => errors[k] && <div id={`err-${k}`} role="alert" style={{ fontSize: 12.5, color: "var(--color-error)", marginTop: 5 }}>{errors[k]}</div>;
  const border = (k) => errors[k] ? { borderColor: "var(--color-error)" } : null;
  const aria = (k) => ({ "aria-invalid": errors[k] ? true : undefined, "aria-describedby": errors[k] ? `err-${k}` : undefined });
  const title = editing ? "Edit service" : duplicate ? "Duplicate service" : "Add a service";
  const currentFee = (services || []).find(x => x.is_registration_fee && x.billing_service_id !== service?.billing_service_id);

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 700, background: "rgba(15,23,20,0.5)", display: "grid", placeItems: "center", padding: 16 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form ref={dialogRef} onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby="svc-title" noValidate
        style={{ width: "100%", maxWidth: 540, maxHeight: "calc(100vh - 32px)", overflowY: "auto", background: "var(--color-surface)", borderRadius: 16, boxShadow: "0 24px 60px rgba(0,0,0,0.28)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "18px 22px", borderBottom: "1px solid var(--color-border)" }}>
          <h3 id="svc-title" style={{ margin: 0, fontSize: 16 }}>{title}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="bs-icon"><X size={18} /></button>
        </div>

        <div style={{ padding: 22, display: "grid", gap: 16 }}>
          {duplicate && <div style={{ fontSize: 12.5, color: "var(--color-text-muted)" }}>Copied from “{service.name}”. Give it its own name; the code starts blank because codes must be unique.</div>}
          <div>
            <label style={labelStyle} htmlFor="svc-name">Service name</label>
            <input id="svc-name" ref={firstRef} style={{ ...inputStyle, width: "100%", ...border("name") }} value={form.name} onChange={set("name")} placeholder="e.g. General Consultation" maxLength={200} {...aria("name")} />
            {fieldErr("name")}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 14 }}>
            <div>
              <label style={labelStyle} htmlFor="svc-category">Category</label>
              <select id="svc-category" style={{ ...inputStyle, width: "100%" }} value={form.category} onChange={set("category")} {...aria("category")}>
                <option value="">No category</option>
                {categories.map(c => <option key={c.list_item_id} value={c.name}>{c.name}</option>)}
              </select>
              {fieldErr("category")}
              {newCategory === null ? (
                <div style={{ marginTop: 6 }}><button type="button" className="bs-linkbtn" onClick={() => setNewCategory("")}>+ New category</button></div>
              ) : (
                <div style={{ marginTop: 8 }}>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input aria-label="New category name" autoFocus style={{ ...inputStyle, flex: 1, minWidth: 0, ...border("newCategory") }} value={newCategory} maxLength={100} placeholder="e.g. Radiology"
                      onChange={e => { setNewCategory(e.target.value); setErrors(er => ({ ...er, newCategory: undefined })); }}
                      onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addCategory(); } if (e.key === "Escape") { e.stopPropagation(); setNewCategory(null); } }} />
                    <button type="button" className="btn-outline" onClick={addCategory} disabled={addingCategory} style={{ fontSize: 12.5, padding: "0 12px" }}>{addingCategory ? "Adding…" : "Add"}</button>
                  </div>
                  {fieldErr("newCategory")}
                </div>
              )}
            </div>
            <div>
              <label style={labelStyle} htmlFor="svc-code">Code <span style={{ fontWeight: 400, color: "var(--color-text-muted)" }}>(optional)</span></label>
              <input id="svc-code" style={{ ...inputStyle, width: "100%", fontFamily: "ui-monospace, Consolas, monospace", ...border("code") }} value={form.code} onChange={set("code")} placeholder="e.g. CON-GEN" maxLength={50} {...aria("code")} />
              {fieldErr("code")}
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 14 }}>
            <div>
              <label style={labelStyle} htmlFor="svc-price">Price</label>
              <AdornedInput id="svc-price" prefix="₹" type="number" inputMode="decimal" min="0" step="0.01" value={form.unit_price} onChange={set("unit_price")} placeholder="0.00" invalid={Boolean(errors.unit_price)} {...aria("unit_price")} />
              {fieldErr("unit_price")}
            </div>
            <div>
              <label style={labelStyle} htmlFor="svc-tax">Tax</label>
              <AdornedInput id="svc-tax" suffix="%" type="number" inputMode="decimal" min="0" max="100" step="0.01" value={form.tax_rate} onChange={set("tax_rate")} placeholder="0" invalid={Boolean(errors.tax_rate)} {...aria("tax_rate")} />
              {fieldErr("tax_rate")}
            </div>
          </div>
          <div>
            <label style={{ display: "flex", alignItems: "flex-start", gap: 10, fontSize: 13, fontWeight: 600, cursor: "pointer", minHeight: 32 }}>
              <input type="checkbox" checked={form.is_registration_fee} onChange={e => setForm(f => ({ ...f, is_registration_fee: e.target.checked }))} style={{ width: 18, height: 18, marginTop: 1 }} />
              <span>This is the registration fee
                <span style={{ display: "block", fontWeight: 400, color: "var(--color-text-muted)", fontSize: 12.5, marginTop: 2 }}>
                  Added automatically to a new patient's first bill, once.
                  {currentFee && !form.is_registration_fee ? "" : currentFee ? ` This replaces “${currentFee.name}”, which stops being added.` : ""}
                </span>
              </span>
            </label>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", borderRadius: 10, background: "var(--color-accent-light)", fontSize: 13 }}>
            <span style={{ color: "var(--color-text-secondary)" }}>Patient pays, with tax</span>
            <strong style={{ fontVariantNumeric: "tabular-nums" }} aria-live="polite">₹{money(withTax)}</strong>
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, padding: "14px 22px", borderTop: "1px solid var(--color-border)" }}>
          <button type="button" className="btn-outline" onClick={onClose} style={{ fontSize: 13, padding: "9px 16px", minHeight: 40 }}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving} style={{ fontSize: 13, padding: "9px 18px", minHeight: 40 }}>
            {saving ? "Saving…" : editing ? "Save changes" : "Add service"}
          </button>
        </div>
      </form>
    </div>
  );
}

function ConfirmDialog({ title, children, confirmLabel, busy, onCancel, onConfirm }) {
  const ref = useRef(null);
  const cancelRef = useRef(null);
  useDialog(ref, onCancel);
  useEffect(() => { cancelRef.current?.focus(); }, []);
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 700, background: "rgba(15,23,20,0.5)", display: "grid", placeItems: "center", padding: 16 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div ref={ref} role="alertdialog" aria-modal="true" aria-labelledby="cd-title" aria-describedby="cd-text" style={{ width: "100%", maxWidth: 440, background: "var(--color-surface)", borderRadius: 16, padding: 22, boxShadow: "0 24px 60px rgba(0,0,0,0.28)" }}>
        <h3 id="cd-title" style={{ margin: "0 0 8px", fontSize: 16 }}>{title}</h3>
        <p id="cd-text" style={{ margin: 0, fontSize: 13.5, color: "var(--color-text-secondary)", lineHeight: 1.55 }}>{children}</p>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 20 }}>
          <button ref={cancelRef} className="btn-outline" onClick={onCancel} style={{ fontSize: 13, padding: "9px 16px", minHeight: 40 }}>Cancel</button>
          <button onClick={onConfirm} disabled={busy} style={{ fontSize: 13, padding: "9px 18px", minHeight: 40, borderRadius: 10, border: "none", cursor: "pointer", background: "var(--color-error)", color: "#fff", fontWeight: 600 }}>
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function ConfirmRemove({ service, busy, onCancel, onConfirm }) {
  return (
    <ConfirmDialog title={`Remove “${service.name}”?`} confirmLabel="Remove" busy={busy} onCancel={onCancel} onConfirm={onConfirm}>
      It will no longer appear when front desk bills a patient. Bills that already include it are not changed.
    </ConfirmDialog>
  );
}

// ── The price list ───────────────────────────────────────────────────────────
const thStyle = { padding: "10px 16px", fontSize: 11.5, fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: "var(--color-text-muted)", background: "var(--color-table-header)", whiteSpace: "nowrap" };
const tdStyle = { padding: "10px 16px", fontSize: 13.5, borderTop: "1px solid var(--color-border)", verticalAlign: "middle" };

function SortHeader({ label, field, sort, onSort, align }) {
  const active = sort.field === field;
  const Arrow = sort.dir === "asc" ? ChevronUp : ChevronDown;
  return (
    <th scope="col" aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} style={{ ...thStyle, textAlign: align || "left" }}>
      <button type="button" onClick={() => onSort(field)} style={{ all: "unset", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4, color: active ? "var(--color-text)" : "inherit" }}>
        {label}{active && <Arrow size={13} />}
      </button>
    </th>
  );
}

/** A figure in the list that turns into a box when clicked: Enter saves, Escape cancels. */
function InlineNumber({ value, display, label, subject, prefix, suffix, max, onCommit, muted }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const done = useRef(false);

  function start() { done.current = false; setDraft(String(Number(value))); setError(""); setEditing(true); }
  async function commit() {
    if (done.current) return;
    const raw = draft.trim(), num = Number(raw);
    if (raw === "" || Number.isNaN(num) || num < 0 || num > max) { setError(`Enter ${label.toLowerCase()} from 0 to ${max}.`); return; }
    if (num === Number(value)) { done.current = true; setEditing(false); return; }
    done.current = true;
    setBusy(true);
    try { await onCommit(num); setEditing(false); }
    catch (err) { done.current = false; setError(errorText(err)); }
    finally { setBusy(false); }
  }

  if (!editing) {
    return (
      <button type="button" className="bs-cellbtn" onClick={start} aria-label={`Edit ${label.toLowerCase()} of ${subject}, now ${display}`} style={muted ? { color: "var(--color-text-muted)" } : undefined}>
        {display}<Pencil size={11} aria-hidden="true" />
      </button>
    );
  }
  return (
    <div style={{ display: "inline-block", textAlign: "left" }}>
      <AdornedInput autoFocus aria-label={`${label} of ${subject}`} prefix={prefix} suffix={suffix} type="number" inputMode="decimal" min="0" max={max} step="0.01" style={{ width: 130 }}
        value={draft} disabled={busy} invalid={Boolean(error)} onFocus={e => e.target.select()}
        onChange={e => { setDraft(e.target.value); setError(""); }} onBlur={commit}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); commit(); } if (e.key === "Escape") { e.stopPropagation(); done.current = true; setEditing(false); } }} />
      {error && <div role="alert" style={{ fontSize: 12, color: "var(--color-error)", marginTop: 4, maxWidth: 190 }}>{error}</div>}
    </div>
  );
}

const SORTS = [
  ["name:asc", "Name A–Z"], ["name:desc", "Name Z–A"], ["price:asc", "Price, low to high"], ["price:desc", "Price, high to low"], ["category:asc", "Category"],
];

function ServiceCatalog({ categories, onCategoriesChanged, announce, goToLists }) {
  const { toastSuccess, toastApiError } = useToast();
  const [services, setServices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [sort, setSort] = useState({ field: "name", dir: "asc" });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [modal, setModal] = useState(null);          // null | {service?: row, duplicate?: true}
  const [removing, setRemoving] = useState(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const searchRef = useRef(null);

  const load = useCallback(() => {
    setLoading(true);
    apiClient.get(API_ENDPOINTS.BILLING.SERVICES)
      .then(r => { setServices(r.data?.data || []); setFailed(false); })
      .catch(() => { setServices([]); setFailed(true); })
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (document.activeElement?.tagName || "").toLowerCase();
      if (["input", "textarea", "select"].includes(tag) || !searchRef.current || searchRef.current.offsetParent === null) return;
      e.preventDefault();
      searchRef.current.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const counts = useMemo(() => {
    const c = { all: services.length, none: 0 };
    services.forEach(s => { if (s.category) c[s.category] = (c[s.category] || 0) + 1; else c.none += 1; });
    return c;
  }, [services]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let rows = services.filter(s => {
      if (categoryFilter === UNCATEGORISED && s.category) return false;
      if (categoryFilter && categoryFilter !== UNCATEGORISED && s.category !== categoryFilter) return false;
      return !q || s.name.toLowerCase().includes(q) || (s.code || "").toLowerCase().includes(q);
    });
    const dir = sort.dir === "asc" ? 1 : -1;
    rows = [...rows].sort((a, b) => {
      if (sort.field === "price") return (Number(a.unit_price) - Number(b.unit_price)) * dir;
      if (sort.field === "category") return (a.category || "").localeCompare(b.category || "") * dir;
      return a.name.localeCompare(b.name) * dir;
    });
    return rows;
  }, [services, query, categoryFilter, sort]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, totalPages);
  const pageRows = filtered.slice((current - 1) * pageSize, current * pageSize);
  const pagination = { total_pages: totalPages, has_next: current < totalPages, has_previous: current > 1, total_count: filtered.length };
  const filtering = Boolean(query.trim() || categoryFilter);

  function changeSort(field) {
    setSort(s => s.field === field ? { field, dir: s.dir === "asc" ? "desc" : "asc" } : { field, dir: "asc" });
    setPage(1);
  }

  async function editFigure(svc, field, value, what) {
    const { data } = await apiClient.patch(API_ENDPOINTS.BILLING.SERVICE(svc.billing_service_id), { [field]: value });
    const updated = data?.data || { [field]: value };
    setServices(list => list.map(s => s.billing_service_id === svc.billing_service_id ? { ...s, ...updated } : s));
    announce(`${svc.name}: ${what} is now ${field === "tax_rate" ? `${value}%` : rupees(value)}.`);
  }

  async function confirmRemove() {
    setRemoveBusy(true);
    try {
      await apiClient.delete(API_ENDPOINTS.BILLING.SERVICE(removing.billing_service_id));
      toastSuccess("Service removed.");
      announce(`${removing.name} removed.`);
      setRemoving(null);
      load();
    } catch (err) {
      toastApiError(err, "Could not remove the service.");
    } finally {
      setRemoveBusy(false);
    }
  }

  const priceCell = (svc) => (
    <InlineNumber value={svc.unit_price} display={`₹${money(svc.unit_price)}`} label="Price" subject={svc.name} prefix="₹" max={100000000}
      onCommit={(n) => editFigure(svc, "unit_price", n, "price")} />
  );
  const taxCell = (svc) => (
    <InlineNumber value={svc.tax_rate} display={Number(svc.tax_rate) > 0 ? `${Number(svc.tax_rate)}%` : "None"} label="Tax" subject={svc.name} suffix="%" max={100}
      muted={!(Number(svc.tax_rate) > 0)} onCommit={(n) => editFigure(svc, "tax_rate", n, "tax")} />
  );
  const actions = (svc) => (
    <>
      <button type="button" className="bs-icon" title="Edit all details" aria-label={`Edit all details of ${svc.name}`} onClick={() => setModal({ service: svc })}><Pencil size={15} /></button>
      <button type="button" className="bs-icon" title="Duplicate" aria-label={`Duplicate ${svc.name}`} onClick={() => setModal({ service: svc, duplicate: true })}><Copy size={15} /></button>
      <button type="button" className="bs-icon" data-danger="true" title="Remove" aria-label={`Remove ${svc.name}`} onClick={() => setRemoving(svc)}><Trash2 size={15} /></button>
    </>
  );
  const nameBlock = (svc) => (
    <>
      <div style={{ fontWeight: 600 }}>{svc.name}{svc.package_uses > 0 && <span className="badge badge--info" style={{ marginLeft: 8, fontSize: 10 }}>Package · {svc.package_uses} uses</span>}{svc.is_registration_fee && <span className="badge badge--warning" style={{ marginLeft: 8, fontSize: 10 }}>Registration fee · automatic</span>}</div>
      {svc.code && <div style={{ fontSize: 12, color: "var(--color-text-muted)", fontFamily: "ui-monospace, Consolas, monospace", marginTop: 2 }}>{svc.code}</div>}
    </>
  );

  return (
    <div>
      <TabIntro icon={Tag} title="Price list">
        {loading ? "Loading…" : `${services.length} ${services.length === 1 ? "service" : "services"}. Front desk picks from these when billing a patient. Click a price or tax to change it right here.`}
      </TabIntro>

      <section className="card" aria-label="Price list" style={{ padding: 0, overflow: "hidden" }}>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", padding: "14px 20px" }}>
          <div style={{ position: "relative", flex: "1 1 240px", minWidth: 0 }}>
            <Search size={15} aria-hidden="true" style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-muted)" }} />
            <input ref={searchRef} aria-label="Search services (press / to jump here)" value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} placeholder="Search by name or code"
              style={{ ...inputStyle, width: "100%", paddingLeft: 34, minHeight: 40 }} />
          </div>
          <select className="bs-only-mobile" aria-label="Sort services" value={`${sort.field}:${sort.dir}`} style={{ ...inputStyle, minHeight: 40 }}
            onChange={e => { const [field, dir] = e.target.value.split(":"); setSort({ field, dir }); setPage(1); }}>
            {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <button className="btn-primary" onClick={() => setModal({})} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, padding: "0 16px", minHeight: 40 }}><Plus size={15} /> Add service</button>
        </div>

        {categories.length > MAX_CHIPS ? (
          <div style={{ padding: "0 20px 14px", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <label htmlFor="cat-filter" style={{ fontSize: 12.5, fontWeight: 600, color: "var(--color-text-secondary)" }}>Category</label>
            <select id="cat-filter" value={categoryFilter} onChange={e => { setCategoryFilter(e.target.value); setPage(1); }} style={{ ...inputStyle, minHeight: 40, minWidth: 220 }}>
              <option value="">All categories ({counts.all})</option>
              {categories.map(c => <option key={c.list_item_id} value={c.name}>{c.name} ({counts[c.name] || 0})</option>)}
              {counts.none > 0 && <option value={UNCATEGORISED}>No category ({counts.none})</option>}
            </select>
          </div>
        ) : (
          <div className="bs-chips" role="group" aria-label="Filter by category">
            <button type="button" className="bs-chip" aria-pressed={!categoryFilter} onClick={() => { setCategoryFilter(""); setPage(1); }}>All <span>{counts.all}</span></button>
            {categories.map(c => (
              <button key={c.list_item_id} type="button" className="bs-chip" aria-pressed={categoryFilter === c.name} onClick={() => { setCategoryFilter(categoryFilter === c.name ? "" : c.name); setPage(1); }}>
                {c.name} <span>{counts[c.name] || 0}</span>
              </button>
            ))}
            {counts.none > 0 && (
              <button type="button" className="bs-chip" aria-pressed={categoryFilter === UNCATEGORISED} onClick={() => { setCategoryFilter(categoryFilter === UNCATEGORISED ? "" : UNCATEGORISED); setPage(1); }}>
                No category <span>{counts.none}</span>
              </button>
            )}
          </div>
        )}

        {categories.length === 0 && !loading && (
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", margin: "0 20px 14px", padding: "10px 14px", borderRadius: 10, background: "var(--color-info-light)", color: "var(--color-info)", fontSize: 13 }}>
            <Info size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
            <span>No categories yet. Groups such as Consultation or Tests make the list easier to browse.</span>
            <button type="button" className="bs-linkbtn" onClick={goToLists}>Add categories</button>
          </div>
        )}

        <div className="bs-table" style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 640 }}>
            <thead>
              <tr>
                <SortHeader label="Service" field="name" sort={sort} onSort={changeSort} />
                <SortHeader label="Category" field="category" sort={sort} onSort={changeSort} />
                <SortHeader label="Price" field="price" sort={sort} onSort={changeSort} align="right" />
                <th scope="col" style={{ ...thStyle, textAlign: "right" }}>Tax</th>
                <th scope="col" style={{ ...thStyle, width: 130 }}><span className="bs-sr">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {loading && Array.from({ length: 5 }).map((_, i) => (
                <tr key={i}><td colSpan={5} style={tdStyle}><div className="bs-skel" style={{ height: 14, width: `${60 + ((i * 13) % 30)}%` }} /></td></tr>
              ))}
              {!loading && pageRows.map(svc => (
                <tr key={svc.billing_service_id}>
                  <td style={tdStyle}>{nameBlock(svc)}</td>
                  <td style={tdStyle}>{svc.category ? <span className="badge badge--primary">{svc.category}</span> : <span style={{ color: "var(--color-text-muted)" }}>—</span>}</td>
                  <td style={{ ...tdStyle, textAlign: "right", fontWeight: 600 }}>{priceCell(svc)}</td>
                  <td style={{ ...tdStyle, textAlign: "right" }}>{taxCell(svc)}</td>
                  <td style={{ ...tdStyle, textAlign: "right", whiteSpace: "nowrap" }}>{actions(svc)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bs-cards">
          {loading && Array.from({ length: 3 }).map((_, i) => <div key={i} style={{ padding: 16, borderTop: "1px solid var(--color-border)" }}><div className="bs-skel" style={{ height: 14, width: "60%", marginBottom: 10 }} /><div className="bs-skel" style={{ height: 12, width: "40%" }} /></div>)}
          {!loading && pageRows.map(svc => (
            <div key={svc.billing_service_id} style={{ padding: "14px 16px", borderTop: "1px solid var(--color-border)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start" }}>
                <div style={{ minWidth: 0 }}>{nameBlock(svc)}</div>
                {svc.category && <span className="badge badge--primary" style={{ flexShrink: 0 }}>{svc.category}</span>}
              </div>
              <div style={{ display: "flex", gap: 22, marginTop: 10, fontSize: 13.5 }}>
                <div><div style={{ fontSize: 11.5, color: "var(--color-text-muted)", textTransform: "uppercase", letterSpacing: "0.04em" }}>Price</div><b>{priceCell(svc)}</b></div>
                <div><div style={{ fontSize: 11.5, color: "var(--color-text-muted)", textTransform: "uppercase", letterSpacing: "0.04em" }}>Tax</div>{taxCell(svc)}</div>
              </div>
              <div style={{ display: "flex", gap: 4, marginTop: 6, marginLeft: -8 }}>{actions(svc)}</div>
            </div>
          ))}
        </div>

        {!loading && pageRows.length === 0 && (
          <div style={{ padding: "40px 20px", textAlign: "center" }}>
            {failed ? (
              <>
                <div role="alert" style={{ fontWeight: 600, marginBottom: 6 }}>The price list could not be loaded</div>
                <button className="btn-outline" onClick={load} style={{ fontSize: 13, padding: "8px 16px", display: "inline-flex", alignItems: "center", gap: 6 }}><RefreshCw size={14} /> Try again</button>
              </>
            ) : filtering ? (
              <>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>No service matches</div>
                <div style={{ fontSize: 13, color: "var(--color-text-muted)", marginBottom: 12 }}>Try a different word, or clear the filters.</div>
                <button className="btn-outline" onClick={() => { setQuery(""); setCategoryFilter(""); setPage(1); }} style={{ fontSize: 13, padding: "8px 16px" }}>Clear filters</button>
              </>
            ) : (
              <>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>Your price list is empty</div>
                <div style={{ fontSize: 13, color: "var(--color-text-muted)", marginBottom: 14 }}>Add the consultations, tests and procedures you charge for.</div>
                <button className="btn-primary" onClick={() => setModal({})} style={{ fontSize: 13, padding: "9px 18px" }}>Add the first service</button>
              </>
            )}
          </div>
        )}

        {!loading && filtered.length > 0 && (
          <PaginationControls pagination={pagination} page={current} pageSize={pageSize} pageSizeOptions={PAGE_SIZES}
            onPageChange={setPage} onPageSizeChange={setPageSize} />
        )}
      </section>

      {modal && <ServiceModal service={modal.service} duplicate={modal.duplicate} categories={categories} services={services} announce={announce}
        onClose={() => setModal(null)} onCategoryAdded={onCategoriesChanged}
        onSaved={(message) => { setModal(null); toastSuccess(message); load(); }} />}
      {removing && <ConfirmRemove service={removing} busy={removeBusy} onCancel={() => setRemoving(null)} onConfirm={confirmRemove} />}
    </div>
  );
}

// ── Managed lists (service categories, payment modes): search, page, add, edit, switch on/off, remove ──
const CATEGORY_LIST = {
  title: "Service categories", noun: "category", plural: "categories",
  blurb: "They organise the services in your price list.",
  listEndpoint: API_ENDPOINTS.BILLING.SERVICE_CATEGORIES, itemEndpoint: API_ENDPOINTS.BILLING.SERVICE_CATEGORY,
  hasDescription: true, nameExample: "e.g. Radiology", descriptionExample: "e.g. X-ray, CT and ultrasound",
  addSubtitle: "Create a new category for the price list.", editSubtitle: "Update this category.",
  usage: (c) => c.service_count || 0,
  meta: (c) => `${c.description || "No description"} · ${c.service_count} ${c.service_count === 1 ? "service" : "services"}`,
  toggleLabel: (c) => `Use ${c.name} for new services`,
  emptyHint: "Add groups such as Consultation, Procedure or Tests.",
  switchOffText: (c) => `${c.service_count} ${c.service_count === 1 ? "service uses" : "services use"} this category, so it can't be deleted. It will be switched off: it disappears from the Add service list, and those services and all past bills keep it. You can switch it back on any time.`,
  removeText: "No service uses this category. It will be removed. Past bills and records are not changed.",
};
const PAYMENT_LIST = {
  title: "Payment modes", noun: "payment mode", plural: "payment modes",
  blurb: "Switch off what you don't accept; patients see the rest when booking. “Online” needs a payment gateway connected before it works, so leave it off until then.",
  listEndpoint: API_ENDPOINTS.BILLING.PAYMENT_MODES, itemEndpoint: API_ENDPOINTS.BILLING.PAYMENT_MODE,
  hasDescription: false, nameExample: "e.g. Cheque",
  addSubtitle: "Add a way patients can pay.", editSubtitle: "Update this payment mode.",
  usage: () => 0,
  meta: (c) => (c.is_system ? "Can be switched off, not renamed or removed" : "Added by you"),
  toggleLabel: (c) => `Accept ${c.name}`,
  emptyHint: "Add the ways patients can pay, such as Cash, Card or UPI.",
  removeText: "It will be removed from the list. Payments already taken with it keep it.",
};

function ListItemModal({ cfg, item, onClose, onSaved, announce }) {
  const { toastApiError } = useToast();
  const editing = Boolean(item);
  const locked = Boolean(item?.is_system);
  const [form, setForm] = useState({ name: item?.name || "", description: item?.description || "" });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const dialogRef = useRef(null);
  const nameRef = useRef(null);
  useDialog(dialogRef, onClose);
  useEffect(() => { nameRef.current?.focus(); nameRef.current?.select?.(); }, []);

  const set = (k) => (e) => { setForm(f => ({ ...f, [k]: e.target.value })); setErrors(er => ({ ...er, [k]: undefined })); };
  const Noun = cfg.noun.charAt(0).toUpperCase() + cfg.noun.slice(1);

  async function submit(e) {
    e.preventDefault();
    if (saving) return;
    const name = form.name.trim();
    if (!name) { setErrors({ name: `Enter the ${cfg.noun} name.` }); nameRef.current?.focus(); announce(`Enter the ${cfg.noun} name.`); return; }
    setSaving(true);
    try {
      const payload = cfg.hasDescription ? { name, description: form.description.trim() } : { name };
      if (editing) await apiClient.patch(cfg.itemEndpoint(item.list_item_id), payload);
      else await apiClient.post(cfg.listEndpoint, payload);
      announce(editing ? `${name} updated.` : `${name} added.`);
      onSaved(editing ? `${Noun} updated.` : `${Noun} added.`);
    } catch (err) {
      const fields = err?.errors || {};
      const mapped = {};
      Object.keys(fields).forEach(k => { mapped[k] = Array.isArray(fields[k]) ? fields[k][0] : String(fields[k]); });
      if (mapped.name === "Already in use." || /already exists/i.test(mapped.name || "")) mapped.name = `A ${cfg.noun} with this name already exists.`;
      if (Object.keys(mapped).length) setErrors(mapped); else toastApiError(err, `Could not save the ${cfg.noun}.`);
    } finally {
      setSaving(false);
    }
  }

  const fieldErr = (k) => errors[k] && <div id={`li-err-${k}`} role="alert" style={{ fontSize: 12.5, color: "var(--color-error)", marginTop: 5 }}>{errors[k]}</div>;

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 700, background: "rgba(15,23,20,0.5)", display: "grid", placeItems: "center", padding: 16 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form ref={dialogRef} onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby="li-title" noValidate
        style={{ width: "100%", maxWidth: 460, maxHeight: "calc(100vh - 32px)", overflowY: "auto", background: "var(--color-surface)", borderRadius: 16, boxShadow: "0 24px 60px rgba(0,0,0,0.28)" }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12, padding: "18px 22px", borderBottom: "1px solid var(--color-border)" }}>
          <div>
            <h3 id="li-title" style={{ margin: 0, fontSize: 16 }}>{editing ? `Edit ${cfg.noun}` : `Add ${cfg.noun}`}</h3>
            <div style={{ fontSize: 12.5, color: "var(--color-text-muted)", marginTop: 2 }}>{editing ? cfg.editSubtitle : cfg.addSubtitle}</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="bs-icon"><X size={18} /></button>
        </div>
        <div style={{ padding: 22, display: "grid", gap: 16 }}>
          <div>
            <label style={labelStyle} htmlFor="li-name">{Noun} name</label>
            <input id="li-name" ref={nameRef} style={{ ...inputStyle, width: "100%", ...(errors.name ? { borderColor: "var(--color-error)" } : null) }} value={form.name} onChange={set("name")}
              maxLength={50} placeholder={cfg.nameExample} disabled={locked} aria-invalid={errors.name ? true : undefined} aria-describedby={errors.name ? "li-err-name" : locked ? "li-locked" : undefined} />
            {locked && <div id="li-locked" style={hintStyle}>This one is built in, so its name can't be changed. You can switch it on or off.</div>}
            {fieldErr("name")}
          </div>
          {cfg.hasDescription && (
            <div>
              <label style={labelStyle} htmlFor="li-desc">Description <span style={{ fontWeight: 400, color: "var(--color-text-muted)" }}>(optional)</span></label>
              <input id="li-desc" style={{ ...inputStyle, width: "100%" }} value={form.description} onChange={set("description")} maxLength={200} placeholder={cfg.descriptionExample} />
              {fieldErr("description")}
            </div>
          )}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, padding: "14px 22px", borderTop: "1px solid var(--color-border)" }}>
          <button type="button" className="btn-outline" onClick={onClose} style={{ fontSize: 13, padding: "9px 16px", minHeight: 40 }}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving} style={{ fontSize: 13, padding: "9px 18px", minHeight: 40 }}>{saving ? "Saving…" : editing ? `Update ${cfg.noun}` : `Save ${cfg.noun}`}</button>
        </div>
      </form>
    </div>
  );
}

function ManagedList({ cfg, onChanged, announce }) {
  const { toastSuccess, toastApiError } = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [modal, setModal] = useState(null);          // null | {item?}
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    apiClient.get(cfg.listEndpoint, { params: { all: 1 } })
      .then(r => { setRows(r.data?.data || []); setFailed(false); })
      .catch(() => { setRows([]); setFailed(true); })
      .finally(() => setLoading(false));
  }, [cfg]);
  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(c => !q || c.name.toLowerCase().includes(q) || (c.description || "").toLowerCase().includes(q));
  }, [rows, query]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, totalPages);
  const pageRows = filtered.slice((current - 1) * pageSize, current * pageSize);
  const pagination = { total_pages: totalPages, has_next: current < totalPages, has_previous: current > 1, total_count: filtered.length };
  const off = rows.filter(c => !c.is_active).length;

  function changed(message) {
    toastSuccess(message);
    load();
    onChanged?.();
  }

  async function toggle(c) {
    try {
      await apiClient.patch(cfg.itemEndpoint(c.list_item_id), { is_active: !c.is_active });
      const message = `${c.name} switched ${c.is_active ? "off" : "on"}.`;
      announce(message);
      changed(message);
    } catch (err) {
      toastApiError(err, `Could not switch ${c.name} ${c.is_active ? "off" : "on"}.`);
    }
  }

  // Something that is in use is never deleted: it is switched off, and what already uses it keeps it.
  async function confirmRemove() {
    const c = removing;
    setBusy(true);
    try {
      if (cfg.usage(c) > 0) {
        await apiClient.patch(cfg.itemEndpoint(c.list_item_id), { is_active: false });
        announce(`${c.name} switched off.`);
        changed(`${c.name} switched off.`);
      } else {
        try {
          await apiClient.delete(cfg.itemEndpoint(c.list_item_id));
          announce(`${c.name} removed.`);
          changed(`${c.name} removed.`);
        } catch {
          await apiClient.patch(cfg.itemEndpoint(c.list_item_id), { is_active: false });    // past records still use it
          announce(`${c.name} switched off.`);
          changed(`${c.name} is used by past records, so it was switched off instead.`);
        }
      }
      setRemoving(null);
    } catch (err) {
      toastApiError(err, `Could not remove the ${cfg.noun}.`);
    } finally {
      setBusy(false);
    }
  }

  const inUse = removing ? cfg.usage(removing) > 0 : false;

  return (
    <section className="card" aria-label={cfg.title} style={{ padding: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "16px 20px", borderBottom: "1px solid var(--color-border)" }}>
        <div style={{ minWidth: 0 }}>
          <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 650 }}>{cfg.title}</h3>
          <div style={{ fontSize: 12.5, color: "var(--color-text-muted)", marginTop: 2 }}>
            {loading ? "Loading…" : `${rows.length} ${rows.length === 1 ? cfg.noun : cfg.plural}${off ? ` · ${off} switched off` : ""}`}
          </div>
        </div>
        <button className="btn-primary" onClick={() => setModal({})} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, padding: "0 16px", minHeight: 40, whiteSpace: "nowrap", flexShrink: 0 }}><Plus size={15} /> Add {cfg.noun}</button>
      </header>

      <div style={{ padding: "12px 20px 0", minHeight: 52, fontSize: 12.5, lineHeight: 1.5, color: "var(--color-text-muted)" }}>{cfg.blurb}</div>

      <div style={{ padding: "8px 20px 14px" }}>
        <div style={{ position: "relative", maxWidth: 360 }}>
          <Search size={15} aria-hidden="true" style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-muted)" }} />
          <input aria-label={`Search ${cfg.plural}`} value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} placeholder={`Search ${cfg.plural}`} style={{ ...inputStyle, width: "100%", paddingLeft: 34, minHeight: 40 }} />
        </div>
      </div>

      <ul style={{ listStyle: "none", margin: 0, padding: 0, flex: 1 }}>
        {loading && Array.from({ length: 3 }).map((_, i) => <li key={i} style={{ padding: "16px 20px", borderTop: "1px solid var(--color-border)" }}><div className="bs-skel" style={{ height: 14, width: `${40 + i * 12}%` }} /></li>)}
        {!loading && pageRows.map(c => (
          <li key={c.list_item_id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 20px", borderTop: "1px solid var(--color-border)" }}>
            <div style={{ flex: 1, minWidth: 0, opacity: c.is_active ? 1 : 0.6 }}>
              <div style={{ fontWeight: 600, fontSize: 14, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                {c.name}
                {c.is_system && <span className="badge badge--info" style={{ fontSize: 10, display: "inline-flex", alignItems: "center", gap: 3 }}><Lock size={9} aria-hidden="true" /> Built in</span>}
                {!c.is_active && <span className="badge badge--warning" style={{ fontSize: 10 }}>Switched off</span>}
              </div>
              <div style={{ fontSize: 12.5, color: "var(--color-text-muted)", marginTop: 2 }}>{cfg.meta(c)}</div>
            </div>
            <Switch checked={c.is_active} label={cfg.toggleLabel(c)} onChange={() => toggle(c)} />
            <button type="button" className="bs-icon" title="Edit" aria-label={`Edit ${c.name}`} onClick={() => setModal({ item: c })}><Pencil size={15} /></button>
            {c.is_system
              ? <span className="bs-icon" aria-hidden="true" style={{ visibility: "hidden" }} />
              : <button type="button" className="bs-icon" data-danger="true" title="Remove" aria-label={`Remove ${c.name}`} onClick={() => setRemoving(c)}><Trash2 size={15} /></button>}
          </li>
        ))}
      </ul>

      {!loading && pageRows.length === 0 && (
        <div style={{ padding: "32px 20px", textAlign: "center", borderTop: "1px solid var(--color-border)" }}>
          {failed ? (
            <>
              <div role="alert" style={{ fontWeight: 600, marginBottom: 6 }}>The {cfg.plural} could not be loaded</div>
              <button className="btn-outline" onClick={load} style={{ fontSize: 13, padding: "8px 16px", display: "inline-flex", alignItems: "center", gap: 6 }}><RefreshCw size={14} /> Try again</button>
            </>
          ) : query.trim() ? (
            <div style={{ fontSize: 13, color: "var(--color-text-muted)" }}>No {cfg.noun} matches “{query.trim()}”.</div>
          ) : (
            <>
              <div style={{ fontWeight: 600, marginBottom: 4 }}>No {cfg.plural} yet</div>
              <div style={{ fontSize: 13, color: "var(--color-text-muted)", marginBottom: 12 }}>{cfg.emptyHint}</div>
              <button className="btn-primary" onClick={() => setModal({})} style={{ fontSize: 13, padding: "9px 18px" }}>Add the first {cfg.noun}</button>
            </>
          )}
        </div>
      )}

      {!loading && filtered.length > 0 && (
        <PaginationControls pagination={pagination} page={current} pageSize={pageSize} pageSizeOptions={PAGE_SIZES}
          onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
      )}

      {modal && <ListItemModal cfg={cfg} item={modal.item} announce={announce} onClose={() => setModal(null)} onSaved={(message) => { setModal(null); changed(message); }} />}
      {removing && (
        <ConfirmDialog title={inUse ? `Switch off “${removing.name}”?` : `Remove “${removing.name}”?`} confirmLabel={inUse ? "Switch off" : "Remove"}
          busy={busy} onCancel={() => setRemoving(null)} onConfirm={confirmRemove}>
          {inUse ? cfg.switchOffText(removing) : cfg.removeText}
        </ConfirmDialog>
      )}
    </section>
  );
}

// ── Tab: categories and payment modes ────────────────────────────────────────
function ListsTab({ onCategoriesChanged, announce }) {
  return (
    <div>
      <TabIntro icon={ListChecks} title="Categories & payment modes">The lists your price list and your front desk choose from.</TabIntro>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(400px, 1fr))", gap: 20, alignItems: "stretch" }}>
        <ManagedList cfg={CATEGORY_LIST} onChanged={onCategoriesChanged} announce={announce} />
        <ManagedList cfg={PAYMENT_LIST} announce={announce} />
      </div>
    </div>
  );
}

// ── The page ─────────────────────────────────────────────────────────────────
const TABS = [
  { key: "prices",    label: "Price list",                  icon: Tag },
  { key: "fees",      label: "Consultation tax",             icon: Receipt },
  { key: "lists",     label: "Categories & payment modes",  icon: ListChecks },
];

export default function BillingSetupPage() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(t => t.key === params.get("tab")) ? params.get("tab") : "prices";
  const setTab = useCallback((key) => setParams({ tab: key }, { replace: true }), [setParams]);

  const [categories, setCategories] = useState([]);
  const [live, setLive] = useState("");
  const [dirty, setDirty] = useState({});
  const bs = useBillingSettings();
  const tabRefs = useRef({});

  const announce = useCallback((message) => { setLive(""); setTimeout(() => setLive(message), 40); }, []);
  const onDirty = useCallback((key, value) => setDirty(d => (d[key] === value ? d : { ...d, [key]: value })), []);

  const loadCategories = useCallback(() => {
    apiClient.get(API_ENDPOINTS.BILLING.SERVICE_CATEGORIES)
      .then(r => setCategories(r.data?.data || []))
      .catch(() => setCategories([]));
  }, []);
  useEffect(() => { loadCategories(); }, [loadCategories]);

  const anyDirty = Object.values(dirty).some(Boolean);
  useEffect(() => {
    if (!anyDirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [anyDirty]);

  function onTabKey(e, index) {
    const last = TABS.length - 1;
    const next = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setTab(TABS[next].key);
    tabRefs.current[TABS[next].key]?.focus();
  }

  const settingsBody = (render) => bs.loadError ? <LoadError what="Billing settings" onRetry={bs.load} /> : !bs.settings ? <SettingsSkeleton /> : render;

  return (
    <AppShell>
      <PageShell title="Billing Setup">
        <style>{CSS}</style>
        <div className="bs-sr" role="status" aria-live="polite">{live}</div>

        <div className="bs-intro" style={{ margin: "-8px 0 16px", maxWidth: 720 }}>
          <p style={{ margin: "0 0 4px", fontSize: 13.5, color: "var(--color-text-muted)", lineHeight: 1.55 }}>
            Set what your hospital charges. Changes apply to new bills; bills already made keep the prices they were made with.
          </p>
          <details>
            <summary><Info size={14} aria-hidden="true" /> How bills work</summary>
            <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--color-text-muted)", lineHeight: 1.55 }}>
              Bill stages are fixed by the system: Draft, Issued, Paid, Partially paid and Cancelled.
            </p>
          </details>
        </div>

        <div className="bs-tabs" role="tablist" aria-label="Billing setup sections">
          {TABS.map((t, i) => {
            const Icon = t.icon;
            const unsaved = (t.key === "fees" && dirty.fees);
            return (
              <button key={t.key} ref={el => { tabRefs.current[t.key] = el; }} type="button" role="tab" id={`bs-tab-${t.key}`} className="bs-tab"
                aria-selected={tab === t.key} aria-controls={`bs-panel-${t.key}`} tabIndex={tab === t.key ? 0 : -1}
                onClick={() => setTab(t.key)} onKeyDown={e => onTabKey(e, i)}>
                <Icon size={15} aria-hidden="true" />{t.label}
                {unsaved && <><span className="bs-dot" aria-hidden="true" /><span className="bs-sr">unsaved changes</span></>}
              </button>
            );
          })}
        </div>

        <div role="tabpanel" id="bs-panel-prices" aria-labelledby="bs-tab-prices" hidden={tab !== "prices"}>
          <ServiceCatalog categories={categories} onCategoriesChanged={loadCategories} announce={announce} goToLists={() => setTab("lists")} />
        </div>
        <div role="tabpanel" id="bs-panel-fees" aria-labelledby="bs-tab-fees" hidden={tab !== "fees"}>
          {settingsBody(<FeesTab bs={bs} announce={announce} onDirty={onDirty} goToPrices={() => setTab("prices")} />)}
        </div>
        <div role="tabpanel" id="bs-panel-lists" aria-labelledby="bs-tab-lists" hidden={tab !== "lists"}>
          <ListsTab onCategoriesChanged={loadCategories} announce={announce} />
        </div>
      </PageShell>
    </AppShell>
  );
}
