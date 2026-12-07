/** pages/platform-admin/shared.jsx */
import { useState, useEffect } from "react";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import { useToast } from "../../hooks/useToast";

// A hospital's licence: how many users (staff logins, the admin included) and branches, and whether IPD is included (with its beds).
// There are no plans: every other feature is open to every hospital.
export function licenceText(sub) {
  if (!sub) return "No licence";
  return `${sub.max_users} users · ${sub.max_branches} branch${sub.max_branches === 1 ? "" : "es"} · ${sub.ipd_enabled ? `IPD, ${sub.max_beds} beds` : "OPD only"}`;
}

// Subscription lifecycle status — separate from the is_active kill switch.
export const SUB_STATUS_META = {
  trial:     { label: "Trial",        bg: "#e0f2fe", fg: "#075985" },
  active:    { label: "Active",       bg: "#dcfce7", fg: "#166534" },
  grace:     { label: "Grace Period", bg: "#fef3c7", fg: "#92400e" },
  read_only: { label: "Read Only",    bg: "#ffedd5", fg: "#9a3412" },
  frozen:    { label: "Frozen",       bg: "#fee2e2", fg: "#991b1b" },
  suspended: { label: "Suspended",    bg: "#f3e8ff", fg: "#6b21a8" },
};

// Statuses that mean "someone should look at this hospital" — used to
export const ATTENTION_STATUSES = ["grace", "read_only", "frozen", "suspended"];

export function StatusBadge({ isActive }) {
  return (
    <span className={`badge badge--${isActive ? "success" : "error"}`}>
      {isActive ? "Active" : "Suspended"}
    </span>
  );
}

export function SubStatusBadge({ status }) {
  if (!status) return null;
  const m = SUB_STATUS_META[status] || { label: status, bg: "#e5e7eb", fg: "#374151" };
  return (
    <span style={{
      display: "inline-block", padding: "2px 10px", borderRadius: 20,
      fontSize: 11, fontWeight: 600, background: m.bg, color: m.fg,
    }}>{m.label}</span>
  );
}

export function IpdBadge({ subscription }) {
  const t = subscription?.ipd_enabled ? { label: "IPD + OPD", color: "#7c3aed" } : { label: "OPD only", color: "#64748b" };
  return (
    <span style={{
      display: "inline-block", padding: "2px 10px", borderRadius: 20,
      fontSize: 11, fontWeight: 600,
      background: t.color + "22", color: t.color,
    }}>{t.label}</span>
  );
}

// Thin usage-vs-limit bar — e.g. "7 / 10 doctors". max=0 means unlimited.
export function UsageBar({ label, used, max }) {
  if (used === null || used === undefined) {
    return (
      <div>
        <div style={{ fontSize: 11, color: "var(--color-text-muted)", marginBottom: 3 }}>{label}</div>
        <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>Unavailable</div>
      </div>
    );
  }
  const unlimited = !max;
  const pct = unlimited ? 0 : Math.min(100, Math.round((used / max) * 100));
  const over = !unlimited && used > max;
  const near = !unlimited && !over && pct >= 80;
  const barColor = over ? "var(--color-error)" : near ? "var(--color-accent)" : "var(--color-primary)";
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--color-text-muted)", marginBottom: 3 }}>
        <span>{label}</span>
        <span style={{ fontWeight: 600, color: over ? "var(--color-error)" : "var(--color-text)" }}>
          {used}{unlimited ? "" : ` / ${max}`}
        </span>
      </div>
      {!unlimited && (
        <div style={{ height: 5, borderRadius: 3, background: "var(--color-border)", overflow: "hidden" }}>
          <div style={{ height: "100%", width: `${pct}%`, background: barColor, borderRadius: 3 }} />
        </div>
      )}
    </div>
  );
}

export async function fetchAuditLog(hospitalId) {
  const { data: res } = await apiClient.get(API_ENDPOINTS.PLATFORM.HOSPITAL_AUDIT_LOG(hospitalId));
  return res.data || [];
}

