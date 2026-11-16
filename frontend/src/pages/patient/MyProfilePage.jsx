/** pages/patient/MyProfilePage.jsx */
import { useState, useEffect, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  ShieldCheck, CalendarPlus, Building2,
  Smartphone, User, Cake, Phone, Lock, HeartPulse, Stethoscope, Droplet, Flag, Briefcase, MapPin,
  Baby, Heart, Users, UserRound,
} from "lucide-react";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import ProfilePhotoUpload from "../../components/common/ProfilePhotoUpload";
import { useToast }  from "../../hooks/useToast";
import { usePatientContext } from "../../context/PatientContext";
import { patientApi, invalidate } from "../../api/patient";
import { useHealthSummary, usePatientProfile } from "../../hooks/usePatientData";
import { useAuth }   from "../../hooks/useAuth";
import apiClient     from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import ROUTES        from "../../config/routes.config";
import { formatAgeYM } from "../../utils/age";
import { labelStyle, inputStyle } from "../../styles/formStyles";
import DeleteAccountCard from "../../components/patient/DeleteAccountCard";
import Modal from "../../components/common/Modal";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import PhotoDialog, { Avatar } from "../../components/patient/PhotoDialog";
import IdentityBlock from "../../components/patient/IdentityBlock";
import PasswordChangeForm from "../../components/patient/PasswordChangeForm";
import RelationshipField from "../../components/patient/RelationshipField";
import DetailFields, { FormSection, IconInput, ChipSelect, DobField, AddressSection, DETAIL_KEYS, EMPTY_DETAILS, detailsOf, isMinor, dobProblem, relationshipProblem, cleanFor } from "../../components/patient/DetailFields";


const FIELD_LABELS = {
  full_name: "Full name", mobile: "Mobile", gender: "Gender", date_of_birth: "Date of birth", blood_group: "Blood group", marital_status: "Marital status",
  nationality: "Nationality", occupation: "Occupation", alternate_mobile: "Alternate mobile", pincode: "Pincode", state: "State", city: "City",
  address_line1: "Address line 1", address_line2: "Address line 2",
};
const RelationProblem = ({ text }) => (text ? <div role="alert" style={{ fontSize: "var(--font-size-sm)", marginTop: 6, fontWeight: 600, color: "var(--color-error)" }}>{text}</div> : null);
const shownValue = (key, v) => (!v ? "—" : key === "gender" ? ({ M: "Male", F: "Female", O: "Other" }[v] || v) : v);
const PROFILE_TABS = [["personal", "Personal Details"], ["emergency", "Emergency Contact"], ["family", "Family Members"], ["providers", "Linked Hospitals"], ["security", "Password & Account"]];
const cardStyle = { padding: 0, marginTop: 16, overflow: "hidden" };

const EMPTY_PW = { current_password: "", new_password: "", confirm_password: "" };
const EMPTY_MEMBER = { full_name: "", date_of_birth: "", gender: "", relationship: "child" };
// A new member also gets an address: the account holder's own ("same") or one typed in ("new").
const ADDRESS_KEYS = ["address_line1", "address_line2", "city", "state", "pincode"];
const NEW_MEMBER = { ...EMPTY_MEMBER, address_line1: "", address_line2: "", city: "", state: "", pincode: "", addressMode: "same" };
const joinAddress = (a) => [a.address_line1, a.address_line2, a.city, a.state, a.pincode].filter(Boolean).join(", ");
const REL_LABELS = { child: "Child", parent: "Parent", spouse: "Spouse", sibling: "Sibling", ward: "Ward", other: "Other" };
const FAMILY_REL_OPTIONS = Object.entries(REL_LABELS).filter(([v]) => v !== "other").map(([value, label]) => ({ value, label }));
const EMERGENCY_REL_OPTIONS = ["Spouse", "Parent", "Child", "Sibling", "Friend"].map(v => ({ value: v, label: v }));
const REL_ICONS  = { child: Baby, parent: User, spouse: Heart, sibling: Users, ward: UserRound, other: User };

// Plain, light section header — small text label + thin bottom border.
function SectionHeader({ title, action }) {
  return (
    <div style={{
      padding: "14px 20px",
      display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10,
      borderBottom: "1px solid var(--color-border)",
    }}>
      <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: "var(--font-size-md)", color: "var(--color-text)" }}>
        {title}
      </div>
      {action}
    </div>
  );
}

// Field row with a colored icon chip — replaces bare label/value stacks so
function InfoField({ icon: Icon, chip = "green", label, value, empty = "Not set" }) {
  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
      <div className={`icon-chip icon-chip--${chip}`} style={{ width: 30, height: 30, flexShrink: 0 }}>
        <Icon size={14} />
      </div>
      <div style={{ minWidth: 0 }}>
        <div className="stat-label">{label}</div>
        <div style={{ fontSize: "var(--font-size-md)", fontWeight: 600, marginTop: 2, color: value ? "var(--color-text)" : "var(--color-text-muted)" }}>
          {value || empty}
        </div>
      </div>
    </div>
  );
}

// Compact stat tile for the Health Summary strip.
function StatTile({ icon: Icon, chip, label, value, sub, valueColor }) {
  return (
    <div style={{
      display: "flex", alignItems: "flex-start", gap: 10, padding: "12px 14px", borderRadius: 12,
      background: "var(--color-surface-secondary, #f6f4ee)", flex: 1, minWidth: 150,
    }}>
      <div className={`icon-chip icon-chip--${chip}`} style={{ width: 32, height: 32, flexShrink: 0 }}>
        <Icon size={15} />
      </div>
      <div style={{ minWidth: 0 }}>
        <div className="stat-label">{label}</div>
        <div style={{ fontSize: "var(--font-size-lg)", fontWeight: 700, marginTop: 2, color: valueColor || "var(--color-text)", lineHeight: 1.3 }}>
          {value}
        </div>
        {sub && <div style={{ fontSize: "var(--font-size-xs)", color: "var(--color-text-muted)", marginTop: 1 }}>{sub}</div>}
      </div>
    </div>
  );
}

