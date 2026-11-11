/** pages/front-desk/PatientsPage.jsx */
import { useState, useEffect, useRef } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import FrontDeskHeader from "../../components/front-desk/FrontDeskHeader";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import DependentBadge from "../../components/common/DependentBadge";
import PaginationControls from "../../components/common/PaginationControls";
import EditPatientModal from "../../components/front-desk/EditPatientModal";
import { useApi }    from "../../hooks/useApi";
import apiClient     from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import { ROUTES }    from "../../config/routes.config";
import { startArrivalFor } from "../../utils/arrival";
import "../../styles/arrival.css";

export default function FrontDeskPatientsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  // Prefilled when arriving from the topbar's global search (AppShell.jsx)
  const [query, setQuery] = useState(location.state?.prefillQuery || "");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const debounceRef = useRef(null);

  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setDebouncedQuery(query.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(debounceRef.current);
  }, [query]);

  const [editing, setEditing] = useState(null);     // the patient being edited
  const { data, isLoading, refetch } = useApi(API_ENDPOINTS.PATIENTS.SEARCH, {
    params: { page, page_size: pageSize, ...(debouncedQuery ? { q: debouncedQuery } : {}) },
  });
  const patients = data?.results || [];
  const [activity, setActivity] = useState({});     // patient_id -> "A" | "NA", after the front desk changes it here
  const statusOf = p => activity[p.patient_id] ?? p.activity_status;
  async function activate(p) {
    try {
      await apiClient.patch(API_ENDPOINTS.PATIENTS.ACTIVITY_STATUS(p.patient_id), { activity_status: "A" });
      setActivity(a => ({ ...a, [p.patient_id]: "A" }));
    } catch { /* the row stays inactive; nothing else to do here */ }
  }
  const pagination = data?.pagination || null;
  const [active, setActive] = useState(0);
  useEffect(() => { setActive(0); }, [debouncedQuery, page, pageSize]);
  const startVisit = (p) => startArrivalFor(p, navigate, ROUTES.FRONT_DESK.ARRIVAL);
  // ↑ ↓ choose a row, Enter starts the visit for it.
  function onSearchKey(e) {
    if (!patients.length) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(patients.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
    else if (e.key === "Enter" && query.trim() === debouncedQuery) { e.preventDefault(); startVisit(patients[Math.min(active, patients.length - 1)]); }
  }

  return (
    <AppShell>
      <PageShell title="">
        <FrontDeskHeader
          title="Patients"
          subtitle="Find a patient, then start a visit, book an appointment or bill. Press ↑ ↓ to choose and Enter to start a visit."
          actions={<button type="button" className="btn-outline" style={{ fontSize: 12.5 }} onClick={() => navigate(ROUTES.FRONT_DESK.REGISTER_PATIENT)}>Register a family member</button>} />
        <div className="card" style={{ padding: 0, overflow: "hidden" }}>
          <div style={{
            display: "flex", alignItems: "center", justifyContent: "space-between",
            padding: "14px 20px", borderBottom: "1px solid var(--color-border)", gap: 12,
          }}>
            <span className="dot-label dot-label--green">
              Patients{pagination ? ` (${pagination.total_count})` : ""}
            </span>
            <input
              className="form-input" style={{ maxWidth: 280 }}
              placeholder="Search name / UHID / mobile…" autoFocus onKeyDown={onSearchKey}
              value={query} onChange={e => setQuery(e.target.value)}
            />
          </div>

          {isLoading ? (
            <div style={{ padding: 40, textAlign: "center", color: "var(--color-text-muted)" }}>Loading…</div>
          ) : patients.length === 0 ? (
            data?.network_match ? (
              <div style={{ padding: 40, textAlign: "center" }}>
                <div style={{ fontSize: 13, color: "var(--color-text-secondary)", marginBottom: 4 }}>
                  Nobody registered here yet for "{debouncedQuery}" — but this person is already on the
                  Atomwalk network:
                </div>
                <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 14 }}>
                  {data.network_match.full_name}
                </div>
                <button
                  className="btn-primary"
                  style={{ fontSize: 12, padding: "8px 18px" }}
                  onClick={() => navigate(ROUTES.FRONT_DESK.REGISTER_PATIENT, { state: { mobile: debouncedQuery } })}
                >
                  Register them at this hospital
                </button>
              </div>
            ) : (
              <div style={{ padding: 48, textAlign: "center", color: "var(--color-text-muted)" }}>
                {debouncedQuery ? `No patients matched "${debouncedQuery}"` : "No patients registered here yet."}
              </div>
            )
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>UHID</th>
                  <th>Mobile</th>
                  <th>Branch</th>
                  <th style={{ width: 260 }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {patients.map((p, i) => (
                  <tr key={p.patient_id} style={i === active ? { background: "var(--color-primary-light)" } : undefined}>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{p.full_name}</span>
                        <DependentBadge patient={p} />
                        {statusOf(p) === "NA" && <span className="badge badge--neutral" title="No visit for a long time">Inactive</span>}
                      </div>
                    </td>
                    <td style={{ fontSize: 12, color: "var(--color-text-muted)" }}>{p.uhid || "—"}</td>
                    <td style={{ fontSize: 12 }}>{p.mobile || (p.is_dependent ? "— (dependent)" : "—")}</td>
                    <td style={{ fontSize: 12 }}>{p.branch_name || "—"}</td>
                    <td>
                      <button className="btn-primary" style={{ fontSize: 11, padding: "4px 10px" }} onClick={() => startVisit(p)}>Start visit</button>
                      <button className="btn-outline" style={{ fontSize: 11, padding: "4px 10px", marginLeft: 6 }}
                        onClick={() => navigate(ROUTES.FRONT_DESK.APPOINTMENTS, { state: { patient: p } })}>
                        Book Appointment
                      </button>
                      <button className="btn-outline" style={{ fontSize: 11, padding: "4px 10px", marginLeft: 6 }}
                        onClick={() => navigate(ROUTES.FRONT_DESK.BILLING, { state: { patient: p } })}>
                        Bill
                      </button>
                      <button className="btn-outline" style={{ fontSize: 11, padding: "4px 10px", marginLeft: 6 }} onClick={() => setEditing(p)}>Edit</button>
                      {statusOf(p) === "NA" && (
                        <button className="btn-primary" style={{ fontSize: 11, padding: "4px 10px", marginLeft: 6 }} onClick={() => activate(p)}>Make active</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <PaginationControls
            pagination={pagination}
            page={page} pageSize={pageSize}
            onPageChange={setPage} onPageSizeChange={setPageSize}
          />
        </div>
        {editing && <EditPatientModal patientId={editing.patient_id} onClose={() => setEditing(null)} onSaved={() => refetch?.()} />}
      </PageShell>
    </AppShell>
  );
}
