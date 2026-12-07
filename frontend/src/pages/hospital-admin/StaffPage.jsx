/** pages/hospital-admin/StaffPage.jsx — the hospital's staff: search, filter by role, and one Edit button per person. Inviting and editing use the same form (StaffDialog). */

import { useState, useEffect, useCallback, useRef } from "react";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import { Dialog } from "../../components/common/Dialog";
import PaginationControls from "../../components/common/PaginationControls";
import StaffDialog from "../../components/hospital-admin/StaffDialog";
import { ROLE_LABELS, roleDisplay } from "../../components/hospital-admin/staffConfig";
import apiClient     from "../../services/api.client";
import { useToast }  from "../../hooks/useToast";
import { useAuth }   from "../../hooks/useAuth";
import { usePermissions } from "../../hooks/usePermissions";
import API_ENDPOINTS from "../../config/api.config";
import { orgApi } from "../../api";
import { KeyRound, MoreVertical, Pencil, Plus, Search, Trash2, UserPlus, Users } from "lucide-react";
import { formatAgeYM } from "../../utils/age";
import "../../styles/branches.css";
import "../../styles/compliance.css";
import "../../styles/staff-page.css";

function RowMenu({ staff, canRemove, onResend, onRemove }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", key); };
  }, [open]);
  if (!staff.is_active) return null;
  return (
    <div className="sp-menu" ref={ref}>
      <button type="button" className="br-icon-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`More actions for ${staff.first_name}`} onClick={() => setOpen((o) => !o)}><MoreVertical size={16} aria-hidden="true" /></button>
      {open && (
        <div className="sp-menu-list" role="menu">
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onResend(staff); }}><KeyRound size={15} aria-hidden="true" /> Reset sign-in password</button>
          {canRemove && <button type="button" role="menuitem" className="sp-danger" onClick={() => { setOpen(false); onRemove(staff); }}><Trash2 size={15} aria-hidden="true" /> Remove from hospital</button>}
        </div>
      )}
    </div>
  );
}

/** Who sets a doctor's consultation fee: the hospital (here, when the doctor is added or edited) or each doctor (from their own profile). Saved the moment it is switched. */
function FeeRuleSwitch() {
  const { toastSuccess, toastApiError } = useToast();
  const [owner, setOwner] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { orgApi.getSettings().then((r) => setOwner((r.data?.data ?? r.data)?.fee_ownership || "doctor")).catch(() => setOwner(null)); }, []);
  if (!owner) return null;
  const hospital = owner === "hospital";
  async function flip() {
    setSaving(true);
    try {
      const r = await orgApi.updateSettings({ fee_ownership: hospital ? "doctor" : "hospital" });
      setOwner((r.data?.data ?? r.data)?.fee_ownership);
      toastSuccess(hospital ? "Each doctor now sets their own fee." : "The hospital now sets doctors' fees.");
    } catch (err) { toastApiError(err, "Could not save the setting."); } finally { setSaving(false); }
  }
  return (
    <section className="sp-rule" aria-label="Who sets doctors' consultation fees">
      <div>
        <b>The hospital sets doctors' consultation fees</b>
        <small>{hospital ? "You enter each doctor's fee when you add or edit them. Doctors can see it but not change it." : "Off: each doctor sets their own fee from their own profile, and you cannot change it here."}</small>
      </div>
      <button type="button" role="switch" aria-checked={hospital} aria-label="The hospital sets doctors' consultation fees" className="sp-toggle" disabled={saving} onClick={flip}><span /></button>
    </section>
  );
}

