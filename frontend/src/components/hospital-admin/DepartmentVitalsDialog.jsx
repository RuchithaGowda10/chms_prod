/** components/hospital-admin/DepartmentVitalsDialog.jsx — the vitals one department captures. Standard readings (BP, pulse, …) can be renamed,
 *  reordered, switched off or made required; the admin can add the department's own readings (a number, a choice, yes/no or short text). */
import { useEffect, useState } from "react";
import { Activity, ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Dialog } from "../common/Dialog";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import { useToast } from "../../hooks/useToast";

const TYPE_LABELS = { integer: "Whole number", decimal: "Number with decimals", choice: "Pick from a list", yesno: "Yes / No", text: "Short text", bp: "Two numbers (upper / lower)" };
const toCode = (label) => label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "v_$1").slice(0, 30);

const cell = { padding: "6px 8px", borderBottom: "1px solid var(--color-border)", verticalAlign: "top", fontSize: 13 };
const small = { width: 70 };

export default function DepartmentVitalsDialog({ department, onClose }) {
  const { toastSuccess, toastApiError } = useToast();
  const [items, setItems] = useState(null);
  const [types, setTypes] = useState([]);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiClient.get(API_ENDPOINTS.ORG.DEPARTMENT_VITALS(department.department_id))
      .then(({ data: res }) => { setItems(res.data.items.map((i) => ({ ...i, _new: false }))); setTypes(res.data.types || []); })
      .catch((err) => { toastApiError(err, "Could not load the vitals setup."); onClose(); });
  }, [department.department_id]);   // eslint-disable-line react-hooks/exhaustive-deps

  const update = (n, patch) => setItems((list) => list.map((it, i) => (i === n ? { ...it, ...patch } : it)));
  const move = (n, by) => setItems((list) => {
    const to = n + by;
    if (to < 0 || to >= list.length) return list;
    const copy = [...list]; [copy[n], copy[to]] = [copy[to], copy[n]]; return copy;
  });
  const remove = (n) => setItems((list) => list.filter((_, i) => i !== n));
  const add = () => setItems((list) => [...list, { code: "", label: "", unit: "", type: "integer", enabled: true, required: false, system: false, _new: true }]);

  async function save() {
    setSaving(true); setErrors({});
    const payload = items.map(({ _new, choicesText, normalLow, normalHigh, ...it }) => {
      const out = { ...it, code: it.code || toCode(it.label) };
      if (!it.system && it.type === "choice") out.choices = (choicesText ?? (it.choices || []).join(", ")).split(",").map((c) => c.trim()).filter(Boolean);
      if (!it.system && (it.type === "integer" || it.type === "decimal")) {
        const lo = normalLow ?? it.normal?.[0] ?? "", hi = normalHigh ?? it.normal?.[1] ?? "";
        out.normal = lo === "" && hi === "" ? [] : [lo === "" ? null : lo, hi === "" ? null : hi];
      }
      return out;
    });
    try {
      await apiClient.put(API_ENDPOINTS.ORG.DEPARTMENT_VITALS(department.department_id), { items: payload });
      toastSuccess(`Vitals for ${department.name} saved.`);
      onClose();
    } catch (err) {
      setErrors(err?.response?.data?.errors || {});
      toastApiError(err, "Could not save the vitals setup.");
    } finally { setSaving(false); }
  }

  return (
    <Dialog title={`Vitals: ${department.name}`} icon={Activity} size="xl" busy={saving} onClose={() => { if (!saving) onClose(); }}
      subtitle="What the nurse records for patients of this department, in this order. Every branch uses the same list."
      footer={<>
        <button type="button" className="btn-outline ad-btn" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="button" className="btn-primary ad-btn" onClick={save} disabled={saving || !items}>{saving ? "Saving…" : "Save vitals"}</button>
      </>}
    >
      {!items ? <div className="br-muted">Loading…</div> : (
        <>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ textAlign: "left", fontSize: 12, color: "var(--color-text-muted)" }}>
                <th style={cell}>Order</th><th style={cell}>Show</th><th style={cell}>Name</th><th style={cell}>Type</th>
                <th style={cell}>Unit</th><th style={cell}>Allowed / normal range, options</th><th style={cell}>Required</th><th style={cell} />
              </tr>
            </thead>
            <tbody>
              {items.map((it, n) => (
                <tr key={it.code || `new-${n}`} style={{ opacity: it.enabled ? 1 : 0.55 }}>
                  <td style={cell}>
                    <button type="button" className="br-link" onClick={() => move(n, -1)} disabled={n === 0} aria-label="Move up"><ArrowUp size={14} /></button>
                    <button type="button" className="br-link" onClick={() => move(n, 1)} disabled={n === items.length - 1} aria-label="Move down"><ArrowDown size={14} /></button>
                  </td>
                  <td style={cell}><input type="checkbox" checked={!!it.enabled} onChange={(e) => update(n, { enabled: e.target.checked })} aria-label={`Show ${it.label}`} /></td>
                  <td style={cell}>
                    <input className="form-input" value={it.label} maxLength={60} placeholder="e.g. Pain score" onChange={(e) => update(n, { label: e.target.value })} />
                    {it.system ? <div className="br-muted" style={{ fontSize: 11 }}>Standard{it.minors_only ? " · under 18 only" : ""}</div>
                      : it._new ? <div className="br-muted" style={{ fontSize: 11 }}>Code: {it.code || toCode(it.label) || "…"}</div>
                      : <div className="br-muted" style={{ fontSize: 11 }}>Code: {it.code}</div>}
                    {errors[n] && <div className="field-error" style={{ marginTop: 4 }}>{errors[n]}</div>}
                  </td>
                  <td style={cell}>
                    {it.system || !it._new ? TYPE_LABELS[it.type] || it.type : (
                      <select className="form-input" value={it.type} onChange={(e) => update(n, { type: e.target.value })}>
                        {types.map((t) => <option key={t} value={t}>{TYPE_LABELS[t] || t}</option>)}
                      </select>
                    )}
                  </td>
                  <td style={cell}>
                    {it.system ? it.unit : <input className="form-input" style={small} value={it.unit || ""} maxLength={20} placeholder="e.g. /10" onChange={(e) => update(n, { unit: e.target.value })} />}
                  </td>
                  <td style={cell}>
                    {it.system ? (it.type === "bp" ? "40–300 / 20–200" : `${it.min}–${it.max}`)
                      : it.type === "integer" || it.type === "decimal" ? (
                        <div style={{ display: "grid", gridTemplateColumns: "auto auto", gap: 4, alignItems: "center", fontSize: 12 }}>
                          <span>Allowed</span>
                          <span><input aria-label="min" className="form-input" style={small} type="number" step="any" value={it.min ?? ""} onChange={(e) => update(n, { min: e.target.value })} placeholder="min" /> – <input aria-label="max" className="form-input" style={small} type="number" step="any" value={it.max ?? ""} onChange={(e) => update(n, { max: e.target.value })} placeholder="max" /></span>
                          <span>Normal</span>
                          <span><input aria-label="low" className="form-input" style={small} type="number" step="any" value={it.normalLow ?? it.normal?.[0] ?? ""} onChange={(e) => update(n, { normalLow: e.target.value })} placeholder="low" /> – <input aria-label="high" className="form-input" style={small} type="number" step="any" value={it.normalHigh ?? it.normal?.[1] ?? ""} onChange={(e) => update(n, { normalHigh: e.target.value })} placeholder="high" /></span>
                        </div>
                      ) : it.type === "choice" ? (
                        <input aria-label="Alert, Voice, Pain, Unresponsive" className="form-input" value={it.choicesText ?? (it.choices || []).join(", ")} placeholder="Alert, Voice, Pain, Unresponsive" onChange={(e) => update(n, { choicesText: e.target.value })} />
                      ) : <span className="br-muted">—</span>}
                  </td>
                  <td style={cell}><input type="checkbox" checked={!!it.required} onChange={(e) => update(n, { required: e.target.checked })} aria-label={`${it.label} required`} /></td>
                  <td style={cell}>
                    {!it.system && <button type="button" className="br-tag-x" onClick={() => remove(n)} aria-label={`Remove ${it.label}`} title="Remove"><Trash2 size={13} /></button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" className="br-link" style={{ marginTop: 12 }} onClick={add}><Plus size={13} aria-hidden="true" /> Add a vital</button>
          <p className="br-muted" style={{ fontSize: 12, marginTop: 8 }}>
            Standard readings feed BMI, growth charts and the colour flags, so their unit and limits are fixed; switch one off instead of removing it.
            A reading's name and unit are saved with each visit, so changing them later does not change old readings.
          </p>
        </>
      )}
    </Dialog>
  );
}
