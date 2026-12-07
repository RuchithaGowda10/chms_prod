/** pages/lab/SampleTypesPage.jsx — what tests can be taken from (blood, urine, ...). */
import { useState } from "react";
import { useListPager } from "../../components/common/PaginationControls";
import { AppShell } from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import { useApi } from "../../hooks/useApi";
import { useToast } from "../../hooks/useToast";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";

export default function SampleTypesPage() {
  const { toastSuccess, toastApiError } = useToast();
  const { data, isLoading, refetch } = useApi(API_ENDPOINTS.LAB.SAMPLE_TYPES, { params: { include_inactive: 1 } });
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const types = data || [];
  const [pageTypes, pager] = useListPager(types, 10, "sample types");

  async function add(e) {
    e.preventDefault();
    setSaving(true);
    try { await apiClient.post(API_ENDPOINTS.LAB.SAMPLE_TYPES, { name: name.trim() }); toastSuccess("Sample type added."); setName(""); refetch(); }
    catch (err) { toastApiError(err, "Could not add the sample type."); }
    finally { setSaving(false); }
  }
  async function toggle(t) {
    try { await apiClient.patch(API_ENDPOINTS.LAB.SAMPLE_TYPE(t.id), { is_active: !t.is_active }); refetch(); }
    catch (err) { toastApiError(err, "Could not update it."); }
  }

  return (
    <AppShell>
      <PageShell title="Sample types" description="The kinds of sample your lab collects (blood, urine and so on). Each lab test names the sample it needs.">
        <form onSubmit={add} style={{ display: "flex", gap: 10, marginBottom: 16, maxWidth: 480 }}>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={50} placeholder="e.g. Cerebrospinal fluid" aria-label="New sample type"
            style={{ flex: 1, padding: "9px 11px", border: "1.5px solid var(--color-border-strong, #b8c2bd)", borderRadius: 10, font: "inherit" }} />
          <button type="submit" className="btn-primary" disabled={saving || !name.trim()}>Add</button>
        </form>
        <div className="card" style={{ padding: 0, overflow: "hidden", maxWidth: 640 }}>
          {isLoading ? <div style={{ padding: 30, textAlign: "center", color: "var(--color-text-muted)" }}>Loading…</div> : (
            <table className="data-table">
              <thead><tr><th>Name</th><th>Kind</th><th>Status</th><th /></tr></thead>
              <tbody>
                {pageTypes.map((t) => (
                  <tr key={t.id} style={{ opacity: t.is_active ? 1 : 0.55 }}>
                    <td style={{ fontWeight: 600 }}>{t.name}</td>
                    <td>{t.is_system ? "Usual" : "Added by you"}</td>
                    <td><span className={`badge ${t.is_active ? "badge--success" : "badge--neutral"}`}>{t.is_active ? "Active" : "Off"}</span></td>
                    <td>{!t.is_system && <button className="btn-outline" style={{ fontSize: "var(--font-size-sm)", padding: "4px 12px" }} onClick={() => toggle(t)}>{t.is_active ? "Switch off" : "Switch on"}</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!isLoading && pager}
        </div>
      </PageShell>
    </AppShell>
  );
}