export default function StaffPage() {
  const { user } = useAuth();
  const { toastSuccess, toastApiError } = useToast();
  const { permissions, atCapacity, refresh: refreshPermissions } = usePermissions();
  const [staff, setStaff] = useState([]);
  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(null);                 // "invite", or the person being edited
  const [removing, setRemoving] = useState(null);
  const [busy, setBusy] = useState(false);
  const [roleFilter, setRoleFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [f, setF] = useState({ branch_id: "", department_id: "", gender: "", signed_in: "", specialisation: "", active: "true" });
  const [departments, setDepartments] = useState([]);
  const setFilter = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value, ...(k === "branch_id" ? { department_id: "" } : {}) }));
  const extraActive = Object.entries(f).some(([k, v]) => v !== "" && !(k === "active" && v === "true"));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [pagination, setPagination] = useState(null);

  const fetchData = useCallback(async (targetPage = 1) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(targetPage), page_size: String(pageSize) });
      if (roleFilter !== "all") params.set("role", roleFilter);
      if (search) params.set("search", search);
      Object.entries(f).forEach(([k, v]) => { if (v !== "") params.set(k, v.trim ? v.trim() : v); });
      const [staffRes, branchRes] = await Promise.all([apiClient.get(`${API_ENDPOINTS.ORG.STAFF}?${params}`), apiClient.get(API_ENDPOINTS.ORG.BRANCHES)]);
      setStaff(staffRes.data?.data?.results || []);
      setPagination(staffRes.data?.data?.pagination || null);
      setBranches(branchRes.data?.data || []);
    } catch { setStaff([]); setPagination(null); } finally { setLoading(false); }
  }, [roleFilter, search, pageSize, f]);

  // back to page 1 when a filter changes (the search waits a moment after typing)
  useEffect(() => {
    const t = setTimeout(() => { setPage(1); fetchData(1); }, 300);
    return () => clearTimeout(t);
  }, [search, roleFilter, pageSize, fetchData]);
  useEffect(() => {
    if (!f.branch_id) { setDepartments([]); return; }
    apiClient.get(`${API_ENDPOINTS.ORG.DEPARTMENTS}?branch_id=${f.branch_id}`).then((r) => setDepartments(r.data?.data || [])).catch(() => setDepartments([]));
  }, [f.branch_id]);
  useEffect(() => { if (page !== 1) fetchData(page); }, [page]);            // eslint-disable-line react-hooks/exhaustive-deps
  const refetch = useCallback(() => fetchData(page), [fetchData, page]);

  async function remove() {
    setBusy(true);
    try {
      await apiClient.delete(API_ENDPOINTS.ORG.STAFF_MEMBER(removing.staff_user_id));
      toastSuccess(`${removing.first_name} was removed.`);
      setRemoving(null); refetch(); refreshPermissions();
    } catch (err) { toastApiError(err, "Could not remove this person."); } finally { setBusy(false); }
  }

  async function resend(s) {
    try {
      const { data: res } = await apiClient.post(`${API_ENDPOINTS.ORG.STAFF_MEMBER(s.staff_user_id)}resend-invite/`);
      const temp = res.data?.temp_password || "";
      navigator.clipboard?.writeText(temp);
      toastSuccess("A new temporary password was made and copied.");
    } catch (err) { toastApiError(err, "Could not make a new password."); }
  }

  // the licence counts every login (the admin included) as one user, whatever the role
  const allCapped = atCapacity("users");
  const meter = (label, used, max, capped) => (max > 0 ? (
    <div className="ad-stat sp-stat">
      <span className="ad-stat-icon"><Users size={20} aria-hidden="true" /></span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <b>{used ?? "—"}<span className="br-of"> of {max}</span></b><small>{label}{capped ? " · limit reached" : ""}</small>
        <div className={`ad-meter${capped ? " ad-meter--full" : ""}`}><span style={{ width: `${Math.min(100, ((used || 0) / max) * 100)}%` }} /></div>
      </div>
    </div>
  ) : null);

  return (
    <AppShell>
      <PageShell
        title="Staff"
        description="Everyone who can sign in at your hospital. Invite new staff and set each person's role and branch."
        action={<button type="button" className="btn-primary ad-btn" onClick={() => setDialog("invite")} disabled={allCapped}
          title={allCapped ? "The hospital's licence has no users left. Ask Atomwalk to raise it." : undefined}><Plus size={16} aria-hidden="true" /> Invite staff</button>}
      >
        <div className="ad-page">
          {permissions?.max_users > 0 && (
            <div className="ad-stats">
              {meter("users (every login, the admin included)", permissions?.usage?.users, permissions?.max_users, allCapped)}
            </div>
          )}

          {/* A solo practitioner is the only doctor and the admin, so "who sets the fee" has no meaning until another doctor joins. */}
          {!(user?.role === "all" && (permissions?.usage?.doctors ?? 0) <= 1) && <FeeRuleSwitch key={dialog ? "open" : "closed"} />}

          <div className="sp-toolbar">
            <label className="sp-search"><Search size={15} aria-hidden="true" /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or mobile" aria-label="Search staff" /></label>
            <div className="sp-chips" role="group" aria-label="Role">
              {[["all", "Everyone"], ...Object.entries(ROLE_LABELS).map(([k, v]) => [k, v.label])].map(([k, label]) => (
                <button key={k} type="button" className="cp-chip" aria-pressed={roleFilter === k} onClick={() => setRoleFilter(k)}>{label}</button>
              ))}
            </div>
          </div>

          <div className="sp-toolbar sp-filters">
            <select aria-label="Branch" value={f.branch_id} onChange={setFilter("branch_id")}>
              <option value="">All branches</option>
              {branches.map((b) => <option key={b.branch_id ?? b.id} value={b.branch_id ?? b.id}>{b.name}</option>)}
            </select>
            {f.branch_id && departments.length > 0 && (
              <select aria-label="Department" value={f.department_id} onChange={setFilter("department_id")}>
                <option value="">All departments</option>
                {departments.map((d) => <option key={d.department_id ?? d.id} value={d.department_id ?? d.id}>{d.name ?? d.department_name}</option>)}
              </select>
            )}
            <select aria-label="Gender" value={f.gender} onChange={setFilter("gender")}>
              <option value="">Any gender</option><option value="F">Female</option><option value="M">Male</option><option value="O">Other</option>
            </select>
            <input aria-label="Specialisation" value={f.specialisation} onChange={setFilter("specialisation")} placeholder="Specialisation" maxLength={60} />
            <select aria-label="Sign-in" value={f.signed_in} onChange={setFilter("signed_in")}>
              <option value="">Signed in or not</option><option value="yes">Has signed in</option><option value="no">Has not signed in yet</option>
            </select>
            <select aria-label="Status" value={f.active} onChange={setFilter("active")}>
              <option value="true">Current staff</option><option value="false">Include removed</option>
            </select>
            {extraActive && <button type="button" className="rp-link" onClick={() => setF({ branch_id: "", department_id: "", gender: "", signed_in: "", specialisation: "", active: "true" })}>Clear filters</button>}
          </div>

          {loading ? (
            <div className="br-muted" style={{ padding: 50, textAlign: "center" }}>Loading…</div>
          ) : staff.length === 0 ? (
            <div className="ad-empty">
              <Users size={42} aria-hidden="true" />
              <h3>{!search && roleFilter === "all" && !extraActive ? "No staff yet" : "No one matches"}</h3>
              <p>{!search && roleFilter === "all" && !extraActive ? "Invite your first staff member to get started." : "Try a different search or filter."}</p>
              {!search && roleFilter === "all" && !extraActive && <button type="button" className="btn-primary ad-btn" onClick={() => setDialog("invite")} disabled={allCapped}><UserPlus size={16} aria-hidden="true" /> Invite the first person</button>}
            </div>
          ) : (
            <section className="sp-list">
              {staff.map((s) => {
                const r = roleDisplay(s);
                const places = Array.isArray(s.branches) && s.branches.length > 1 ? s.branches.map((b) => b.name).join(", ") : s.branch_name;
                return (
                  <article key={s.staff_user_id} className={`sp-row${s.is_active ? "" : " sp-row--off"}`}>
                    <span className="sp-avatar" style={{ background: `${r.color}22`, color: r.color }}>{(s.first_name?.[0] || s.phone?.[0] || "?").toUpperCase()}</span>
                    <div className="sp-main">
                      <div className="sp-name">
                        <b>{s.first_name} {s.last_name}</b>
                        <span className="sp-role" style={{ background: `${r.color}22`, color: r.color }}>{r.label}</span>
                        {s.must_change_password && <span className="sp-flag sp-flag--warn">Has not signed in yet</span>}
                        {!s.is_active && <span className="sp-flag sp-flag--off">Removed</span>}
                      </div>
                      <div className="sp-meta">
                        <span>{s.phone}</span>
                        {places && <span>{places}{s.department_name ? ` · ${s.department_name}` : ""}</span>}
                        {s.employee_id && <span>ID {s.employee_id}</span>}
                        {formatAgeYM(s.date_of_birth) && <span>{formatAgeYM(s.date_of_birth)}</span>}
                      </div>
                    </div>
                    <div className="sp-actions">
                      <button type="button" className="btn-outline sp-edit" onClick={() => setDialog(s)}><Pencil size={14} aria-hidden="true" /> Edit</button>
                      <RowMenu staff={s} canRemove={s.staff_user_id !== user?.user_id} onResend={resend} onRemove={setRemoving} />
                    </div>
                  </article>
                );
              })}
              <PaginationControls pagination={pagination} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
            </section>
          )}

          {dialog && (
            <StaffDialog
              staff={dialog === "invite" ? null : dialog} branches={branches} permissions={permissions} atCapacity={atCapacity}
              onClose={() => setDialog(null)} onDone={() => { refetch(); refreshPermissions(); }}
            />
          )}
          {removing && (
            <Dialog title="Remove this person?" icon={Trash2} size="sm" busy={busy} onClose={() => setRemoving(null)}
              subtitle={`${removing.first_name} ${removing.last_name} will no longer be able to sign in. Their past work stays on record.`}
              footer={<>
                <button type="button" className="btn-outline ad-btn" onClick={() => setRemoving(null)} disabled={busy}>Keep them</button>
                <button type="button" className="btn-primary ad-btn ad-btn--danger" onClick={remove} disabled={busy}>{busy ? "Removing…" : "Remove"}</button>
              </>}
            ><p className="br-muted" style={{ margin: "0 0 12px" }}>You can invite them again later.</p></Dialog>
          )}
        </div>
      </PageShell>
    </AppShell>
  );
}
