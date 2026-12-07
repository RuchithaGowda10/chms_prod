/** pages/platform-admin/SubscriptionsPage.jsx */
import { useState, useEffect, useCallback } from "react";
import { AlertTriangle, Building2 } from "lucide-react";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import apiClient     from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import {
  SUB_STATUS_META, ATTENTION_STATUSES, licenceText,
  IpdBadge, HospitalDetailDrawer,
} from "./shared";

const STATUS_ORDER = ["frozen", "suspended", "read_only", "grace", "trial", "active"];

function HospitalRow({ hospital, onManage }) {
  const usage = hospital.usage || {};
  return (
    <div className="card card--interactive" style={{
      display: "flex", alignItems: "center", gap: 14, padding: "14px 18px", cursor: "pointer",
    }} onClick={() => onManage(hospital)}>
      <div className="icon-chip icon-chip--green" style={{ width: 34, height: 34, flexShrink: 0 }}>
        <Building2 size={16} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 14.5 }}>{hospital.name}</div>
        <div style={{ fontSize: 12.5, color: "var(--color-text-muted)" }}>
          {hospital.city}{hospital.state ? `, ${hospital.state}` : ""}
        </div>
      </div>
      <IpdBadge subscription={hospital.subscription} />
      <div style={{ fontSize: 12, color: "var(--color-text-muted)", width: 230, textAlign: "right" }}>
        {licenceText(hospital.subscription)}
        <div>{usage.users ?? "—"} users · {usage.branches ?? "—"} branches in use</div>
      </div>
    </div>
  );
}

export default function SubscriptionsPage() {
  const api = apiClient;
  const [hospitals, setHospitals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(null);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const { data: res } = await api.get(`${API_ENDPOINTS.PLATFORM.HOSPITALS}?page=1&page_size=100`);
      setHospitals(res.data?.results || []);
    } catch {
      setHospitals([]);
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const grouped = STATUS_ORDER.reduce((acc, s) => {
    acc[s] = hospitals.filter(t => t.subscription?.status === s);
    return acc;
  }, {});
  const ipdOn = hospitals.filter(x => x.subscription?.ipd_enabled).length;
  const licenceTotals = hospitals.reduce((acc, x) => {
    acc.users += x.subscription?.max_users || 0;
    acc.beds += x.subscription?.max_beds || 0;
    return acc;
  }, { users: 0, beds: 0 });
  const attentionTotal = ATTENTION_STATUSES.reduce((sum, s) => sum + grouped[s].length, 0);

  return (
    <AppShell>
      <PageShell title="Subscriptions">

        {loading ? (
          <div style={{ textAlign: "center", padding: 60, color: "var(--color-text-muted)" }}>Loading…</div>
        ) : (
          <>
            {/* Licences: every feature is open to every hospital; a licence sets users, branches and whether IPD is included */}
            <div className="card" style={{ padding: "18px 22px", marginBottom: 24 }}>
              <div className="stat-label" style={{ marginBottom: 12 }}>Licences</div>
              <div style={{ display: "flex", gap: 22, flexWrap: "wrap", fontSize: 13.5 }}>
                <span>IPD + OPD <strong>{ipdOn}</strong></span>
                <span>OPD only <strong>{hospitals.length - ipdOn}</strong></span>
                <span>Users licensed <strong>{licenceTotals.users.toLocaleString()}</strong></span>
                <span>Beds licensed <strong>{licenceTotals.beds.toLocaleString()}</strong></span>
              </div>
            </div>

            {attentionTotal > 0 && (
              <div style={{
                display: "flex", alignItems: "center", gap: 10, padding: "12px 18px", borderRadius: 12,
                background: "var(--color-error-light)", color: "var(--color-error)", marginBottom: 24, fontSize: 13.5, fontWeight: 600,
              }}>
                <AlertTriangle size={16} />
                {attentionTotal} hospital{attentionTotal === 1 ? "" : "s"} need attention below.
              </div>
            )}

            {STATUS_ORDER.map(status => {
              const list = grouped[status];
              if (list.length === 0) return null;
              const meta = SUB_STATUS_META[status];
              return (
                <div key={status} style={{ marginBottom: 28 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                    <span style={{ width: 8, height: 8, borderRadius: "50%", background: meta.fg, display: "inline-block" }} />
                    <span style={{ fontSize: 13, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em", color: meta.fg }}>
                      {meta.label}
                    </span>
                    <span style={{ fontSize: 12.5, color: "var(--color-text-muted)" }}>({list.length})</span>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {list.map(t => (
                      <HospitalRow key={t.hospital_id} hospital={t} onManage={setSelected} />
                    ))}
                  </div>
                </div>
              );
            })}

            {hospitals.length === 0 && (
              <div className="card" style={{ textAlign: "center", padding: 60, color: "var(--color-text-muted)" }}>
                No hospitals yet.
              </div>
            )}
          </>
        )}

        {selected && (
          <HospitalDetailDrawer
            hospital={selected}
            onClose={() => setSelected(null)}
            onChanged={fetchAll}
          />
        )}
      </PageShell>
    </AppShell>
  );
}
