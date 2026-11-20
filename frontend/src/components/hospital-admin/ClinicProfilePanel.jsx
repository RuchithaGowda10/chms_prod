/** A solo practitioner's clinic, all in one place: logo, public profile (about, accreditations, map position) and the clinic's address and phone.
 *  A hospital with staff keeps these on Settings and Branches; a solo clinic has nobody else to set them up, so they live under My Profile. */
import { useCallback, useEffect, useState } from "react";
import { Building2, ImageIcon, MapPin, Pencil, Phone } from "lucide-react";
import apiClient from "../../services/api.client";
import { orgApi } from "../../api";
import API_ENDPOINTS from "../../config/api.config";
import { useAuth } from "../../hooks/useAuth";
import { useToast } from "../../hooks/useToast";
import HospitalLogoUpload from "../common/HospitalLogoUpload";
import PublicProfileCard from "./PublicProfileCard";
import BranchDialog from "./BranchDialog";

export default function ClinicProfilePanel() {
  const { user, refreshUser } = useAuth();
  const { toastSuccess, toastApiError } = useToast();
  const [settings, setSettings] = useState(null);
  const [branch, setBranch] = useState(undefined);            // undefined: loading, null: none yet
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => { orgApi.getSettings().then((r) => setSettings(r.data?.data ?? r.data)).catch(() => {}); }, []);
  const loadBranch = useCallback(async () => {
    try { const { data: res } = await apiClient.get(API_ENDPOINTS.ORG.BRANCHES); setBranch((res.data || [])[0] || null); }
    catch { setBranch(null); }
  }, []);
  useEffect(() => { loadBranch(); }, [loadBranch]);

  async function saveBranch(form) {
    setSaving(true);
    try {
      if (branch) await apiClient.patch(API_ENDPOINTS.ORG.BRANCH(branch.branch_id), form);
      else await apiClient.post(API_ENDPOINTS.ORG.BRANCHES, form);
      toastSuccess("Clinic address saved.");
      setEditing(false); loadBranch();
    } catch (err) { toastApiError(err, "Could not save the address."); } finally { setSaving(false); }
  }

  const address = branch ? [branch.address, branch.city, branch.state, branch.pincode].filter(Boolean).join(", ") : "";

  return (
    <>
      <section className="mp-card">
        <header>
          <span className="mp-card-icon"><Building2 size={17} aria-hidden="true" /></span>
          <div><h3>{user?.hospital_name || "Your clinic"}</h3><p>The clinic's name and plan are set by Atomwalk. Everything else about it you can change here.</p></div>
        </header>
      </section>

      <section className="mp-card">
        <header>
          <span className="mp-card-icon"><MapPin size={17} aria-hidden="true" /></span>
          <div><h3>Address and phone</h3><p>Printed on prescriptions and bills.</p></div>
          <button type="button" className="btn-outline mp-edit" onClick={() => setEditing(true)} disabled={branch === undefined}><Pencil size={14} aria-hidden="true" /> {branch ? "Edit" : "Add"}</button>
        </header>
        <div className="mp-details">
          <div className="mp-detail"><span className="mp-detail-icon"><MapPin size={16} aria-hidden="true" /></span><div><small>Address</small>{address ? <b>{address}</b> : <b className="mp-unset">Not set</b>}</div></div>
          <div className="mp-detail"><span className="mp-detail-icon"><Phone size={16} aria-hidden="true" /></span><div><small>Phone</small>{branch?.phone ? <b>{branch.phone}</b> : <b className="mp-unset">Not set</b>}</div></div>
        </div>
      </section>

      {settings && (
        <section className="mp-card">
          <header>
            <span className="mp-card-icon"><ImageIcon size={17} aria-hidden="true" /></span>
            <div><h3>Logo</h3><p>Shown in the sidebar and on the patient portal where people browse and book.</p></div>
          </header>
          <HospitalLogoUpload logo={settings.logo} onUploaded={(logo) => { setSettings((s) => ({ ...s, logo })); refreshUser(); }} />
        </section>
      )}

      {settings && <PublicProfileCard settings={settings} onSaved={(d) => setSettings((x) => ({ ...x, ...d }))} />}

      {editing && <BranchDialog initial={branch} onSave={saveBranch} onClose={() => !saving && setEditing(false)} saving={saving} />}
    </>
  );
}
