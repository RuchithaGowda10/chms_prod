/** pages/hospital-admin/BranchesPage.jsx — the hospital's branches as cards: where each is, how to reach it, and its departments. */

import { useState, useEffect, useCallback } from "react";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import { Dialog, Section, Field } from "../../components/common/Dialog";
import apiClient     from "../../services/api.client";
import { useToast }  from "../../hooks/useToast";
import { usePermissions } from "../../hooks/usePermissions";
import API_ENDPOINTS from "../../config/api.config";
import { sanitizeMobileInput, mobileError } from "../../utils/validation";
import { Building2, Layers, MapPin, Pencil, Phone, Plus, Trash2 } from "lucide-react";
import "../../styles/branches.css";

const EMPTY_BRANCH = { name: "", address: "", city: "", state: "", pincode: "", phone: "" };

function BranchDialog({ initial, onSave, onClose, saving }) {
  const [form, setForm] = useState(initial ? { ...EMPTY_BRANCH, ...initial } : EMPTY_BRANCH);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const phoneErr = mobileError(form.phone);
  const formId = "branch-form";

  function submit(e) {
    e.preventDefault();
    if (phoneErr) return;
    onSave(form);
  }

  return (
    <Dialog
      title={initial ? "Edit branch" : "Add a branch"} icon={Building2} size="md" busy={saving} onClose={onClose}
      subtitle={initial ? "Change where this branch is or how to reach it." : "A branch is a place where patients are seen. You can add its departments after."}
      footer={<>
        <button type="button" className="btn-outline ad-btn" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" form={formId} className="btn-primary ad-btn" disabled={saving || !!phoneErr}>{saving ? "Saving…" : initial ? "Save changes" : "Create branch"}</button>
      </>}
    >
      <form id={formId} onSubmit={submit}>
        <Section title="Branch">
          <Field label="Branch name" required wide>{(id) => <input id={id} value={form.name} onChange={set("name")} placeholder="e.g. Main Hospital" required maxLength={150} />}</Field>
        </Section>
        <Section title="Location" hint="Printed on documents such as prescriptions and bills.">
          <Field label="Address" wide>{(id) => <input id={id} value={form.address} onChange={set("address")} placeholder="Street and area" />}</Field>
          <Field label="City">{(id) => <input id={id} value={form.city} onChange={set("city")} placeholder="e.g. Bengaluru" />}</Field>
          <Field label="State">{(id) => <input id={id} value={form.state} onChange={set("state")} placeholder="e.g. Karnataka" />}</Field>
          <Field label="Pincode">{(id) => <input id={id} value={form.pincode} onChange={set("pincode")} placeholder="6 digits" inputMode="numeric" maxLength={6} />}</Field>
          <Field label="Phone" error={phoneErr} hint="10-digit mobile number">{(id) => (
            <input id={id} value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: sanitizeMobileInput(e.target.value) }))} placeholder="98xxxxxxxx" maxLength={10} inputMode="numeric" />
          )}</Field>
        </Section>
      </form>
    </Dialog>
  );
}

function Departments({ branchId, branchName }) {
  const { toastSuccess, toastApiError } = useToast();
  const [depts, setDepts] = useState(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data: res } = await apiClient.get(`${API_ENDPOINTS.ORG.DEPARTMENTS}?branch_id=${branchId}`);
      setDepts(res.data || []);
    } catch { setDepts([]); }
  }, [branchId]);
  useEffect(() => { load(); }, [load]);

  async function add(e) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      await apiClient.post(API_ENDPOINTS.ORG.DEPARTMENTS, { branch: branchId, name: name.trim() });
      toastSuccess(`Department "${name.trim()}" added.`);
      setName(""); setAdding(false); load();
    } catch (err) { toastApiError(err, "Could not add the department."); }
    finally { setSaving(false); }
  }

  const close = () => { if (!saving) { setAdding(false); setName(""); } };
  const taken = depts?.some((d) => d.name.trim().toLowerCase() === name.trim().toLowerCase());

  return (
    <div className="br-depts">
      <div className="br-depts-head">
        <span><Layers size={14} aria-hidden="true" /> Departments{depts ? <b>{depts.length}</b> : null}</span>
        <button type="button" className="br-link" onClick={() => setAdding(true)}><Plus size={13} aria-hidden="true" /> Add department</button>
      </div>
      {depts === null ? <div className="br-muted">Loading…</div> : depts.length === 0
        ? <div className="br-muted">No departments yet. Add one so doctors can be placed in it.</div>
        : <div className="br-tags">{depts.map((d) => <span key={d.department_id} className="br-tag">{d.name}</span>)}</div>}

      {adding && (
        <Dialog
          title="Add a department" icon={Layers} size="sm" busy={saving} onClose={close}
          subtitle={`A department at ${branchName}, such as Cardiology or Pediatrics. Doctors are placed in departments.`}
          footer={<>
            <button type="button" className="btn-outline ad-btn" onClick={close} disabled={saving}>Cancel</button>
            <button type="submit" form={`dept-form-${branchId}`} className="btn-primary ad-btn" disabled={saving || !name.trim() || taken}>{saving ? "Adding…" : "Add department"}</button>
          </>}
        >
          <form id={`dept-form-${branchId}`} onSubmit={add}>
            <Section>
              <Field label="Department name" required wide error={taken ? "This branch already has a department with that name." : ""}
                hint={depts?.length ? `Already here: ${depts.map((d) => d.name).join(", ")}` : undefined}>
                {(id) => <input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cardiology" maxLength={100} required />}
              </Field>
            </Section>
          </form>
        </Dialog>
      )}
    </div>
  );
}