// The licence form: users, branches, the IPD toggle and beds. It cannot go below what the hospital already uses (the server checks too).
export function LicenceEditor({ hospital, onSaved }) {
  const sub = hospital.subscription || {};
  const [form, setForm] = useState({ max_users: sub.max_users ?? "", max_branches: sub.max_branches ?? 1, ipd_enabled: !!sub.ipd_enabled, max_beds: sub.max_beds || "" });
  const [saving, setSaving] = useState(false);
  const { toastSuccess, toastApiError } = useToast();
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const changed = String(form.max_users) !== String(sub.max_users ?? "") || String(form.max_branches) !== String(sub.max_branches ?? "")
    || form.ipd_enabled !== !!sub.ipd_enabled || (form.ipd_enabled && String(form.max_beds) !== String(sub.max_beds ?? ""));
  const usage = hospital.usage || {};
  const input = { width: 84, padding: "6px 8px", borderRadius: 8, fontSize: 13, border: "1.5px solid var(--color-border)", background: "var(--color-surface)", color: "var(--color-text)" };

  async function save() {
    setSaving(true);
    try {
      await apiClient.patch(API_ENDPOINTS.PLATFORM.HOSPITAL(hospital.hospital_id), {
        max_users: form.max_users, max_branches: form.max_branches, ipd_enabled: form.ipd_enabled, max_beds: form.ipd_enabled ? form.max_beds : 0,
      });
      toastSuccess("Licence updated.");
      onSaved?.();
    } catch (err) {
      toastApiError(err, "Failed to update the licence.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "end" }}>
        <label style={{ fontSize: 12 }}>Users<br /><input type="number" min={Math.max(1, usage.users || 0)} value={form.max_users} onChange={(e) => set("max_users", e.target.value)} style={input} /></label>
        <label style={{ fontSize: 12 }}>Branches<br /><input type="number" min={Math.max(1, usage.branches || 0)} value={form.max_branches} onChange={(e) => set("max_branches", e.target.value)} style={input} /></label>
        <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6, paddingBottom: 6 }}>
          <input type="checkbox" checked={form.ipd_enabled} onChange={(e) => set("ipd_enabled", e.target.checked)} /> IPD inclusive
        </label>
        {form.ipd_enabled && (
          <label style={{ fontSize: 12 }}>Beds<br /><input type="number" min={Math.max(1, usage.beds || 0)} value={form.max_beds} onChange={(e) => set("max_beds", e.target.value)} style={input} /></label>
        )}
        <button onClick={save} disabled={saving || !changed} className="btn-outline" style={{ fontSize: 12, padding: "6px 14px" }}>{saving ? "…" : "Apply"}</button>
      </div>
      <div style={{ fontSize: 11.5, color: "var(--color-text-muted)" }}>
        Users count every staff login, the hospital admin included. Without IPD the hospital gets OPD only; switching IPD off later hides it but keeps its records.
      </div>
    </div>
  );
}

