/** pages/shared/MyProfilePage.jsx — a staff member's own profile, the same page for every role: who they are at the top, the details their hospital admin entered (read only),
 *  and the few things they fill in themselves. A doctor has two extras: a digital signature for prescriptions, and, when the hospital lets each doctor set their own fee, the fees. */
import { useState, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import { useAuth }   from "../../hooks/useAuth";
import { useToast }  from "../../hooks/useToast";
import apiClient     from "../../services/api.client";
import { orgApi } from "../../api";
import API_ENDPOINTS from "../../config/api.config";
import { ROLES } from "../../constants/roles";
import ProfilePhotoUpload from "../../components/common/ProfilePhotoUpload";
import ChangePasswordCard from "../../components/common/ChangePasswordCard";
import ClinicProfilePanel from "../../components/hospital-admin/ClinicProfilePanel";
import { SelectOrOther } from "../../components/common/SelectOrOther";
import { QUALIFICATIONS_BY_ROLE, SPECIALISATIONS } from "../../components/hospital-admin/staffConfig";
import { formatAgeYM } from "../../utils/age";
import { Award, Building2, KeyRound, Briefcase, CalendarDays, Check, Landmark, Languages, Lock, Mail, Pencil, PenLine, ScrollText, ShieldCheck, Stethoscope, Upload, UserRound, Wallet, X } from "lucide-react";
import "../../styles/admin-ui.css";
import "../../styles/branches.css";
import "../../styles/my-profile.css";

const GENDERS = [["M", "Male"], ["F", "Female"], ["O", "Other"]];
const ROLE_NAMES = { hospital_admin: "Hospital admin", doctor: "Doctor", nurse: "Nurse", front_desk: "Front desk", lab_tech: "Lab technician", lab: "Lab", pharmacy: "Pharmacy" };

/** A signature does not need a big picture: scale it down before it is sent. */
function resizeToDataUrl(file, maxDim = 480, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the file."));
    reader.onload = () => {
      img.onerror = () => reject(new Error("That is not a valid image."));
      img.onload = () => {
        let { width, height } = img;
        if (width > height && width > maxDim) { height = Math.round(height * (maxDim / width)); width = maxDim; }
        else if (height > maxDim) { width = Math.round(width * (maxDim / height)); height = maxDim; }
        const canvas = document.createElement("canvas");
        canvas.width = width; canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/png", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function Detail({ icon: Icon, label, value }) {
  return (
    <div className="mp-detail">
      <span className="mp-detail-icon"><Icon size={16} aria-hidden="true" /></span>
      <div><small>{label}</small>{value ? <b>{value}</b> : <b className="mp-unset">Not set</b>}</div>
    </div>
  );
}

const BASE_TABS = [
  { key: "about",        label: "About you",            icon: UserRound },
  { key: "professional", label: "Professional details", icon: Lock },
  { key: "security",     label: "Password & security",  icon: KeyRound },
];
// A solo practitioner has no admin, so their clinic's own profile sits here too (before the password tab)
const SOLO_TABS = [BASE_TABS[0], BASE_TABS[1], { key: "clinic", label: "Clinic profile", icon: Building2 }, BASE_TABS[2]];

export default function MyProfilePage() {
  const [tabParams, setTabParams] = useSearchParams();
  const { user, refreshUser } = useAuth();
  const { toastSuccess, toastApiError } = useToast();
  const isSolo = user?.role === "all";                       // one login that is the doctor, the front desk and the admin
  const isDoctor = user?.role === ROLES.DOCTOR || isSolo;
  const TABS = isSolo ? SOLO_TABS : BASE_TABS;
  const tab = TABS.some((t) => t.key === tabParams.get("tab")) ? tabParams.get("tab") : "about";
  const [photo, setPhoto] = useState("");
  const [dob, setDob] = useState("");
  const [form, setForm] = useState({ first_name: "", last_name: "", registration_no: "", council_name: "", registration_expiry: "", specialisation: "", qualification: "", experience_years: "", gender: "", bio: "", languages: "", digital_signature: "", consultation_fee: "", followup_fee: "", followup_free_days: "" });
  const [feeEditable, setFeeEditable] = useState(false);          // the hospital lets each doctor set their own fee
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [sigBusy, setSigBusy] = useState(false);
  const [proEditing, setProEditing] = useState(false);            // solo practitioner: editing the professional details
  const [proSaving, setProSaving] = useState(false);
  const snapshotRef = useRef(null);
  const sigRef = useRef(null);

  useEffect(() => {
    if (!user) return;
    Promise.all([
      apiClient.get(isDoctor ? API_ENDPOINTS.ORG.MY_DOCTOR_PROFILE : API_ENDPOINTS.ORG.MY_STAFF_PROFILE),
      apiClient.get(API_ENDPOINTS.ORG.MY_PROFILE),
      isDoctor ? orgApi.getSettings().catch(() => null) : Promise.resolve(null),
    ])
      .then(([profileRes, meRes, settingsRes]) => {
        const d = profileRes.data?.data;
        if (d) {
          setForm((f) => ({ ...f, ...d }));
          if (!(d.bio || d.languages || d.gender || d.digital_signature)) setEditing(true);
        }
        if (meRes.data?.data?.photo) setPhoto(meRes.data.data.photo);
        if (meRes.data?.data?.date_of_birth) setDob(meRes.data.data.date_of_birth);
        if (settingsRes) setFeeEditable(user?.role === "all" || (settingsRes.data?.data ?? settingsRes.data)?.fee_ownership === "doctor");   // a solo practitioner always sets their own
      })
      .catch((err) => toastApiError(err, "Could not load your profile."))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDoctor, user?.user_id]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  function startEditing() { snapshotRef.current = form; setEditing(true); }
  function cancelEditing() { if (snapshotRef.current) setForm(snapshotRef.current); setEditing(false); }

  async function pickSignature(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) { toastApiError({ message: "Please choose an image file." }, "Not an image."); return; }
    setSigBusy(true);
    try {
      setForm((f) => ({ ...f, digital_signature: null }));
      const url = await resizeToDataUrl(file);
      setForm((f) => ({ ...f, digital_signature: url }));
      toastSuccess("Signature ready. Save your profile to keep it.");
    } catch (err) { toastApiError(err, "Could not read that image."); } finally { setSigBusy(false); }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const about = { gender: form.gender, bio: form.bio, languages: form.languages, ...(isSolo && { first_name: form.first_name, last_name: form.last_name }) };
      const payload = isDoctor
        ? {
          ...about,
          // only a signature picked just now is sent; the one already saved is left as it is
          ...(typeof form.digital_signature === "string" && form.digital_signature.startsWith("data:") && { digital_signature: form.digital_signature }),
          ...(feeEditable && form.consultation_fee !== "" && { consultation_fee: form.consultation_fee || null }),
          ...(feeEditable && form.followup_fee !== "" && { followup_fee: form.followup_fee || null }),
          ...(feeEditable && form.followup_free_days !== "" && form.followup_free_days !== null && { followup_free_days: Number(form.followup_free_days) || 0 }),
        }
        : about;
      const [{ data: res }] = await Promise.all([
        apiClient.patch(isDoctor ? API_ENDPOINTS.ORG.MY_DOCTOR_PROFILE : API_ENDPOINTS.ORG.MY_STAFF_PROFILE, payload),
        apiClient.patch(API_ENDPOINTS.ORG.MY_PROFILE, { date_of_birth: dob || null }),
      ]);
      if (res?.data) setForm((f) => ({ ...f, ...res.data }));
      setEditing(false);
      if (isSolo) refreshUser();                                  // the name in the top bar and sidebar
      toastSuccess("Profile updated.");
    } catch (err) { toastApiError(err, "Failed to update profile."); } finally { setSaving(false); }
  }

  async function saveProfessional(e) {
    e.preventDefault();
    setProSaving(true);
    try {
      const { data: res } = await apiClient.patch(API_ENDPOINTS.ORG.MY_DOCTOR_PROFILE, {
        specialisation: form.specialisation || "", qualification: form.qualification || "", registration_no: form.registration_no || "",
        experience_years: form.experience_years === "" || form.experience_years == null ? null : Number(form.experience_years),
      });
      if (res?.data) setForm((f) => ({ ...f, ...res.data }));
      setProEditing(false);
      toastSuccess("Professional details saved.");
    } catch (err) { toastApiError(err, "Could not save your professional details."); } finally { setProSaving(false); }
  }

  const name = user?.full_name || user?.email?.split("@")[0] || "";
  const initials = name.split(" ").map((p) => p.charAt(0)).join("").slice(0, 2).toUpperCase() || "?";
  const hasLicense = form.registration_no || form.council_name;
  const hasBasics = form.qualification || form.experience_years || form.specialisation || hasLicense;
  const age = dob ? formatAgeYM(dob) : "";
  const signature = (
    <div className="mp-sign">
      {form.digital_signature ? <img src={form.digital_signature} alt="Your signature" /> : <span>No signature yet</span>}
    </div>
  );

  if (loading) {
    return <AppShell><PageShell title="My Profile"><div className="br-muted" style={{ padding: 40, textAlign: "center" }}>Loading…</div></PageShell></AppShell>;
  }

  return (
    <AppShell>
      <PageShell title="My Profile">
        <div className="mp-page">
          <section className="mp-hero">
            <ProfilePhotoUpload photo={photo} onUploaded={(p) => { setPhoto(p); refreshUser(); }} initials={initials} />
            <div className="mp-hero-text">
              <h2>{name}</h2>
              <div className="mp-hero-chips">
                {user?.role && <span className="mp-chip mp-chip--green"><ShieldCheck size={13} aria-hidden="true" /> {isSolo ? "Solo practitioner" : (ROLE_NAMES[user.role] || user.role)}</span>}
                {user?.email && <span className="mp-chip"><Mail size={13} aria-hidden="true" /> {user.email}</span>}
              </div>
            </div>
          </section>

          <div className="app-tabs" role="tablist" aria-label="My Profile sections">
            {TABS.map((t) => {
              const Icon = t.icon;
              return (
                <button key={t.key} type="button" role="tab" id={`mp-tab-${t.key}`} className="app-tab" aria-selected={tab === t.key} aria-controls={`mp-panel-${t.key}`}
                  tabIndex={tab === t.key ? 0 : -1} onClick={() => setTabParams({ tab: t.key }, { replace: true })}>
                  <Icon size={15} aria-hidden="true" />{t.label}
                </button>
              );
            })}
          </div>

          <div className="mp-grid" role="tabpanel" id={`mp-panel-${tab}`} aria-labelledby={`mp-tab-${tab}`} style={{ gridTemplateColumns: "minmax(0, 760px)" }}>
            {tab === "professional" && isSolo && (
              <section className="mp-card">
                <header>
                  <span className="mp-card-icon"><Stethoscope size={17} aria-hidden="true" /></span>
                  <div><h3>Professional details</h3><p>Patients see your specialisation and qualification when they book. Prescriptions carry your registration number.</p></div>
                  {!proEditing && <button type="button" className="btn-outline mp-edit" onClick={() => { snapshotRef.current = form; setProEditing(true); }}><Pencil size={14} aria-hidden="true" /> Edit</button>}
                </header>
                {proEditing ? (
                  <form onSubmit={saveProfessional} className="mp-form">
                    <div className="ad-field"><label>Specialisation</label>
                      <SelectOrOther options={SPECIALISATIONS} value={form.specialisation || ""} onChange={(v) => setForm((f) => ({ ...f, specialisation: v }))}
                        placeholder="Select specialisation" otherLabel="Other specialisation…" otherPlaceholder="Type the specialisation" /></div>
                    <div className="ad-field"><label>Qualification</label>
                      <SelectOrOther options={QUALIFICATIONS_BY_ROLE.doctor || []} value={form.qualification || ""} onChange={(v) => setForm((f) => ({ ...f, qualification: v }))}
                        placeholder="Select qualification" otherLabel="Other qualification…" otherPlaceholder="e.g. MBBS, MD (Cardiology)" /></div>
                    <div className="ad-field"><label htmlFor="mp-exp">Experience (years)</label><input id="mp-exp" type="number" min="0" value={form.experience_years ?? ""} onChange={set("experience_years")} placeholder="e.g. 10" /></div>
                    <div className="ad-field"><label htmlFor="mp-reg">MCI / NMC registration number</label><input id="mp-reg" value={form.registration_no || ""} onChange={set("registration_no")} placeholder="e.g. MH-12345" /></div>
                    <div className="mp-actions">
                      <button type="button" className="btn-outline ad-btn" onClick={() => { if (snapshotRef.current) setForm(snapshotRef.current); setProEditing(false); }} disabled={proSaving}><X size={15} aria-hidden="true" /> Cancel</button>
                      <button type="submit" className="btn-primary ad-btn" disabled={proSaving}><Check size={15} aria-hidden="true" /> {proSaving ? "Saving…" : "Save"}</button>
                    </div>
                  </form>
                ) : (
                  <div className="mp-details">
                    <Detail icon={Stethoscope} label="Specialisation" value={form.specialisation} />
                    <Detail icon={Award} label="Qualification" value={form.qualification} />
                    <Detail icon={Briefcase} label="Experience" value={form.experience_years ? `${form.experience_years} years` : ""} />
                    <Detail icon={ScrollText} label="MCI / NMC registration number" value={form.registration_no} />
                  </div>
                )}
              </section>
            )}
            {tab === "clinic" && isSolo && <ClinicProfilePanel />}
            {tab === "professional" && !isSolo && (
              <section className="mp-card">
                <header>
                  <span className="mp-card-icon"><Lock size={17} aria-hidden="true" /></span>
                  <div><h3>Professional details</h3><p>Entered by your hospital admin. Ask them if something needs to change.</p></div>
                </header>
                {!hasBasics && <div className="mp-hint">Your professional details have not been entered yet. Ask your hospital admin to add them under Staff, then Edit.</div>}
                <div className="mp-details">
                  {isDoctor && <Detail icon={Stethoscope} label="Specialisation" value={form.specialisation} />}
                  <Detail icon={Award} label="Qualification" value={form.qualification} />
                  <Detail icon={Briefcase} label="Experience" value={form.experience_years ? `${form.experience_years} years` : ""} />
                  {(isDoctor || hasLicense) && <>
                    <Detail icon={ScrollText} label={isDoctor ? "MCI / NMC registration number" : "Registration or licence number"} value={form.registration_no} />
                    {!isDoctor && <Detail icon={Landmark} label="Issuing council or body" value={form.council_name} />}
                    {!isDoctor && <Detail icon={CalendarDays} label="Registration expiry" value={form.registration_expiry} />}
                  </>}
                  {isDoctor && !feeEditable && <>
                    <Detail icon={Wallet} label="Consultation fee" value={form.consultation_fee ? `₹${form.consultation_fee}` : ""} />
                    <Detail icon={Wallet} label="Follow-up fee" value={form.followup_fee ? `₹${form.followup_fee}` : (form.consultation_fee ? "Same as consultation" : "")} />
                    <Detail icon={CalendarDays} label="Free follow-up" value={Number(form.followup_free_days) ? `${form.followup_free_days} days` : "Never free"} />
                  </>}
                </div>
              </section>
            )}
            {tab === "security" && <ChangePasswordCard flush />}

            {tab === "about" && (
            <section className="mp-card">
              <header>
                <span className="mp-card-icon"><UserRound size={17} aria-hidden="true" /></span>
                <div><h3>About you</h3><p>Shown to patients and colleagues where your profile appears.</p></div>
                {!editing && <button type="button" className="btn-outline mp-edit" onClick={startEditing}><Pencil size={14} aria-hidden="true" /> Edit</button>}
              </header>

              {editing ? (
                <form onSubmit={handleSubmit} className="mp-form">
                  {isSolo && (
                    <div className="mp-fees">
                      <div className="ad-field"><label htmlFor="mp-fn">First name</label><input id="mp-fn" value={form.first_name || ""} onChange={set("first_name")} maxLength={100} required /></div>
                      <div className="ad-field"><label htmlFor="mp-ln">Last name</label><input id="mp-ln" value={form.last_name || ""} onChange={set("last_name")} maxLength={100} /></div>
                    </div>
                  )}
                  <div className="ad-field">
                    <label>Gender</label>
                    <div className="mp-segment" role="radiogroup" aria-label="Gender">
                      {GENDERS.map(([val, label]) => (
                        <button key={val} type="button" role="radio" aria-checked={form.gender === val} onClick={() => setForm((f) => ({ ...f, gender: f.gender === val ? "" : val }))}>{label}</button>
                      ))}
                    </div>
                  </div>
                  <div className="ad-field"><label htmlFor="mp-dob">Date of birth</label><input id="mp-dob" type="date" value={dob} onChange={(e) => setDob(e.target.value)} /></div>
                  <div className="ad-field"><label htmlFor="mp-lang">Languages spoken</label><input id="mp-lang" value={form.languages || ""} onChange={set("languages")} placeholder="English, Hindi, Kannada" /></div>
                  <div className="ad-field"><label htmlFor="mp-bio">Short bio</label><textarea id="mp-bio" value={form.bio || ""} onChange={set("bio")} placeholder="A line or two about you." /></div>

                  {isDoctor && feeEditable && (
                    <div className="mp-fees">
                      <div className="ad-field"><label htmlFor="mp-fee">Consultation fee (₹)</label><input id="mp-fee" type="number" min="0" step="0.01" value={form.consultation_fee ?? ""} onChange={set("consultation_fee")} /></div>
                      <div className="ad-field"><label htmlFor="mp-fee2">Follow-up fee (₹)</label><input id="mp-fee2" type="number" min="0" step="0.01" value={form.followup_fee ?? ""} onChange={set("followup_fee")} placeholder="Same as consultation" /></div>
                      <div className="ad-field"><label htmlFor="mp-free">Free follow-up (days)</label><input id="mp-free" type="number" min="0" step="1" value={form.followup_free_days ?? ""} onChange={set("followup_free_days")} placeholder="0" /><small className="ad-hint">A follow-up within this many days of your last visit with the same patient is free. 0 means never free.</small></div>
                    </div>
                  )}

                  {isDoctor && (
                    <div className="ad-field">
                      <label>Digital signature</label>
                      <div className="mp-sign-row">
                        {signature}
                        <button type="button" className="btn-outline mp-edit" disabled={sigBusy} onClick={() => sigRef.current?.click()}><Upload size={14} aria-hidden="true" /> {sigBusy ? "Reading…" : form.digital_signature ? "Change" : "Upload"}</button>
                        <input ref={sigRef} type="file" accept="image/*" hidden onChange={pickSignature} />
                      </div>
                      <small className="ad-hint">Printed on your prescriptions. Upload it, then save your profile.</small>
                    </div>
                  )}

                  <div className="mp-actions">
                    <button type="button" className="btn-outline ad-btn" onClick={cancelEditing} disabled={saving}><X size={15} aria-hidden="true" /> Cancel</button>
                    <button type="submit" className="btn-primary ad-btn" disabled={saving}><Check size={15} aria-hidden="true" /> {saving ? "Saving…" : "Save profile"}</button>
                  </div>
                </form>
              ) : (
                <div className="mp-details">
                  {isSolo && <Detail icon={UserRound} label="Name" value={`${form.first_name || ""} ${form.last_name || ""}`.trim()} />}
                  <Detail icon={UserRound} label="Gender" value={{ M: "Male", F: "Female", O: "Other" }[form.gender]} />
                  <Detail icon={CalendarDays} label="Date of birth" value={dob ? `${dob}${age ? ` · ${age}` : ""}` : ""} />
                  <Detail icon={Languages} label="Languages spoken" value={form.languages} />
                  {isDoctor && feeEditable && <>
                    <Detail icon={Wallet} label="Consultation fee" value={form.consultation_fee ? `₹${form.consultation_fee}` : ""} />
                    <Detail icon={Wallet} label="Follow-up fee" value={form.followup_fee ? `₹${form.followup_fee}` : (form.consultation_fee ? "Same as consultation" : "")} />
                    <Detail icon={CalendarDays} label="Free follow-up" value={Number(form.followup_free_days) ? `${form.followup_free_days} days` : "Never free"} />
                  </>}
                  <div className="mp-bio"><small>Short bio</small>{form.bio ? <p>{form.bio}</p> : <b className="mp-unset">Not set</b>}</div>
                  {isDoctor && <div className="mp-bio"><small><PenLine size={12} aria-hidden="true" /> Digital signature</small>{signature}</div>}
                </div>
              )}
            </section>
            )}
          </div>
        </div>
      </PageShell>
    </AppShell>
  );
}