export default function MyProfilePage() {
  const { toastSuccess, toastApiError } = useToast();
  const { refreshUser } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = PROFILE_TABS.some(([id]) => id === searchParams.get("tab")) ? searchParams.get("tab") : "personal";
  const setTab = (id) => setSearchParams(id === "personal" ? {} : { tab: id }, { replace: true });
  const { selectPatient, familyMembers, isLoadingFamily, refreshFamily } = usePatientContext();

  const [profile, setProfile] = useState(null);
  const [form, setForm] = useState({ full_name: "", mobile: "", gender: "", date_of_birth: "", ...EMPTY_DETAILS });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmChanges, setConfirmChanges] = useState(null);     // props of the "Are you sure?" dialog shown before saving or removing
  const askConfirm = (props, run) => setConfirmChanges({ ...props, onConfirm: () => { setConfirmChanges(null); run(); } });
  const memberSnapshotRef = useRef(null);
  const ownDob = profile?.date_of_birth || form.date_of_birth;
  const memberRelProblem = (f) => {
    const was = memberSnapshotRef.current || {};
    return f.relationship === was.relationship && f.date_of_birth === was.date_of_birth ? "" : relationshipProblem(f.relationship, f.date_of_birth, ownDob);
  };      // to check a relationship against the account holder's age
  const [photoFor, setPhotoFor] = useState(null);                 // the family member whose photo dialog is open
  const snapshotRef = useRef(null);

  const [pw, setPw] = useState(EMPTY_PW);
  const [pwSaving, setPwSaving] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);

  // Changing the mobile number requires OTP re-verification, sent to the
  const [mobileOtp, setMobileOtp] = useState({ awaitingCode: false, code: "", actionToken: "", sending: false });

  const [familyOpen, setFamilyOpen] = useState(false);
  const [memberForm, setMemberForm] = useState(NEW_MEMBER);
  const [memberSaving, setMemberSaving] = useState(false);
  // Editing an existing family member reuses the same field shape as adding
  const [editingMemberAwpid, setEditingMemberAwpid] = useState(null);
  const [editMemberForm, setEditMemberForm] = useState({ ...EMPTY_MEMBER, ...EMPTY_DETAILS });
  const [memberEditSaving, setMemberEditSaving] = useState(false);
  const [memberDeletingAwpid, setMemberDeletingAwpid] = useState(null);

  const [emergency, setEmergency] = useState({ emergency_contact_name: "", emergency_contact_phone: "", emergency_contact_relation: "" });
  const [emergencyEditing, setEmergencyEditing] = useState(false);
  const [emergencySaving, setEmergencySaving] = useState(false);
  const emergencySnapshotRef = useRef(null);

  // Shared, cached reads: the same profile / health summary / family list other pages use (no extra requests).
  const { data: health } = useHealthSummary();           // null while loading
  const loadFamily = () => refreshFamily();
  const family = isLoadingFamily && !familyMembers.length ? null : familyMembers; // null = loading

  const { data: profileData, error: profileError } = usePatientProfile();
  const seededRef = useRef(false);
  useEffect(() => {
    if (!profileData || seededRef.current) return;
    seededRef.current = true;          // seed the forms once; later refetches must not overwrite edits in progress
    const d = profileData;
    setProfile(d);
    setForm({
      full_name: d.full_name || "",
      mobile: d.mobile || "",
      gender: d.gender || "",
      date_of_birth: d.date_of_birth || "",
      ...Object.fromEntries(DETAIL_KEYS.map(k => [k, d[k] || ""])),
    });
    setEmergency({
      emergency_contact_name:     d.emergency_contact_name || "",
      emergency_contact_phone:    d.emergency_contact_phone || "",
      emergency_contact_relation: d.emergency_contact_relation || "",
    });
    setLoading(false);
  }, [profileData]);
  useEffect(() => {
    if (!profileError) return;
    toastApiError(profileError, "Could not load your profile.");
    setLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileError]);

  // What is sent for a new member: their details and an address (ours, or the one typed in).
  function newMemberPayload() {
    const address = memberForm.addressMode === "same" ? Object.fromEntries(ADDRESS_KEYS.map(k => [k, form[k] || ""])) : Object.fromEntries(ADDRESS_KEYS.map(k => [k, memberForm[k] || ""]));
    const { addressMode, ...person } = memberForm;                // eslint-disable-line no-unused-vars
    return { ...person, ...address };
  }

  async function handleAddMember(e) {
    e.preventDefault();
    if (!memberForm.full_name.trim() || !memberForm.date_of_birth) {
      toastApiError({ message: "Name and date of birth are required." }, "Name and date of birth are required.");
      return;
    }
    const problem = dobProblem(memberForm.date_of_birth) || relationshipProblem(memberForm.relationship, memberForm.date_of_birth, ownDob);
    if (problem) { toastApiError({ message: problem }, problem); return; }
    const rel = FAMILY_REL_OPTIONS.find(o => o.value === memberForm.relationship)?.label || memberForm.relationship;
    askConfirm({ title: "Add this family member?", subtitle: "They will be linked to your account.", confirmLabel: "Yes, add them", cancelLabel: "Keep editing",
      rows: [
        { label: "Full name", to: memberForm.full_name.trim() },
        { label: "Date of birth", to: memberForm.date_of_birth },
        { label: "Gender", to: shownValue("gender", memberForm.gender) },
        { label: "Relationship", to: rel || "—" },
        { label: "Address", to: joinAddress(newMemberPayload()) || "—" },
      ] }, saveNewMember);
  }

  async function saveNewMember() {
    setMemberSaving(true);
    try {
      const { data: res } = await patientApi.createFamilyMember(newMemberPayload());
      toastSuccess(res?.message || "Family member added.");
      setMemberForm(NEW_MEMBER);
      setFamilyOpen(false);
      loadFamily();
    } catch (err) {
      toastApiError(err, "Failed to add family member.");
    } finally {
      setMemberSaving(false);
    }
  }

  function startEditMember(m) {
    setEditingMemberAwpid(m.awpid);
    memberSnapshotRef.current = m;
    setEditMemberForm({
      full_name: m.full_name || "",
      date_of_birth: m.date_of_birth || "",
      gender: m.gender || "",
      relationship: m.relationship || "other",
      ...detailsOf(m),
    });
    setFamilyOpen(false);
  }

  function cancelEditMember() {
    setEditingMemberAwpid(null);
    setEditMemberForm({ ...EMPTY_MEMBER, ...EMPTY_DETAILS });
  }

  async function handleUpdateMember(e) {
    e.preventDefault();
    if (!editMemberForm.full_name.trim() || !editMemberForm.date_of_birth) {
      toastApiError({ message: "Name and date of birth are required." }, "Name and date of birth are required.");
      return;
    }
    const problem = dobProblem(editMemberForm.date_of_birth) || memberRelProblem(editMemberForm);
    if (problem) { toastApiError({ message: problem }, problem); return; }
    const cleaned = cleanFor(editMemberForm);
    const before = detailsOf(memberSnapshotRef.current);
    const was = { ...memberSnapshotRef.current, ...before };
    const labels = { full_name: "Full name", date_of_birth: "Date of birth", gender: "Gender", relationship: "Relationship", ...FIELD_LABELS };
    const keys = ["full_name", "date_of_birth", "gender", "relationship", ...DETAIL_KEYS];
    const changes = keys.filter(k => (cleaned[k] || "") !== (was[k] || ""));
    if (!changes.length) { cancelEditMember(); return; }
    askConfirm({ title: "Save these changes?", subtitle: "Hospitals will see the updated details on their record.",
      rows: changes.map(k => ({ label: labels[k], from: shownValue(k, was[k]), to: shownValue(k, cleaned[k]) })) }, saveMember);
  }

  async function saveMember() {
    setMemberEditSaving(true);
    try {
      await patientApi.updateFamilyMember(editingMemberAwpid, cleanFor(editMemberForm));
      toastSuccess("Family member updated.");
      cancelEditMember();
      loadFamily();
    } catch (err) {
      toastApiError(err, "Failed to update family member.");
    } finally {
      setMemberEditSaving(false);
    }
  }

  function handleRemoveMember(m) {
    askConfirm({ title: `Remove ${m.full_name}?`, danger: true, confirmLabel: "Yes, remove", cancelLabel: "Keep",
      message: "Their past appointments and records stay intact. You just won’t be able to book for them from this list unless you add them again." },
      () => removeMember(m));
  }

  async function removeMember(m) {
    setMemberDeletingAwpid(m.awpid);
    try {
      await patientApi.deleteFamilyMember(m.awpid);
      toastSuccess("Family member removed.");
      loadFamily();
    } catch (err) {
      toastApiError(err, "Failed to remove family member.");
    } finally {
      setMemberDeletingAwpid(null);
    }
  }

  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));

  function startEditing() {
    snapshotRef.current = form;
    setEditing(true);
  }
  function cancelEditing() {
    if (snapshotRef.current) setForm(snapshotRef.current);
    setEditing(false);
    setMobileOtp({ awaitingCode: false, code: "", actionToken: "", sending: false });
  }

  const mobileChanged = profile && form.mobile && form.mobile !== profile.mobile;

  async function requestMobileChangeCode() {
    setMobileOtp(m => ({ ...m, sending: true }));
    try {
      const { data } = await apiClient.post(API_ENDPOINTS.PORTAL.MOBILE_CHANGE_REQUEST_OTP);
      setMobileOtp(m => ({ ...m, awaitingCode: true, sending: false }));
      toastSuccess(data.message || `Verification code sent to your email on file.`);
    } catch (err) {
      setMobileOtp(m => ({ ...m, sending: false }));
      toastApiError(err, "Couldn't send a verification code.");
    }
  }

  async function verifyMobileChangeCode() {
    setMobileOtp(m => ({ ...m, sending: true }));
    try {
      const { data } = await apiClient.post(API_ENDPOINTS.AUTH.OTP_VERIFY, {
        purpose: "contact_change_patient", identifier: (profile.email || "").toLowerCase(), code: mobileOtp.code,
      });
      setMobileOtp(m => ({ ...m, actionToken: data.data.action_token, sending: false }));
      toastSuccess("Mobile number verified — click Save Changes to finish.");
    } catch (err) {
      setMobileOtp(m => ({ ...m, sending: false }));
      toastApiError(err, "That code didn't work.");
    }
  }

  // Pressing Enter or Save does not save straight away: it shows what is about to change and asks first.
  function handleSubmit(e) {
    e.preventDefault();
    if (mobileChanged && !mobileOtp.actionToken) { saveProfile(); return; }      // this step only asks for the verification code
    const dobError = dobProblem(form.date_of_birth);
    if (dobError) { toastApiError({ message: dobError }, dobError); return; }
    const cleaned = cleanFor(form);
    const before = snapshotRef.current || {};
    const changes = Object.keys(FIELD_LABELS).filter(k => (cleaned[k] || "") !== (before[k] || ""));
    if (!changes.length) { setEditing(false); return; }                           // nothing changed, nothing to confirm
    askConfirm({ title: "Save these changes?", subtitle: "Hospitals you visit will see the updated details on your record.",
      rows: changes.map(k => ({ label: FIELD_LABELS[k], from: shownValue(k, before[k]), to: shownValue(k, cleaned[k]) })) }, saveProfile);
  }

  async function saveProfile() {
    // A real mobile-number change needs a verified action_token before the
    if (mobileChanged && !mobileOtp.actionToken) {
      if (!mobileOtp.awaitingCode) await requestMobileChangeCode();
      return;
    }

    setSaving(true);
    try {
      const body = mobileChanged ? { ...cleanFor(form), action_token: mobileOtp.actionToken } : cleanFor(form);
      const { data: res } = await patientApi.updateProfile(body);
      if (res?.data) {
        setProfile(p => ({ ...p, ...res.data }));
        setForm(f => ({ ...f, ...res.data }));
      }
      setEditing(false);
      setMobileOtp({ awaitingCode: false, code: "", actionToken: "", sending: false });
      toastSuccess("Profile updated.");
    } catch (err) {
      // The token can go stale (expired / wrong number) between verify and
      if (mobileChanged) setMobileOtp({ awaitingCode: false, code: "", actionToken: "", sending: false });
      toastApiError(err, "Failed to update profile.");
    } finally {
      setSaving(false);
    }
  }

  function startEmergencyEditing() {
    emergencySnapshotRef.current = emergency;
    setEmergencyEditing(true);
  }
  function cancelEmergencyEditing() {
    if (emergencySnapshotRef.current) setEmergency(emergencySnapshotRef.current);
    setEmergencyEditing(false);
  }
  function handleEmergencySubmit(e) {
    e.preventDefault();
    const before = emergencySnapshotRef.current || {};
    const labels = { emergency_contact_name: "Name", emergency_contact_relation: "Relationship", emergency_contact_phone: "Phone" };
    const changes = Object.keys(labels).filter(k => (emergency[k] || "") !== (before[k] || ""));
    if (!changes.length) { setEmergencyEditing(false); return; }
    askConfirm({ title: "Save this emergency contact?", subtitle: "Hospital staff will see it during any visit, at any hospital.",
      rows: changes.map(k => ({ label: labels[k], from: before[k] || "—", to: emergency[k] || "—" })) }, saveEmergency);
  }

  async function saveEmergency() {
    setEmergencySaving(true);
    try {
      const { data: res } = await patientApi.updateProfile(emergency);
      if (res?.data) {
        setProfile(p => ({ ...p, ...res.data }));
        setEmergency(f => ({ ...f, ...res.data }));
      }
      setEmergencyEditing(false);
      toastSuccess("Emergency contact updated.");
    } catch (err) {
      toastApiError(err, "Failed to update emergency contact.");
    } finally {
      setEmergencySaving(false);
    }
  }

  async function handlePasswordSubmit(e) {
    e.preventDefault();
    if (!pw.new_password || pw.new_password !== pw.confirm_password) {
      toastApiError({ message: "New password and confirmation don't match." }, "Passwords don't match.");
      return;
    }
    setPwSaving(true);
    try {
      await apiClient.post(API_ENDPOINTS.PORTAL.CHANGE_PASSWORD, {
        current_password: pw.current_password,
        new_password: pw.new_password,
      });
      toastSuccess("Password changed.");
      setPw(EMPTY_PW);
      setPwOpen(false);
    } catch (err) {
      toastApiError(err, "Failed to change password.");
    } finally {
      setPwSaving(false);
    }
  }

  const name = profile?.full_name || "";
  const initials = name.split(" ").map(p => p.charAt(0)).join("").slice(0, 2).toUpperCase() || "?";

  // Focus styling for edit mode inputs
  const editInputStyle = {
    ...inputStyle,
    borderLeft: "3px solid var(--color-primary)",
  };

  if (loading) {
    return (
      <AppShell>
        <PageShell title="My Profile">
          <div style={{ padding: 40, textAlign: "center", color: "var(--color-text-muted)" }}>Loading…</div>
        </PageShell>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <PageShell title="My Profile">
        <style>{`
          .profile-edit-input:focus {
            border-color: var(--color-primary) !important;
            border-left-width: 3px !important;
            box-shadow: 0 0 0 3px var(--color-primary-light);
            outline: none;
          }
        `}</style>

        {/* Hero header — dark gradient with avatar in gold ring */}
        <div className="hero-card" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 18 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
            {/* Gold ring lives on the avatar circle itself (not a wrapper around */}
            <ProfilePhotoUpload
              photo={profile?.photo} initials={initials} size={62} variant="dark" showControls={false}
              avatarBorderColor="color-mix(in srgb, var(--color-accent) 70%, transparent)"
              endpoint={API_ENDPOINTS.PORTAL.PROFILE}
              onUploaded={(newPhoto) => { setProfile(p => ({ ...p, photo: newPhoto })); refreshUser(); }}
            />
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <div style={{ fontFamily: "var(--font-display)", fontSize: "var(--font-size-xl)", fontWeight: 600, color: "#fff" }}>{name || "—"}</div>
                <span style={{
                  display: "inline-flex", alignItems: "center", gap: 4, fontSize: "var(--font-size-xs)", fontWeight: 700,
                  padding: "3px 10px", borderRadius: 20, background: "rgba(126, 224, 168, 0.16)", color: "#7EE0A8",
                  border: "1px solid rgba(126, 224, 168, 0.35)",
                }}>
                  <ShieldCheck size={12} /> Verified Patient
                </span>
              </div>
              <div className="stat-label" style={{ color: "var(--color-hero-muted)", marginTop: 5, letterSpacing: "0.08em" }}>
                {profile?.awpid}
              </div>
              {profile?.email && (
                <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-hero-muted)", marginTop: 2 }}>
                  {profile.email}
                </div>
              )}
            </div>
          </div>
          <button
            className="btn-gold" style={{ display: "flex", alignItems: "center", gap: 6, padding: "10px 20px", whiteSpace: "nowrap" }}
            onClick={() => navigate(ROUTES.PATIENT.HOSPITALS)}
          >
            <CalendarPlus size={15} /> Book Appointment
          </button>
        </div>

        {/* Section tabs: one section at a time instead of one long page */}
        <nav role="tablist" aria-label="Profile sections" style={{ display: "flex", gap: 4, overflowX: "auto", borderBottom: "1px solid var(--color-border)", marginTop: 16 }}>
          {PROFILE_TABS.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} style={{
              padding: "10px 16px", fontSize: "var(--font-size-base)", whiteSpace: "nowrap", background: "none", border: "none", cursor: "pointer",
              fontWeight: tab === id ? 600 : 500, color: tab === id ? "var(--color-primary-text, var(--color-primary))" : "var(--color-text-muted)",
              borderBottom: "2px solid " + (tab === id ? "var(--color-primary)" : "transparent"), marginBottom: -1,
            }}>{label}</button>
          ))}
        </nav>

        {tab === "personal" && (<>
        {/* Personal details — editable basics + read-only identity keys in one place */}
        <div className="card" style={{ ...cardStyle, marginTop: 16 }}>
          <SectionHeader
            title="Personal Details"
            action={!editing && (
              <button type="button" className="btn-outline" style={{ fontSize: "var(--font-size-xs)", padding: "4px 12px" }} onClick={startEditing}>
                Edit
              </button>
            )}
          />
          <div style={{ padding: "16px 20px" }}>
            <IdentityBlock awpid={profile?.awpid} email={profile?.email}
              photo={profile?.photo} initials={initials} photoEndpoint={API_ENDPOINTS.PORTAL.PROFILE}
              onPhotoChanged={(newPhoto) => { setProfile(p => ({ ...p, photo: newPhoto })); refreshUser(); }}
              onEmailChanged={(email) => setProfile(p => ({ ...p, email }))} />
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                <InfoField icon={Smartphone} chip="green" label="Mobile" value={form.mobile} />
                <InfoField icon={User} chip="green" label="Gender" value={{ M: "Male", F: "Female", O: "Other" }[form.gender]} />
                <InfoField
                  icon={Cake} chip="green" label="Date of Birth"
                  value={form.date_of_birth ? `${form.date_of_birth}${formatAgeYM(form.date_of_birth) ? ` · ${formatAgeYM(form.date_of_birth)}` : ""}` : ""}
                />
                <InfoField icon={Droplet} chip="rose" label="Blood Group" value={form.blood_group} />
                <InfoField icon={Heart} chip="green" label="Marital Status" value={form.marital_status} />
                <InfoField icon={Flag} chip="blue" label="Nationality" value={form.nationality} />
                <InfoField icon={Briefcase} chip="gold" label="Occupation" value={form.occupation} />
                <InfoField icon={Phone} chip="blue" label="Alternate Mobile" value={form.alternate_mobile} />
                <InfoField icon={MapPin} chip="green" label="Address" value={[form.address_line1, form.address_line2, form.city, form.state, form.pincode].filter(Boolean).join(", ")} />
              </div>

          </div>
        </div>

        {editing && (
          <Modal title="Edit personal details" subtitle="What you save here is what hospitals see on your record." icon={User} width={900} busy={saving} closeOnBackdrop={false} onClose={cancelEditing}>
            <IdentityBlock editing awpid={profile?.awpid} email={profile?.email}
              photo={profile?.photo} initials={initials} photoEndpoint={API_ENDPOINTS.PORTAL.PROFILE}
              onPhotoChanged={(newPhoto) => { setProfile(p => ({ ...p, photo: newPhoto })); refreshUser(); }}
              onEmailChanged={(email) => setProfile(p => ({ ...p, email }))} />
            <form onSubmit={handleSubmit}>
                <FormSection icon={User} title="Basic information" cols={240}>
                  <IconInput icon={User} label="Full name" value={form.full_name} onChange={set("full_name")} required />
                  <IconInput icon={Smartphone} label="Mobile" inputMode="numeric" value={form.mobile} onChange={set("mobile")} placeholder="9876543210" />
                  <ChipSelect label="Gender" span={false} value={form.gender} onChange={v => setForm(f => ({ ...f, gender: v }))}
                    options={[{ value: "F", label: "Female" }, { value: "M", label: "Male" }, { value: "O", label: "Other" }]} />
                  <DobField icon={Cake} value={form.date_of_birth} onChange={set("date_of_birth")} />
                </FormSection>
                <DetailFields form={form} setForm={setForm} minor={isMinor(form.date_of_birth)} />
                {mobileChanged && !mobileOtp.actionToken && mobileOtp.awaitingCode && (
                  <div style={{
                    marginTop: 14, padding: 14, borderRadius: 10, maxWidth: 360,
                    background: "var(--color-accent-light)", border: "1px solid var(--color-border)",
                  }}>
                    <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text)", marginBottom: 8 }}>
                      Enter the code we sent to your email on file to confirm the change.
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <input
                        style={{ ...inputStyle, flex: 1, letterSpacing: "0.2em", textAlign: "center" }}
                        value={mobileOtp.code}
                        onChange={e => setMobileOtp(m => ({ ...m, code: e.target.value.replace(/\D/g, "").slice(0, 6) }))}
                        inputMode="numeric" maxLength={6} placeholder="••••••"
                      />
                      <button type="button" className="btn-primary" disabled={mobileOtp.sending || mobileOtp.code.length < 6}
                        onClick={verifyMobileChangeCode} style={{ padding: "0 16px", fontSize: "var(--font-size-base)", fontWeight: 700 }}>
                        {mobileOtp.sending ? "Verifying…" : "Verify"}
                      </button>
                    </div>
                  </div>
                )}
                {mobileChanged && mobileOtp.actionToken && (
                  <div style={{ marginTop: 14, fontSize: "var(--font-size-sm)", color: "var(--color-success, #2e7d32)", maxWidth: 360 }}>
                    Mobile number verified — click Save Profile to finish.
                  </div>
                )}
                <div style={{ display: "flex", gap: 10, marginTop: 8, padding: "14px 0 0", borderTop: "1px solid var(--color-border-strong, #A3B8AE)", justifyContent: "flex-end", position: "sticky", bottom: -20, background: "var(--color-surface)" }}>
                  <button type="button" className="btn-outline" style={{ padding: "10px 24px" }} onClick={cancelEditing} disabled={saving}>
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary" disabled={saving || mobileOtp.sending} style={{ padding: "10px 28px", fontSize: "var(--font-size-base)", fontWeight: 700 }}>
                    {saving ? "Saving…"
                      : mobileChanged && !mobileOtp.actionToken
                        ? (mobileOtp.awaitingCode ? "Enter code above, then Save" : "Send code to verify new number")
                        : "Save Profile"}
                  </button>
                </div>
              </form>
          </Modal>
        )}
        </>)}
        {tab === "emergency" && (<>
        {/* Emergency contact */}
        <div className="card" style={cardStyle}>
          <SectionHeader
            title="Emergency Contact"
            action={!emergencyEditing && (
              <button type="button" className="btn-outline" style={{ fontSize: "var(--font-size-xs)", padding: "4px 12px", whiteSpace: "nowrap" }}
                onClick={startEmergencyEditing}>
                {emergency.emergency_contact_name ? "Edit" : "+ Add"}
              </button>
            )}
          />
          <div style={{ padding: "14px 20px" }}>
            <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)", marginBottom: 12 }}>
              Who hospital staff should reach if you can't be — shown to staff during any visit, at any hospital.
            </div>

            {emergency.emergency_contact_name ? (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
                <StatTile icon={HeartPulse} chip="rose" label="Contact" value={emergency.emergency_contact_name} />
                <StatTile icon={Stethoscope} chip="green" label="Relationship" value={emergency.emergency_contact_relation || "—"} />
                <StatTile icon={Phone} chip="blue" label="Phone" value={emergency.emergency_contact_phone || "—"} />
              </div>
            ) : (
              <div style={{
                fontSize: "var(--font-size-base)", color: "var(--color-warning)", background: "var(--color-warning-light)",
                padding: "10px 14px", borderRadius: 8, borderLeft: "3px solid var(--color-warning)",
              }}>
                No emergency contact on file yet — add one so staff know who to call if needed.
              </div>
            )}
          </div>
        </div>

        {emergencyEditing && (
          <Modal title={emergency.emergency_contact_name ? "Edit emergency contact" : "Add an emergency contact"} subtitle="Who hospital staff should reach if you can’t be" icon={HeartPulse} width={520} busy={emergencySaving} closeOnBackdrop={false} onClose={cancelEmergencyEditing}>
            <form onSubmit={handleEmergencySubmit}>
                <div style={{ display: "grid", gap: 14 }}>
                  <div><label style={labelStyle}>Contact Name</label>
                    <input className="profile-edit-input" style={inputStyle} value={emergency.emergency_contact_name}
                      onChange={e => setEmergency(f => ({ ...f, emergency_contact_name: e.target.value }))} />
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                    <div><label style={labelStyle}>Relationship</label>
                      <RelationshipField options={EMERGENCY_REL_OPTIONS} maxLength={30} value={emergency.emergency_contact_relation}
                        onChange={v => setEmergency(f => ({ ...f, emergency_contact_relation: v }))} />
                    </div>
                    <div><label style={labelStyle}>Phone</label>
                      <input className="profile-edit-input" style={inputStyle} value={emergency.emergency_contact_phone} placeholder="9876543210"
                        onChange={e => setEmergency(f => ({ ...f, emergency_contact_phone: e.target.value }))} />
                    </div>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
                  <button type="button" className="btn-outline" style={{ flex: 1, padding: "9px 0" }} onClick={cancelEmergencyEditing} disabled={emergencySaving}>
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary" disabled={emergencySaving} style={{ flex: 2, padding: "9px 0", fontSize: "var(--font-size-base)", fontWeight: 700 }}>
                    {emergencySaving ? "Saving…" : "Save"}
                  </button>
                </div>
            </form>
          </Modal>
        )}
        </>)}
        {tab === "family" && (<>
        {/* Family members — book for a child or anyone without their own login */}
        <div className="card" style={cardStyle}>
          <SectionHeader
            title="Family Members"
            action={
              <button type="button" className="btn-outline" style={{ fontSize: "var(--font-size-xs)", padding: "4px 12px", whiteSpace: "nowrap" }}
                onClick={() => { setFamilyOpen(true); cancelEditMember(); }}>
                + Add Family Member
              </button>
            }
          />
          <div style={{ padding: "14px 20px" }}>
            <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)", marginBottom: 12 }}>
              Add a child or dependent to book appointments for them — they don't need their own login.
            </div>

            {family === null ? (
              <div style={{ fontSize: "var(--font-size-base)", color: "var(--color-text-muted)" }}>Loading…</div>
            ) : family.length > 0 ? (
              <div style={{ display: "grid", gap: 10, marginBottom: familyOpen ? 16 : 0 }}>
                {family.map(m => (
                  <div key={m.awpid} className="card--interactive" style={{
                    background: "var(--color-surface)", border: "1px solid var(--color-border)",
                    borderRadius: 12, padding: "12px 16px",
                  }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                        {m.photo ? <Avatar photo={m.photo} initials="" size={40} /> : (
                        <div style={{
                          width: 40, height: 40, borderRadius: "50%", flexShrink: 0,
                          background: "var(--color-accent-light)",
                          display: "flex", alignItems: "center", justifyContent: "center",
                        }}>
                          {(() => {
                            const RelIcon = REL_ICONS[m.relationship] || User;
                            return <RelIcon size={18} />;
                          })()}
                        </div>)}
                        <div>
                          <div style={{ fontWeight: 700, fontSize: "var(--font-size-md)" }}>{m.full_name}</div>
                          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 3, flexWrap: "wrap" }}>
                            <span className="tag-pill">{REL_LABELS[m.relationship] || m.relationship}</span>
                            <span style={{ fontSize: "var(--font-size-xs)", color: "var(--color-text-muted)" }}>
                              {m.date_of_birth ? `DOB ${m.date_of_birth}${formatAgeYM(m.date_of_birth) ? ` · ${formatAgeYM(m.date_of_birth)}` : ""}` : ""}
                            </span>
                          </div>
                          <div style={{ fontSize: "var(--font-size-xs)", color: "var(--color-text-muted)", marginTop: 2, fontFamily: "monospace" }}>
                            {m.awpid}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button className="btn-outline" style={{ fontSize: "var(--font-size-xs)", padding: "6px 14px" }}
                          onClick={() => navigate(ROUTES.PATIENT.HOSPITALS)}>
                          Book Appointment
                        </button>
                        <button className="btn-outline" style={{ fontSize: "var(--font-size-xs)", padding: "6px 14px" }}
                          onClick={() => { selectPatient(m.awpid, m.full_name); navigate(ROUTES.PATIENT.RECORDS); }}>
                          View Records
                        </button>
                        <button className="btn-outline" style={{ fontSize: "var(--font-size-xs)", padding: "6px 14px" }}
                          onClick={() => startEditMember(m)}>
                          Edit
                        </button>
                        <button className="btn-outline" style={{ fontSize: "var(--font-size-xs)", padding: "6px 14px", color: "var(--color-error)", borderColor: "var(--color-error)" }}
                          disabled={memberDeletingAwpid === m.awpid}
                          onClick={() => handleRemoveMember(m)}>
                          {memberDeletingAwpid === m.awpid ? "Removing…" : "Remove"}
                        </button>
                      </div>
                    </div>

                  </div>
                ))}
              </div>
            ) : null}

          </div>
        </div>

        {editingMemberAwpid && (
          <Modal title={"Edit " + (family?.find(x => x.awpid === editingMemberAwpid)?.full_name || "family member")} subtitle="What you save here is what hospitals see on their record." icon={Users} width={820} busy={memberEditSaving} closeOnBackdrop={false} onClose={cancelEditMember}>
            {(() => {
              const member = family?.find(x => x.awpid === editingMemberAwpid);
              const initialsOf = (member?.full_name || "").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase();
              return (
                <div style={{ display: "flex", alignItems: "center", gap: 14, padding: 16, marginBottom: 14, border: "1px solid var(--color-border-strong, #A3B8AE)", borderRadius: 14 }}>
                  <Avatar photo={member?.photo} initials={initialsOf || "?"} size={64} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="stat-label">Profile photo</div>
                    <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)", marginTop: 2 }}>Helps hospital staff recognise them when they arrive.</div>
                  </div>
                  <button type="button" className="btn-outline" style={{ fontSize: "var(--font-size-sm)", padding: "6px 14px", flexShrink: 0 }} onClick={() => setPhotoFor(editingMemberAwpid)}>
                    {member?.photo ? "Change photo" : "Upload photo"}
                  </button>
                </div>
              );
            })()}
            <form onSubmit={handleUpdateMember}>
                        <div style={{ display: "grid", gap: 14 }}>
                          <div><label style={labelStyle}>Full Name</label>
                            <input className="profile-edit-input" style={inputStyle} value={editMemberForm.full_name}
                              onChange={e => setEditMemberForm(f => ({ ...f, full_name: e.target.value }))} required />
                          </div>
                          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                            <DobField value={editMemberForm.date_of_birth} onChange={e => setEditMemberForm(f => ({ ...f, date_of_birth: e.target.value }))} />
                            <div><label style={labelStyle}>Gender</label>
                              <select className="profile-edit-input" style={inputStyle} value={editMemberForm.gender}
                                onChange={e => setEditMemberForm(f => ({ ...f, gender: e.target.value }))}>
                                <option value="">—</option>
                                <option value="M">Male</option>
                                <option value="F">Female</option>
                                <option value="O">Other</option>
                              </select>
                            </div>
                          </div>
                          <div><label style={labelStyle}>Relationship to You</label>
                            <RelationshipField options={FAMILY_REL_OPTIONS} maxLength={20} otherValue="other" value={editMemberForm.relationship}
                              onChange={v => setEditMemberForm(f => ({ ...f, relationship: v }))} />
                            <RelationProblem text={memberRelProblem(editMemberForm)} />
                          </div>
                          <DetailFields form={editMemberForm} setForm={setEditMemberForm} minor={isMinor(editMemberForm.date_of_birth)}
                            ownAddress={Object.fromEntries(ADDRESS_KEYS.map(k => [k, form[k] || ""]))} />
                        </div>
                        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
                          <button type="button" className="btn-outline" style={{ flex: 1, padding: "9px 0", fontSize: "var(--font-size-base)" }}
                            onClick={cancelEditMember}>
                            Cancel
                          </button>
                          <button type="submit" className="btn-primary" disabled={memberEditSaving} style={{ flex: 2, padding: "9px 0", fontSize: "var(--font-size-base)", fontWeight: 700 }}>
                            {memberEditSaving ? "Saving…" : "Save Changes"}
                          </button>
                        </div>
            </form>
          </Modal>
        )}
        {familyOpen && (
          <Modal title="Add a family member" subtitle="Book appointments for them. They don’t need their own login." icon={Users} width={520} busy={memberSaving} closeOnBackdrop={false} onClose={() => setFamilyOpen(false)}>
            <form onSubmit={handleAddMember}>
                <div style={{ display: "grid", gap: 14 }}>
                  <div><label style={labelStyle}>Full Name</label>
                    <input className="profile-edit-input" style={inputStyle} value={memberForm.full_name}
                      onChange={e => setMemberForm(f => ({ ...f, full_name: e.target.value }))} required />
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
                    <DobField value={memberForm.date_of_birth} onChange={e => setMemberForm(f => ({ ...f, date_of_birth: e.target.value }))} />
                    <div><label style={labelStyle}>Gender</label>
                      <select className="profile-edit-input" style={inputStyle} value={memberForm.gender}
                        onChange={e => setMemberForm(f => ({ ...f, gender: e.target.value }))}>
                        <option value="">—</option>
                        <option value="M">Male</option>
                        <option value="F">Female</option>
                        <option value="O">Other</option>
                      </select>
                    </div>
                  </div>
                  <div><label style={labelStyle}>Relationship to You</label>
                    <RelationshipField options={FAMILY_REL_OPTIONS} maxLength={20} otherValue="other" value={memberForm.relationship}
                      onChange={v => setMemberForm(f => ({ ...f, relationship: v }))} />
                    <RelationProblem text={relationshipProblem(memberForm.relationship, memberForm.date_of_birth, ownDob)} />
                  </div>
                  <div>
                    <ChipSelect label="Their address" value={memberForm.addressMode}
                      options={[{ value: "same", label: "Same as mine" }, { value: "new", label: "A different address" }]}
                      onChange={v => setMemberForm(f => ({ ...f, addressMode: v || f.addressMode }))} />
                    {memberForm.addressMode === "same" ? (
                      <div style={{ marginTop: 10, padding: "10px 14px", borderRadius: 10, background: "var(--color-bg)", border: "1px solid var(--color-border-strong, #A3B8AE)", fontSize: "var(--font-size-base)" }}>
                        {joinAddress(form)
                          ? <><span style={{ color: "var(--color-text-muted)", fontSize: "var(--font-size-sm)" }}>Your address</span><div style={{ fontWeight: 600, marginTop: 2 }}>{joinAddress(form)}</div></>
                          : <span style={{ color: "var(--color-text-muted)" }}>You haven’t saved an address yet. Choose “A different address” to add one for them.</span>}
                      </div>
                    ) : (
                      <AddressSection form={memberForm} setForm={setMemberForm} />
                    )}
                  </div>
                </div>
                <button type="submit" className="btn-primary" disabled={memberSaving} style={{ width: "100%", padding: "10px 0", marginTop: 18, fontSize: "var(--font-size-base)", fontWeight: 700 }}>
                  {memberSaving ? "Adding…" : "Add Family Member"}
                </button>
            </form>
          </Modal>
        )}
        </>)}
        {tab === "providers" && (<>
        {/* Linked hospitals — every hospital with a booking record for this account */}
        <div className="card" style={cardStyle}>
          <SectionHeader title="Linked Healthcare Providers" />
          <div style={{ padding: "14px 20px" }}>
            <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)", marginBottom: 14 }}>
              Hospitals you've booked with — your shared history is visible to their doctors once you've booked there.
            </div>
            {health === null ? (
              <div style={{ fontSize: "var(--font-size-base)", color: "var(--color-text-muted)" }}>Loading…</div>
            ) : health.linked_hospitals?.length > 0 ? (
              <div style={{ display: "grid", gap: 8 }}>
                {health.linked_hospitals.map(h => (
                  <div key={h.hospital_id} style={{
                    display: "flex", alignItems: "center", gap: 12,
                    background: "var(--color-surface-secondary, #f6f4ee)", borderRadius: 10, padding: "10px 14px",
                  }}>
                    <div className="icon-chip icon-chip--green" style={{ width: 32, height: 32, flexShrink: 0 }}>
                      <Building2 size={15} />
                    </div>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: "var(--font-size-base)" }}>{h.hospital_name}</div>
                      <div style={{ fontSize: "var(--font-size-xs)", color: "var(--color-text-muted)" }}>
                        Last visit: {new Date(h.last_visit).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ fontSize: "var(--font-size-base)", color: "var(--color-text-muted)" }}>
                No hospitals yet — once you book your first appointment, it'll show up here.
              </div>
            )}
          </div>
        </div>

        </>)}
        {tab === "security" && (<>
        {/* Sign-in and security */}
        <div className="card" style={{ ...cardStyle, marginTop: 0 }}>
          <SectionHeader title="Sign-in & security" />
          <div style={{ padding: "4px 20px 8px" }}>
            {/* Member since */}
            <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "14px 0", borderBottom: "1px solid var(--color-border)", flexWrap: "wrap" }}>
              <span className="icon-chip icon-chip--green" style={{ width: 36, height: 36, flexShrink: 0 }}><CalendarPlus size={17} /></span>
              <div style={{ flex: "1 1 240px", minWidth: 0 }}>
                <div className="stat-label">Member since</div>
                <div style={{ fontSize: "var(--font-size-md)", fontWeight: 600, marginTop: 2 }}>
                  {profile?.created_at ? new Date(profile.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—"}
                </div>
                <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)", marginTop: 2 }}>Your AWPID {profile?.awpid || ""} has been yours since then.</div>
              </div>
            </div>

            {/* Password */}
            <div style={{ padding: "14px 0" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
                <span className="icon-chip icon-chip--rose" style={{ width: 36, height: 36, flexShrink: 0 }}><Lock size={17} /></span>
                <div style={{ flex: "1 1 240px", minWidth: 0 }}>
                  <div className="stat-label">Password</div>
                  <div style={{ fontSize: "var(--font-size-md)", fontWeight: 600, marginTop: 2, letterSpacing: "0.2em" }}>••••••••••</div>
                  <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)", marginTop: 2 }}>
                    Pick something you don’t use anywhere else. After you change it you stay signed in on this device.
                  </div>
                </div>
                <button type="button" className="btn-outline" style={{ fontSize: "var(--font-size-sm)", padding: "6px 14px" }} onClick={() => setPwOpen(true)}>
                  Change password
                </button>
              </div>
              {pwOpen && <PasswordChangeForm pw={pw} setPw={setPw} onSubmit={handlePasswordSubmit} onCancel={() => setPwOpen(false)} saving={pwSaving} />}
            </div>
          </div>
        </div>

        <DeleteAccountCard />
        </>)}
      </PageShell>

      {photoFor && (() => {
        const member = family?.find(x => x.awpid === photoFor);
        const initialsOf = (member?.full_name || "").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase();
        return <PhotoDialog photo={member?.photo} initials={initialsOf || "?"} endpoint={API_ENDPOINTS.PORTAL.FAMILY_DETAIL(photoFor)}
          onClose={() => setPhotoFor(null)} onSaved={() => { invalidate.family(); refreshFamily(); }} />;
      })()}
      {confirmChanges && <ConfirmDialog {...confirmChanges} onCancel={() => setConfirmChanges(null)} />}
    </AppShell>
  );
}