// Slide-over drawer for viewing/editing one hospital's licence and subscription status
export function HospitalDetailDrawer({ hospital, onClose, onChanged }) {
  const [statusPick, setStatusPick] = useState(hospital.subscription?.status || "trial");
  const [savingStatus, setSavingStatus] = useState(false);
  const [auditLog, setAuditLog] = useState(null);
  const { toastSuccess, toastApiError } = useToast();

  useEffect(() => {
    fetchAuditLog(hospital.hospital_id).then(setAuditLog).catch(() => setAuditLog([]));
     
  }, [hospital.hospital_id]);

  async function applyStatus() {
    if (statusPick === hospital.subscription?.status) return;
    setSavingStatus(true);
    try {
      await apiClient.patch(API_ENDPOINTS.PLATFORM.HOSPITAL(hospital.hospital_id), { status: statusPick });
      toastSuccess(`Status changed to ${SUB_STATUS_META[statusPick]?.label || statusPick}.`);
      fetchAuditLog(hospital.hospital_id).then(setAuditLog);
      onChanged();
    } catch (err) {
      toastApiError(err, "Failed to change status.");
    } finally {
      setSavingStatus(false);
    }
  }

  const selectStyle = {
    padding: "7px 10px", borderRadius: 8, fontSize: 13,
    border: "1.5px solid var(--color-border)", background: "var(--color-surface)",
    color: "var(--color-text)", outline: "none",
  };
  const usage = hospital.usage || {};

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 1000, display: "flex", justifyContent: "flex-end" }}>
      <div onClick={onClose} style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.4)" }} />
      <div style={{
        position: "relative", width: "min(420px, 100%)", height: "100%",
        background: "var(--color-surface)", boxShadow: "-8px 0 30px rgba(0,0,0,0.15)",
        padding: 28, overflowY: "auto",
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 6 }}>
          <div>
            <div style={{ fontFamily: "var(--font-display)", fontSize: 19, fontWeight: 600 }}>{hospital.name}</div>
            <div style={{ fontSize: 13, color: "var(--color-text-muted)" }}>{hospital.city}{hospital.state ? `, ${hospital.state}` : ""}</div>
          </div>
          <button onClick={onClose} style={{ background: "none", border: "none", fontSize: 20, cursor: "pointer", color: "var(--color-text-muted)" }}>✕</button>
        </div>

        <div style={{ display: "flex", gap: 8, margin: "12px 0 20px" }}>
          <StatusBadge isActive={hospital.is_active} />
          <IpdBadge subscription={hospital.subscription} />
          <SubStatusBadge status={hospital.subscription?.status} />
        </div>

        <div style={{ display: "flex", gap: 24, marginBottom: 20 }}>
          <UsageBar label="Users" used={usage.users} max={hospital.subscription?.max_users} />
          <UsageBar label="Branches" used={usage.branches} max={hospital.subscription?.max_branches} />
          {hospital.subscription?.ipd_enabled && <UsageBar label="Beds" used={usage.beds} max={hospital.subscription?.max_beds} />}
        </div>

        <div style={{ display: "grid", gap: 18, marginBottom: 20 }}>
          <div>
            <div className="stat-label" style={{ marginBottom: 6 }}>Licence</div>
            <LicenceEditor hospital={hospital} onSaved={() => { fetchAuditLog(hospital.hospital_id).then(setAuditLog); onChanged(); }} />
          </div>
          <div>
            <div className="stat-label" style={{ marginBottom: 6 }}>Subscription status</div>
            <div style={{ display: "flex", gap: 6 }}>
              <select value={statusPick} onChange={e => setStatusPick(e.target.value)} style={selectStyle}>
                {Object.keys(SUB_STATUS_META).map(s => <option key={s} value={s}>{SUB_STATUS_META[s].label}</option>)}
              </select>
              <button onClick={applyStatus} disabled={savingStatus || statusPick === hospital.subscription?.status}
                className="btn-outline" style={{ fontSize: 12, padding: "6px 14px" }}>
                {savingStatus ? "…" : "Apply"}
              </button>
            </div>
          </div>
        </div>

        <div>
          <div className="dot-label" style={{ marginBottom: 8 }}>Recent changes</div>
          {auditLog === null ? (
            <div style={{ fontSize: 12.5, color: "var(--color-text-muted)" }}>Loading…</div>
          ) : (
            <AuditLogTrail entries={auditLog} />
          )}
        </div>
      </div>
    </div>
  );
}

export function AuditLogTrail({ entries }) {
  if (!entries || entries.length === 0) {
    return <div style={{ fontSize: 12.5, color: "var(--color-text-muted)" }}>No changes recorded yet.</div>;
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 220, overflowY: "auto" }}>
      {entries.map(e => (
        <div key={e.hospital_audit_log_id} style={{ fontSize: 12.5, display: "flex", gap: 8, alignItems: "baseline" }}>
          <span style={{ color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>
            {new Date(e.created_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
          </span>
          <span>
            <strong>{e.action_label}</strong>
            {e.before_value && e.after_value ? `: ${e.before_value} → ${e.after_value}` : ""}
            {e.actor_email && <span style={{ color: "var(--color-text-muted)" }}> · {e.actor_email}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}
