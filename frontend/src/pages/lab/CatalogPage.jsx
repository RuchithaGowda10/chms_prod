/** pages/lab/CatalogPage.jsx — the tests the lab offers. A test has no price of its own: the hospital admin sets prices in Billing Setup, and each test points at one of
 *  those services. The lab sets what it is taken from and how long it takes. */
import { useState } from "react";
import { useListPager } from "../../components/common/PaginationControls";
import { Link } from "react-router-dom";
import { Plus } from "lucide-react";
import { AppShell } from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import Modal from "../../components/common/Modal";
import { useApi } from "../../hooks/useApi";
import { useToast } from "../../hooks/useToast";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import ROUTES from "../../config/routes.config";
import { useAuth } from "../../hooks/useAuth";

const field = { width: "100%", boxSizing: "border-box", padding: "9px 11px", border: "1.5px solid var(--color-border-strong, #b8c2bd)", borderRadius: 10, font: "inherit", background: "var(--color-surface, #fff)" };
const lab = { display: "block", fontSize: "var(--font-size-sm)", fontWeight: 600, margin: "12px 0 4px" };

function TestDialog({ test, sampleTypes, onClose, onSaved }) {
  const { toastSuccess, toastApiError } = useToast();
  const { data: services } = useApi(API_ENDPOINTS.LAB.CATALOG_SERVICES, { skip: !!test });
  const [f, setF] = useState({ service: "", sample_type: test?.sample_type || "blood", turnaround_hours: String(test?.turnaround_hours ?? 24), description: test?.description || "" });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => { setF((x) => ({ ...x, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: "" })); };

  async function save(e) {
    e.preventDefault();
    setSaving(true); setErrors({});
    const body = { sample_type: f.sample_type, turnaround_hours: parseInt(f.turnaround_hours, 10) || 24, description: f.description };
    try {
      if (test) await apiClient.patch(API_ENDPOINTS.LAB.CATALOG_ITEM(test.id), body);
      else await apiClient.post(API_ENDPOINTS.LAB.CATALOG, { ...body, service: Number(f.service) });
      toastSuccess(test ? "Test updated." : "Test added.");
      onSaved();
    } catch (err) { if (err?.errors) setErrors(err.errors); toastApiError(err, "Could not save the test."); }
    finally { setSaving(false); }
  }
  const err = (k) => errors[k] && <div style={{ color: "var(--color-danger)", fontSize: "var(--font-size-sm)", marginTop: 3 }}>{Array.isArray(errors[k]) ? errors[k][0] : errors[k]}</div>;

  return (
    <Modal title={test ? `Edit ${test.name}` : "Add a test"} subtitle={test ? `Billed as ${test.name}` : "Pick a service from the price list"} icon={Plus} width={560} onClose={onClose} busy={saving} closeOnBackdrop={false}>
      <form onSubmit={save}>
        {!test && (
          <>
            <label style={{ ...lab, marginTop: 0 }} htmlFor="lt-service">Service (from Billing Setup)</label>
            <select id="lt-service" style={field} value={f.service} onChange={set("service")} required>
              <option value="">Select a service…</option>
              {(services || []).map((s) => <option key={s.id} value={s.id}>{s.name}{s.category ? ` (${s.category})` : ""}: ₹{s.unit_price}</option>)}
            </select>{err("service")}
            {services && services.length === 0 && <div style={{ color: "var(--color-text-muted)", fontSize: "var(--font-size-sm)", marginTop: 6 }}>Every service in the price list is already a lab test. Ask the hospital admin to add the test as a service in Billing Setup first.</div>}
          </>
        )}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div><label style={lab} htmlFor="lt-sample">Taken from</label>
            <select id="lt-sample" style={field} value={f.sample_type} onChange={set("sample_type")}>{sampleTypes.map((s) => <option key={s.id} value={s.value}>{s.name}</option>)}</select>{err("sample_type")}</div>
          <div><label style={lab} htmlFor="lt-hours">Turnaround (hours)</label>
            <input id="lt-hours" style={field} type="number" min="1" value={f.turnaround_hours} onChange={set("turnaround_hours")} />{err("turnaround_hours")}</div>
        </div>
        <label style={lab} htmlFor="lt-notes">Notes (optional)</label>
        <input id="lt-notes" style={field} value={f.description} onChange={set("description")} placeholder="e.g. Fasting for 8 hours" />
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 18 }}>
          <button type="button" className="btn-outline" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving || (!test && !f.service)}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function CatalogPage() {
  const { user } = useAuth();
  const { toastSuccess, toastApiError } = useToast();
  const { data, isLoading, refetch } = useApi(API_ENDPOINTS.LAB.CATALOG, { params: { include_inactive: 1 } });
  const { data: types } = useApi(API_ENDPOINTS.LAB.SAMPLE_TYPES);
  const [dialog, setDialog] = useState(null);       // "new" or the test being edited
  const tests = data || [];
  const [find, setFind] = useState("");
  const shownTests = tests.filter((t) => !find.trim() || `${t.name} ${t.code || ""} ${t.sample_type || ""}`.toLowerCase().includes(find.trim().toLowerCase()));
  const [pageTests, pager] = useListPager(shownTests, 10, "lab tests");

  async function toggle(t) {
    try { await apiClient.patch(API_ENDPOINTS.LAB.CATALOG_ITEM(t.id), { is_active: !t.is_active }); toastSuccess(t.is_active ? "Test switched off." : "Test switched on."); refetch(); }
    catch (e) { toastApiError(e, "Could not update the test."); }
  }
  const isAdmin = user?.role === "hospital_admin" || user?.role === "all";

  return (
    <AppShell>
      <PageShell title="Lab tests" description="The tests your lab runs, with the sample each needs and its normal ranges." action={<button className="btn-primary" onClick={() => setDialog("new")} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><Plus size={15} /> Add a test</button>}>
        <p style={{ margin: "-6px 0 14px", color: "var(--color-text-secondary)", maxWidth: "75ch" }}>
          Prices are set by the hospital admin in {isAdmin ? <Link to={ROUTES.ADMIN.SERVICES}>Prices & services</Link> : "Prices & services"}. Here you choose which of those services are lab tests and say what each is taken from and how long it takes.
        </p>
        {tests.length > 10 && (
          <div style={{ marginBottom: 12, maxWidth: 360 }}>
            <label className="sr-only" htmlFor="find-test">Find a test</label>
            <input id="find-test" type="search" className="form-input" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a test by name, code or sample" />
          </div>
        )}
        <div className="card" style={{ padding: 0, overflow: "hidden" }}>
          {isLoading ? <div style={{ padding: 40, textAlign: "center", color: "var(--color-text-muted)" }}>Loading…</div>
            : tests.length > 0 && shownTests.length === 0 ? <div style={{ padding: 40, textAlign: "center", color: "var(--color-text-muted)" }}>No test matches that. <button className="btn-ghost btn-sm" onClick={() => setFind("")}>Clear</button></div>
            : tests.length === 0 ? <div style={{ padding: 40, textAlign: "center", color: "var(--color-text-muted)" }}>No tests yet. Add the first one.</div> : (
            <table className="data-table">
              <thead><tr><th>Test</th><th>Taken from</th><th>Price</th><th>Turnaround</th><th>Status</th><th style={{ width: 170 }}>Action</th></tr></thead>
              <tbody>
                {pageTests.map((t) => (
                  <tr key={t.id} style={{ opacity: t.is_active ? 1 : 0.55 }}>
                    <td style={{ fontWeight: 600 }}>{t.name}{t.code && <span style={{ color: "var(--color-text-muted)", fontWeight: 400 }}> ({t.code})</span>}{t.description && <div style={{ fontSize: "var(--font-size-xs)", color: "var(--color-text-muted)", fontWeight: 400 }}>{t.description}</div>}</td>
                    <td style={{ textTransform: "capitalize" }}>{t.sample_type}</td>
                    <td>₹{t.price}</td>
                    <td>{t.turnaround_hours}h</td>
                    <td><span className={`badge ${t.is_active ? "badge--success" : "badge--neutral"}`}>{t.is_active ? "Active" : "Off"}</span></td>
                    <td><div style={{ display: "flex", gap: 6 }}>
                      <button className="btn-outline" style={{ fontSize: "var(--font-size-sm)", padding: "4px 12px" }} onClick={() => setDialog(t)}>Edit</button>
                      <button className="btn-outline" style={{ fontSize: "var(--font-size-sm)", padding: "4px 12px" }} onClick={() => toggle(t)}>{t.is_active ? "Switch off" : "Switch on"}</button>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!isLoading && pager}
        </div>
        {dialog && <TestDialog test={dialog === "new" ? null : dialog} sampleTypes={types || []} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); refetch(); }} />}
      </PageShell>
    </AppShell>
  );
}
