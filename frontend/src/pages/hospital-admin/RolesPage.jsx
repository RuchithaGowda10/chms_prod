/** pages/hospital-admin/RolesPage.jsx — user groups: a role plus the modules it may use. One card per group. */

import { useState, useEffect, useCallback } from "react";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import { Dialog, Section, Field } from "../../components/common/Dialog";
import apiClient      from "../../services/api.client";
import { useToast }   from "../../hooks/useToast";
import { usePermissions } from "../../hooks/usePermissions";
import API_ENDPOINTS  from "../../config/api.config";
import { Lock, Pencil, Plus, ShieldCheck, Trash2, UserCog } from "lucide-react";
import "../../styles/branches.css";
import "../../styles/roles.css";

const ROLE_OPTIONS = [
  { key: "doctor",         label: "Doctor" },
  { key: "nurse",          label: "Nurse" },
  { key: "front_desk",     label: "Front Desk" },
  { key: "hospital_admin", label: "All (single user, every module)" },
];
const roleLabel = (key) => ROLE_OPTIONS.find((o) => o.key === key)?.label || key;
const moduleName = (code) => String(code).replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

function GroupDialog({ initial, permissions, onSave, onClose, saving }) {
  const [name, setName] = useState(initial?.name || "");
  const [role, setRole] = useState(initial?.role || "doctor");
  const [codes, setCodes] = useState(new Set(initial?.permission_codes || []));
  const formId = "group-form";
  const toggle = (code) => setCodes((prev) => { const next = new Set(prev); if (next.has(code)) next.delete(code); else next.add(code); return next; });

  return (
    <Dialog
      title={initial ? `Edit ${initial.name}` : "Add a user group"} icon={UserCog} size="lg" busy={saving} onClose={onClose}
      subtitle="A user group is a role, plus the parts of the system its people may open."
      footer={<>
        <span className="ad-foot-note">{codes.size} of {permissions.length} modules selected</span>
        <button type="button" className="btn-outline ad-btn" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" form={formId} className="btn-primary ad-btn" disabled={saving || !name.trim()}>{saving ? "Saving…" : initial ? "Save changes" : "Create group"}</button>
      </>}
    >
      <form id={formId} onSubmit={(e) => { e.preventDefault(); onSave({ name, role, modules: Array.from(codes) }); }}>
        <Section title="Who">
          <Field label="Group name" required>{(id) => <input id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ward nurses" required maxLength={100} />}</Field>
          <Field label="Role" required hint="What kind of work these people do.">{(id) => (
            <select id={id} value={role} onChange={(e) => setRole(e.target.value)}>{ROLE_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select>
          )}</Field>
        </Section>
        <section className="ad-section">
          <div className="ad-section-head rl-modules-head">
            <div><h3>Modules they can open</h3><p>Leave all unticked to use the usual modules of the role.</p></div>
            <div className="rl-quick">
              <button type="button" className="br-link" onClick={() => setCodes(new Set(permissions.map((p) => p.code)))}>Select all</button>
              <button type="button" className="br-link" onClick={() => setCodes(new Set())}>Clear</button>
            </div>
          </div>
          <div className="rl-modules">
            {permissions.map((p) => (
              <label key={p.code} className="rl-module" data-on={codes.has(p.code) ? "true" : undefined}>
                <input type="checkbox" checked={codes.has(p.code)} onChange={() => toggle(p.code)} />
                <span><b>{moduleName(p.code)}</b>{p.description && <small>{p.description}</small>}</span>
              </label>
            ))}
          </div>
        </section>
      </form>
    </Dialog>
  );
}

export default function RolesPage() {
  const { toastSuccess, toastApiError } = useToast();
  const { permissions: subPermissions } = usePermissions();
  const canCustomRoles = !!subPermissions?.feat_custom_roles;

  const [roles, setRoles] = useState(null);
  const [catalog, setCatalog] = useState([]);
  const [dialog, setDialog] = useState(null);                 // "create" or the group being edited
  const [removing, setRemoving] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [rolesRes, permsRes] = await Promise.all([apiClient.get(API_ENDPOINTS.ORG.ROLES), apiClient.get(API_ENDPOINTS.ORG.PERMISSIONS)]);
      setRoles(rolesRes.data?.data || []);
      setCatalog(permsRes.data?.data || []);
    } catch { setRoles([]); setCatalog([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function save(form) {
    const editing = dialog && dialog !== "create" ? dialog : null;
    setSaving(true);
    try {
      if (editing) await apiClient.patch(API_ENDPOINTS.ORG.ROLE(editing.user_group_id), form);
      else await apiClient.post(API_ENDPOINTS.ORG.ROLES, form);
      toastSuccess(editing ? "User group updated." : `User group "${form.name}" created.`);
      setDialog(null); load();
    } catch (err) { toastApiError(err, editing ? "Could not update the user group." : "Could not create the user group."); }
    finally { setSaving(false); }
  }

  async function remove() {
    setSaving(true);
    try {
      await apiClient.delete(API_ENDPOINTS.ORG.ROLE(removing.user_group_id));
      toastSuccess("User group deleted.");
      setRemoving(null); load();
    } catch (err) { toastApiError(err, "Could not delete the user group."); }
    finally { setSaving(false); }
  }

  return (
    <AppShell>
      <PageShell
        title="User Groups"
        action={<button type="button" className="btn-primary ad-btn" onClick={() => setDialog("create")} disabled={!canCustomRoles}
          title={!canCustomRoles ? "Extra user groups need the enterprise plan." : undefined}><Plus size={16} aria-hidden="true" /> Add user group</button>}
      >
        <div className="ad-page">
          {!canCustomRoles && (
            <div className="ad-notice"><Lock size={16} aria-hidden="true" /> Your plan has one user group for each role. Upgrade to enterprise to add your own.</div>
          )}

          {roles === null ? (
            <div className="br-muted" style={{ padding: 40, textAlign: "center" }}>Loading…</div>
          ) : (
            <div className="ad-card-grid rl-grid">
              {roles.map((g) => (
                <article key={g.user_group_id} className="rl-card">
                  <header className="rl-head">
                    <span className="ad-stat-icon rl-icon"><ShieldCheck size={20} aria-hidden="true" /></span>
                    <div className="rl-title">
                      <h3>{g.name}</h3>
                      <span className="rl-role">{roleLabel(g.role)}{g.is_active ? "" : " · switched off"}</span>
                    </div>
                    <div className="br-card-actions">
                      <button type="button" className="br-icon-btn" onClick={() => setDialog(g)} disabled={!canCustomRoles} aria-label={`Edit ${g.name}`} title={canCustomRoles ? "Edit" : "Needs the enterprise plan"}><Pencil size={15} aria-hidden="true" /></button>
                      <button type="button" className="br-icon-btn br-icon-btn--danger" onClick={() => setRemoving(g)} disabled={!canCustomRoles} aria-label={`Delete ${g.name}`} title={canCustomRoles ? "Delete" : "Needs the enterprise plan"}><Trash2 size={15} aria-hidden="true" /></button>
                    </div>
                  </header>
                  {g.permission_codes.length === 0 ? (
                    <p className="br-muted rl-default">Uses the usual modules of its role.</p>
                  ) : (
                    <div className="br-tags">{g.permission_codes.map((c) => <span key={c} className="br-tag">{moduleName(c)}</span>)}</div>
                  )}
                </article>
              ))}
            </div>
          )}

          {dialog && <GroupDialog initial={dialog === "create" ? null : dialog} permissions={catalog} saving={saving} onSave={save} onClose={() => setDialog(null)} />}
          {removing && (
            <Dialog title="Delete this user group?" icon={Trash2} size="sm" busy={saving} onClose={() => setRemoving(null)}
              subtitle={`"${removing.name}" will be deleted. People in it lose the modules it gave them.`}
              footer={<>
                <button type="button" className="btn-outline ad-btn" onClick={() => setRemoving(null)} disabled={saving}>Keep it</button>
                <button type="button" className="ad-btn ad-btn--danger btn-primary" onClick={remove} disabled={saving}>{saving ? "Deleting…" : "Delete group"}</button>
              </>}
            ><p className="br-muted" style={{ margin: "0 0 12px" }}>This cannot be undone.</p></Dialog>
          )}
        </div>
      </PageShell>
    </AppShell>
  );
}