export default function BranchesPage() {
  const { toastSuccess, toastApiError } = useToast();
  const { permissions, atCapacity, refresh: refreshPermissions } = usePermissions();
  const [branches, setBranches] = useState(null);
  const [dialog, setDialog] = useState(null);                 // "create" or the branch being edited
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(null);

  const branchCap = atCapacity("branches");
  const maxBranches = permissions?.max_branches;

  const load = useCallback(async () => {
    try {
      const { data: res } = await apiClient.get(API_ENDPOINTS.ORG.BRANCHES);
      setBranches(res.data || []);
    } catch { setBranches([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function save(form) {
    const editing = dialog && dialog !== "create" ? dialog : null;
    setSaving(true);
    try {
      if (editing) await apiClient.patch(API_ENDPOINTS.ORG.BRANCH(editing.branch_id), form);
      else await apiClient.post(API_ENDPOINTS.ORG.BRANCHES, form);
      toastSuccess(editing ? "Branch updated." : `Branch "${form.name}" created.`);
      setDialog(null); load(); refreshPermissions();
    } catch (err) { toastApiError(err, editing ? "Could not update the branch." : "Could not create the branch."); }
    finally { setSaving(false); }
  }

  async function remove() {
    setSaving(true);
    try {
      await apiClient.delete(API_ENDPOINTS.ORG.BRANCH(removing.branch_id));
      toastSuccess("Branch removed.");
      setRemoving(null); load(); refreshPermissions();
    } catch (err) { toastApiError(err, "Could not remove the branch."); }
    finally { setSaving(false); }
  }

  const used = branches?.length || 0;

  return (
    <AppShell>
      <PageShell
        title="Branches"
        action={<button type="button" className="btn-primary ad-btn" onClick={() => setDialog("create")} disabled={branchCap}
          title={branchCap ? `Branch limit reached (${maxBranches} on your current plan). Upgrade to add more.` : undefined}><Plus size={16} aria-hidden="true" /> Add branch</button>}
      >
        <div className="ad-page">
          <div className="ad-stats">
            <div className="ad-stat">
              <span className="ad-stat-icon"><Building2 size={22} aria-hidden="true" /></span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <b>{used}{maxBranches > 0 ? <span className="br-of"> of {maxBranches}</span> : null}</b>
                <small>{used === 1 ? "branch" : "branches"} in use</small>
                {maxBranches > 0 && <div className={`ad-meter${branchCap ? " ad-meter--full" : ""}`}><span style={{ width: `${Math.min(100, (used / maxBranches) * 100)}%` }} /></div>}
              </div>
            </div>
          </div>

          {branchCap && <div className="ad-notice">You have reached your plan's branch limit ({maxBranches}). Upgrade your plan to add more branches.</div>}

          {branches === null ? (
            <div className="br-muted" style={{ padding: 40, textAlign: "center" }}>Loading…</div>
          ) : branches.length === 0 ? (
            <div className="ad-empty">
              <Building2 size={42} aria-hidden="true" />
              <h3>No branches yet</h3>
              <p>Add your first branch to start setting up departments, rooms and staff.</p>
              <button type="button" className="btn-primary ad-btn" onClick={() => setDialog("create")} disabled={branchCap}><Plus size={16} aria-hidden="true" /> Add the first branch</button>
            </div>
          ) : (
            <div className="ad-card-grid">
              {branches.map((b) => (
                <article key={b.branch_id} className="br-card">
                  <header className="br-card-head">
                    <span className="ad-stat-icon br-icon"><Building2 size={20} aria-hidden="true" /></span>
                    <div className="br-card-title"><h3>{b.name}</h3></div>
                    <div className="br-card-actions">
                      <button type="button" className="br-icon-btn" onClick={() => setDialog(b)} aria-label={`Edit ${b.name}`} title="Edit"><Pencil size={15} aria-hidden="true" /></button>
                      <button type="button" className="br-icon-btn br-icon-btn--danger" onClick={() => setRemoving(b)} aria-label={`Remove ${b.name}`} title="Remove"><Trash2 size={15} aria-hidden="true" /></button>
                    </div>
                  </header>
                  <ul className="br-facts">
                    <li><MapPin size={15} aria-hidden="true" />{[b.address, b.city, b.state, b.pincode].filter(Boolean).join(", ") || <span className="br-muted">No address yet</span>}</li>
                    <li><Phone size={15} aria-hidden="true" />{b.phone || <span className="br-muted">No phone yet</span>}</li>
                  </ul>
                  <Departments branchId={b.branch_id} branchName={b.name} />
                </article>
              ))}
            </div>
          )}

          {dialog && <BranchDialog initial={dialog === "create" ? null : dialog} saving={saving} onSave={save} onClose={() => setDialog(null)} />}
          {removing && (
            <Dialog title="Remove this branch?" icon={Trash2} size="sm" busy={saving} onClose={() => setRemoving(null)}
              subtitle={`"${removing.name}" will stop appearing for booking and staff. Records already made are kept.`}
              footer={<>
                <button type="button" className="btn-outline ad-btn" onClick={() => setRemoving(null)} disabled={saving}>Keep it</button>
                <button type="button" className="ad-btn ad-btn--danger btn-primary" onClick={remove} disabled={saving}>{saving ? "Removing…" : "Remove branch"}</button>
              </>}
            >
              <p className="br-muted" style={{ margin: "0 0 12px" }}>You can add it again later if you need it.</p>
            </Dialog>
          )}
        </div>
      </PageShell>
    </AppShell>
  );
}
