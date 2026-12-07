/** pages/platform-admin/RetentionCard.jsx — how long the platform keeps its own records (DPDP Act section 8(7)). No period is set until counsel says what to keep each for;
 *  nothing is erased until the mode is switched from "Report only" to "Erase". */
import { useEffect, useState } from "react";
import { askConfirm } from "../../components/common/ConfirmHost";
import { Hourglass } from "lucide-react";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import { useToast } from "../../hooks/useToast";
import DpdpRef from "../../components/common/DpdpRef";

export default function RetentionCard() {
  const { toastSuccess, toastApiError } = useToast();
  const [data, setData] = useState(null);
  const [periods, setPeriods] = useState({});
  const [mode, setMode] = useState("report");
  const [saving, setSaving] = useState(false);

  const apply = (d) => { setData(d); setPeriods(d.periods || {}); setMode(d.mode || "report"); };
  useEffect(() => { apiClient.get(API_ENDPOINTS.PLATFORM.RETENTION).then(({ data: r }) => apply(r?.data || {})).catch((e) => toastApiError(e, "Could not load retention.")); }, [toastApiError]);

  async function save() {
    if (mode === "erase" && !(await askConfirm({ title: "Switch to erasing old records?", message: "From now on, records past their keeping period are deleted every night and cannot be recovered.", confirmLabel: "Switch to erase", danger: true }))) return;
    setSaving(true);
    try {
      const { data: r } = await apiClient.put(API_ENDPOINTS.PLATFORM.RETENTION, { periods, mode });
      apply(r?.data || {});
      toastSuccess("Saved.");
    } catch (e) { toastApiError(e, "Could not save."); }
    finally { setSaving(false); }
  }

  const dirty = data && (JSON.stringify(periods) !== JSON.stringify(data.periods || {}) || mode !== data.mode);

  return (
    <div className="card" style={{ padding: "20px 22px", marginTop: 24 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
        <span style={{ width: 38, height: 38, borderRadius: 11, display: "inline-flex", alignItems: "center", justifyContent: "center", background: "var(--color-primary-light, #e9f1ec)", color: "var(--color-primary)" }}><Hourglass size={19} /></span>
        <div style={{ fontWeight: 700, fontSize: "var(--font-size-md)", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>Retention <DpdpRef s="8(7)" /></div>
      </div>
      <p style={{ color: "var(--color-text-secondary)", margin: "0 0 14px", lineHeight: 1.55 }}>
        How long the platform keeps its own records before they are erased. Leave a period blank to keep that kind for as long as you like. Fill in a period only once your lawyer has said what it must be.
        This does not touch hospitals&apos; medical records, which follow the medical record laws, or the hospitals&apos; audit logs, which cannot be deleted.
      </p>
      {!data ? <div style={{ color: "var(--color-text-muted)" }}>Loading…</div> : (
        <>
          <div style={{ display: "grid", gap: 8 }}>
            {data.kinds.map((k) => (
              <div key={k.kind} style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", border: "1px solid var(--color-border)", borderRadius: 10, padding: "10px 14px" }}>
                <span style={{ flex: "1 1 280px" }}>{k.label}</span>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "var(--font-size-sm)" }}>Keep for
                  <input type="number" min="1" max="50" value={periods[k.kind] ?? ""} onChange={(e) => setPeriods((p) => ({ ...p, [k.kind]: e.target.value }))} aria-label={`${k.label}: years to keep`}
                    style={{ width: 70, padding: "6px 8px", border: "1.5px solid var(--color-border-strong, #b8c2bd)", borderRadius: 8, font: "inherit" }} /> years
                </label>
                <span style={{ minWidth: 130, textAlign: "right", fontSize: "var(--font-size-sm)", color: (data.due?.[k.kind] || 0) > 0 ? "#92400e" : "var(--color-text-muted)" }}>
                  {data.periods?.[k.kind] ? `${data.due?.[k.kind] ?? 0} past the period` : "not set: kept"}
                </span>
              </div>
            ))}
          </div>
          <div role="radiogroup" aria-label="What to do with records past their period" style={{ display: "flex", gap: 20, flexWrap: "wrap", margin: "14px 0 6px" }}>
            {[["report", "Report only", "count them each night, delete nothing"], ["erase", "Erase", "delete them each night"]].map(([v, label, text]) => (
              <label key={v} style={{ display: "inline-flex", gap: 8, alignItems: "flex-start", cursor: "pointer" }}>
                <input type="radio" name="retention-mode" checked={mode === v} onChange={() => setMode(v)} style={{ marginTop: 3 }} />
                <span><b>{label}</b><br /><span style={{ color: "var(--color-text-muted)", fontSize: "var(--font-size-sm)" }}>{text}</span></span>
              </label>
            ))}
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 8 }}>
            <button type="button" className="btn-outline" onClick={() => apply(data)} disabled={!dirty || saving}>Reset</button>
            <button type="button" className="btn-primary" onClick={save} disabled={!dirty || saving}>{saving ? "Saving…" : "Save"}</button>
          </div>
          <p style={{ color: "var(--color-text-muted)", fontSize: "var(--font-size-sm)", margin: "10px 0 0" }}>
            The nightly check runs once the schedule is registered with <code>python manage.py apply_retention --register-schedule</code>.
          </p>
        </>
      )}
    </div>
  );
}
