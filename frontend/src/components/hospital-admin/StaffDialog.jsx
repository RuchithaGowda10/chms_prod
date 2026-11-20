/** components/hospital-admin/StaffDialog.jsx — one form to invite a staff member and to edit one. Both ask for the same things in the same sections:
 *  who they are, where they work, their professional details, and for a doctor the fees and the working hours with rooms.
 *  Invite creates the person; Edit changes them. Everything an edit changes is saved in one request (plus the doctor's extra branches and weekly hours). */
import { useEffect, useMemo, useState } from "react";
import { Check, Copy, MailCheck, UserPlus, UserCog } from "lucide-react";
import { Dialog, Section, Field } from "../common/Dialog";
import AutofillDecoy from "../auth/AutofillDecoy";
import WorkingHoursRoomGrid from "./WorkingHoursRoomGrid";
import apiClient from "../../services/api.client";
import { orgApi } from "../../api";
import API_ENDPOINTS from "../../config/api.config";
import { useToast } from "../../hooks/useToast";
import { useAuth } from "../../hooks/useAuth";
import { sanitizeMobileInput, isValidMobile } from "../../utils/validation";
import { SelectOrOther } from "../common/SelectOrOther";
import { DAYS, QUALIFICATIONS_BY_ROLE, ROLES, ROLE_BASICS, ROLE_LABELS, SPECIALISATIONS, actsAsDoctor, defaultSchedule, roleDisplay } from "./staffConfig";
import "../../styles/staff-dialog.css";

const BLANK = {
  first_name: "", last_name: "", phone: "", email: "", date_of_birth: "", gender: "",
  role: "doctor", custom_role_id: "", branch_id: "", department_id: "",
  specialisation: "", qualification: "", registration_no: "", council_name: "", registration_expiry: "", experience_years: "",
  languages: "", bio: "", consultation_fee: "", followup_fee: "", followup_free_days: "",
};

const numberOrNull = (v) => (v === "" || v === null || v === undefined ? null : Number(v));

export default function StaffDialog({ staff, branches, onClose, onDone, atCapacity, permissions }) {
  const editing = Boolean(staff);
  const { user } = useAuth();
  const { toastSuccess, toastApiError, toastError } = useToast();
  const [form, setForm] = useState(() => {
    if (!editing) return BLANK;
    const p = staff.doctor_profile || staff.staff_profile || {};          // the staff list already carries the professional details
    return {
      ...BLANK, first_name: staff.first_name || "", last_name: staff.last_name || "", phone: staff.phone || "", email: staff.email || "", date_of_birth: staff.date_of_birth || "",
      branch_id: staff.branch ? String(staff.branch) : "", department_id: staff.department ? String(staff.department) : "", role: staff.role,
      specialisation: p.specialisation || "", qualification: p.qualification || "", registration_no: p.registration_no || "", council_name: p.council_name || "",
      registration_expiry: p.registration_expiry || "", experience_years: p.experience_years ?? "", gender: p.gender || "", languages: p.languages || "", bio: p.bio || "",
      consultation_fee: p.consultation_fee ?? "", followup_fee: p.followup_fee ?? "", followup_free_days: p.followup_free_days ?? "",
    };
  });
  const [loading, setLoading] = useState(editing && actsAsDoctor(staff));
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const [errors, setErrors] = useState({});
  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: undefined })); };

  // roles: custom ones (an enterprise feature) are offered at invite time
  const [customRoles, setCustomRoles] = useState([]);
  useEffect(() => {
    if (editing || !permissions?.feat_custom_roles) return;
    apiClient.get(API_ENDPOINTS.ORG.ROLES).then((r) => setCustomRoles((r.data?.data || []).filter((g) => !g.is_system_role))).catch(() => setCustomRoles([]));
  }, [editing, permissions?.feat_custom_roles]);

  const chosenCustom = form.role === "custom" ? customRoles.find((r) => String(r.user_group_id) === String(form.custom_role_id)) : null;
  const isDoctor = editing ? actsAsDoctor(staff) : form.role === "doctor" || Boolean(chosenCustom?.acts_as?.includes("doctor"));
  const basicsRole = isDoctor ? null : (editing
    ? (staff.role !== "custom" ? staff.role : (staff.custom_role_acts_as || []).find((r) => ROLE_BASICS[r]))
    : (form.role === "custom" ? (chosenCustom?.acts_as || []).find((r) => r !== "doctor" && ROLE_BASICS[r]) : form.role));
  const license = !isDoctor && ROLE_BASICS[basicsRole]?.license;
  const qualificationOptions = QUALIFICATIONS_BY_ROLE[isDoctor ? "doctor" : basicsRole] || [];

  const doctorsCapped = atCapacity?.("doctors");
  const staffCapped = atCapacity?.("staff");
  const roleCapped = !editing && (isDoctor ? doctorsCapped : staffCapped);

  // where they work
  const [departments, setDepartments] = useState([]);
  const [extraBranchIds, setExtraBranchIds] = useState(() => (editing && Array.isArray(staff.branches) ? staff.branches.filter((b) => !b.is_primary).map((b) => b.branch_id) : []));
  useEffect(() => {
    if (!form.branch_id) { setDepartments([]); return; }
    apiClient.get(`${API_ENDPOINTS.ORG.DEPARTMENTS}?branch_id=${form.branch_id}`).then((r) => setDepartments(r.data?.data || [])).catch(() => setDepartments([]));
  }, [form.branch_id]);
  const toggleExtra = (id) => setExtraBranchIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  // doctor: fees, hours and rooms
  const [hospitalSetsFee, setHospitalSetsFee] = useState(false);       // the hospital's rule: the hospital sets doctors' fees, or each doctor does
  const [schedule, setSchedule] = useState(defaultSchedule());
  const [slotDuration, setSlotDuration] = useState(15);
  const [hadSchedule, setHadSchedule] = useState(false);
  const [rooms, setRooms] = useState([]);
  const [assignments, setAssignments] = useState([]);       // edit: rooms already saved for this doctor
  const [pendingRooms, setPendingRooms] = useState([]);     // invite: rooms to save once the doctor exists
  const [roomBusy, setRoomBusy] = useState(false);

  // A solo practitioner is the hospital: their own fee and details are always theirs to set, whatever the hospital-wide rule says.
  const soloTarget = editing && staff?.role === "all";
  const feesHere = hospitalSetsFee || soloTarget;
  const [feeSaving, setFeeSaving] = useState(false);
  async function flipFeeOwner() {
    setFeeSaving(true);
    try {
      const r = await orgApi.updateSettings({ fee_ownership: hospitalSetsFee ? "doctor" : "hospital" });
      setHospitalSetsFee((r.data?.data ?? r.data)?.fee_ownership === "hospital");
    } catch { /* the switch stays where it was */ } finally { setFeeSaving(false); }
  }

  useEffect(() => {
    orgApi.getSettings().then((r) => setHospitalSetsFee((r.data?.data ?? r.data)?.fee_ownership === "hospital")).catch(() => {});
  }, []);

  useEffect(() => {
    if (!isDoctor || !form.branch_id) { setRooms([]); return; }
    apiClient.get(`${API_ENDPOINTS.ORG.ROOMS}?branch_id=${form.branch_id}`).then((r) => setRooms(r.data?.data || [])).catch(() => setRooms([]));
  }, [isDoctor, form.branch_id]);

  // edit: a doctor's weekly hours and rooms (everything else came with the staff list)
  useEffect(() => {
    if (!editing || !isDoctor) return undefined;
    let live = true;
    (async () => {
      const [sched, assigned] = await Promise.allSettled([
        apiClient.get(`${API_ENDPOINTS.ORG.STAFF_MEMBER(staff.staff_user_id)}schedule/`),
        apiClient.get(`${API_ENDPOINTS.ORG.ROOM_ASSIGNMENTS}?doctor_id=${staff.staff_user_id}`),
      ]);
      if (!live) return;
      if (sched.status === "fulfilled" && sched.value?.data?.data) {
        const sd = sched.value.data.data;
        setSlotDuration(sd.slot_duration_minutes || 15);
        const byDay = {};
        (sd.days || []).forEach((d) => { byDay[d.day_of_week] = d; });
        setSchedule(defaultSchedule().map((d) => (byDay[d.day_of_week] ? { ...d, ...byDay[d.day_of_week] } : { ...d, is_available: false })));
        setHadSchedule(true);
      }
      if (assigned.status === "fulfilled") setAssignments(assigned.value.data?.data || []);
      setLoading(false);
    })();
    return () => { live = false; };
  }, [editing, isDoctor, staff?.staff_user_id]);

  const blocks = useMemo(() => {
    const list = editing
      ? assignments.map((a) => ({ key: a.schedule_block_id, day_of_week: a.day_of_week, start_time: a.start_time, end_time: a.end_time, room_id: a.room, room_name: a.room_name, floor: a.floor, schedule_block_id: a.schedule_block_id }))
      : pendingRooms;
    return list.reduce((acc, b) => { (acc[b.day_of_week] = acc[b.day_of_week] || []).push(b); return acc; }, {});
  }, [editing, assignments, pendingRooms]);

  async function addRoom(day_of_week, f) {
    if (!editing) {
      const room = rooms.find((r) => String(r.room_id) === String(f.room_id));
      setPendingRooms((p) => [...p, { key: `${day_of_week}-${Date.now()}`, day_of_week, start_time: f.start_time, end_time: f.end_time, room_id: f.room_id, room_name: room?.name || "", floor: room?.floor || "" }]);
      return true;
    }
    setRoomBusy(true);
    try {
      const { data: res } = await apiClient.post(API_ENDPOINTS.ORG.ROOM_ASSIGNMENTS, { room: parseInt(f.room_id, 10), doctor: staff.staff_user_id, day_of_week, start_time: f.start_time, end_time: f.end_time });
      setAssignments((a) => [...a, res.data]);
      toastSuccess("Room assigned.");
      return true;
    } catch (err) { toastApiError(err, "Could not assign the room."); return false; } finally { setRoomBusy(false); }
  }
  async function removeRoom(day_of_week, block) {
    if (!editing) { setPendingRooms((p) => p.filter((b) => b.key !== block.key)); return; }
    setRoomBusy(true);
    try {
      await apiClient.delete(API_ENDPOINTS.ORG.ROOM_ASSIGNMENT(block.schedule_block_id));
      setAssignments((a) => a.filter((x) => x.schedule_block_id !== block.schedule_block_id));
      toastSuccess("Room removed.");
    } catch (err) { toastApiError(err, "Could not remove the room."); } finally { setRoomBusy(false); }
  }

  const branchIds = (primary) => [...(primary ? [primary] : []), ...extraBranchIds.filter((id) => id !== primary)];

  async function submit(e) {
    e.preventDefault();
    if (!form.first_name.trim()) { setErrors({ first_name: "Enter a first name." }); return; }
    if (!isValidMobile(form.phone)) { setErrors({ phone: "Enter a valid 10-digit mobile number." }); return; }
    setSaving(true);
    try {
      const primary = form.branch_id ? parseInt(form.branch_id, 10) : null;
      const feeFields = isDoctor && feesHere
        ? { consultation_fee: numberOrNull(form.consultation_fee), followup_fee: numberOrNull(form.followup_fee), followup_free_days: form.followup_free_days === "" ? 0 : Number(form.followup_free_days) }
        : {};
      const professional = isDoctor
        ? { registration_no: form.registration_no, specialisation: form.specialisation, qualification: form.qualification, experience_years: numberOrNull(form.experience_years), ...feeFields }
        : { registration_no: form.registration_no, council_name: form.council_name, registration_expiry: form.registration_expiry || null, qualification: form.qualification, experience_years: numberOrNull(form.experience_years) };
      const about = { gender: form.gender, languages: form.languages, bio: form.bio };

      if (editing) {
        const account = { first_name: form.first_name, last_name: form.last_name, phone: form.phone, email: form.email.trim(), date_of_birth: form.date_of_birth || null, branch_id: primary };
        if (form.department_id) account.department_id = parseInt(form.department_id, 10);
        const base = API_ENDPOINTS.ORG.STAFF_MEMBER(staff.staff_user_id);
        await apiClient.patch(base, { ...account, profile: { ...professional, ...about } });
        if (isDoctor) {
          await apiClient.put(API_ENDPOINTS.ORG.STAFF_BRANCHES(staff.staff_user_id), { branch_ids: branchIds(primary), primary_branch_id: primary });
          await apiClient.put(`${base}schedule/`, { slot_duration_minutes: slotDuration, days: schedule });
        }
        toastSuccess("Changes saved.");
        onDone?.();
        onClose();
        return;
      }

      const payload = { ...form, ...professional, ...about, branch_id: primary, department_id: form.department_id ? parseInt(form.department_id, 10) : null, date_of_birth: form.date_of_birth || null };
      if (form.role === "custom") payload.custom_role_id = form.custom_role_id ? parseInt(form.custom_role_id, 10) : null; else delete payload.custom_role_id;
      if (isDoctor && extraBranchIds.length > 0) payload.branch_ids = branchIds(primary);
      if (isDoctor) {
        delete payload.council_name; delete payload.registration_expiry;
        if (schedule.some((d) => d.is_available)) payload.schedule = { slot_duration_minutes: slotDuration, days: schedule };
      } else { delete payload.specialisation; delete payload.consultation_fee; delete payload.followup_fee; delete payload.followup_free_days; }
      Object.keys(payload).forEach((k) => { if (payload[k] === "" && !["first_name", "last_name", "phone"].includes(k)) delete payload[k]; });
      const { data: res } = await apiClient.post(`${API_ENDPOINTS.ORG.STAFF}invite/`, payload);
      setResult(res.data);
      toastSuccess(`${form.first_name} was invited.`);
      if (isDoctor && pendingRooms.length > 0 && res.data?.staff_user_id) {
        let saved = 0; const failed = [];
        for (const b of pendingRooms) {
          try { await apiClient.post(API_ENDPOINTS.ORG.ROOM_ASSIGNMENTS, { room: parseInt(b.room_id, 10), doctor: res.data.staff_user_id, day_of_week: b.day_of_week, start_time: b.start_time, end_time: b.end_time }); saved += 1; }
          catch (err) { failed.push(err?.message || `${DAYS[b.day_of_week]} ${b.start_time}-${b.end_time}`); }
        }
        if (failed.length) toastError(`${saved} of ${pendingRooms.length} rooms were saved. ${failed.join(" · ")}`);
      }
      onDone?.();
    } catch (err) {
      if (err?.errors) setErrors(err.errors);
      toastApiError(err, editing ? "Could not save the changes." : "Could not invite this person.");
    } finally { setSaving(false); }
  }

  // ── after an invite: the temporary password to hand over ──
  if (result) {
    return (
      <Dialog title="Invite sent" icon={MailCheck} size="sm" onClose={onClose} subtitle="Give the temporary password to the staff member. They are asked to change it when they first sign in."
        footer={<>
          <button type="button" className="btn-outline ad-btn" onClick={() => { navigator.clipboard?.writeText(result.temp_password); toastSuccess("Password copied."); }}><Copy size={15} aria-hidden="true" /> Copy password</button>
          <button type="button" className="btn-primary ad-btn" onClick={onClose}><Check size={15} aria-hidden="true" /> Done</button>
        </>}>
        <div className="sd-result">
          <div><small>Name</small><b>{result.first_name} {result.last_name}</b></div>
          <div><small>Mobile (their sign-in)</small><b>{result.phone}</b></div>
          {result.employee_id && <div><small>Employee ID</small><b>{result.employee_id}</b></div>}
          <div><small>Role</small><b>{roleDisplay(result).label}</b></div>
          <div className="sd-result-pw"><small>Temporary password</small><code>{result.temp_password}</code></div>
          {result.note && <p>{result.note}</p>}
        </div>
      </Dialog>
    );
  }

  const title = editing ? `Edit ${staff.first_name || "staff member"}` : "Invite a staff member";
  const wide = isDoctor ? "lg" : "md";
  return (
    <Dialog
      title={title} icon={editing ? UserCog : UserPlus} size={wide} busy={saving} onClose={onClose}
      subtitle={editing ? `${roleDisplay(staff).label}${staff.employee_id ? ` · Employee ID ${staff.employee_id}` : ""}` : "They get a mobile sign-in and a temporary password. Everything here can be changed later."}
      footer={<>
        {roleCapped && <span className="ad-foot-note sd-warn">{isDoctor ? `Doctor limit reached (${permissions?.max_doctors}).` : `Staff limit reached (${permissions?.max_staff}).`} Choose another role or upgrade.</span>}
        <button type="button" className="btn-outline ad-btn" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="submit" form="staff-form" className="btn-primary ad-btn" disabled={saving || loading || roleCapped}>{saving ? "Saving…" : editing ? "Save changes" : "Send invite"}</button>
      </>}
    >
      {loading ? <div className="br-muted" style={{ padding: 40, textAlign: "center" }}>Loading…</div> : (
        <form id="staff-form" onSubmit={submit} autoComplete="off" noValidate>
          <AutofillDecoy />
          <Section title="Who they are">
            <Field label="First name" required error={errors.first_name}>{(id) => <input id={id} value={form.first_name} onChange={set("first_name")} placeholder="e.g. Priya" maxLength={150} />}</Field>
            <Field label="Last name">{(id) => <input id={id} value={form.last_name} onChange={set("last_name")} placeholder="e.g. Sharma" maxLength={150} />}</Field>
            <Field label="Mobile number" required error={errors.phone} hint={editing ? "This is also their sign-in." : "This is their sign-in."}>{(id) => (
              <input id={id} type="tel" value={form.phone} onChange={(e) => { setForm((f) => ({ ...f, phone: sanitizeMobileInput(e.target.value) })); setErrors((x) => ({ ...x, phone: undefined })); }} placeholder="98xxxxxxxx" maxLength={10} inputMode="numeric" />
            )}</Field>
            <Field label="Email" error={errors.email} hint={editing ? "Used for notices and for resetting their password." : "Optional. A copy of the sign-in details is sent here."}>{(id) => <input id={id} type="email" value={form.email} onChange={set("email")} placeholder="priya@hospital.com" />}</Field>
            <Field label="Date of birth">{(id) => <input id={id} type="date" value={form.date_of_birth} onChange={set("date_of_birth")} />}</Field>
            <Field label="Gender">{(id) => (
              <select id={id} value={form.gender} onChange={set("gender")}><option value="">Not set</option><option value="M">Male</option><option value="F">Female</option><option value="O">Other</option></select>
            )}</Field>
          </Section>

          <Section title="Role and workplace">
            {editing ? (
              <Field label="Role" hint="A role is chosen when someone is invited. To change it, invite them again with the new role.">{(id) => <input id={id} value={roleDisplay(staff).label} readOnly className="sd-readonly" />}</Field>
            ) : (
              <Field label="Role" required error={errors.role || (form.role === "custom" && !form.custom_role_id && customRoles.length > 0 ? "Select a custom role." : "")}>{(id) => (
                <select id={id} value={form.role === "custom" ? `custom:${form.custom_role_id}` : form.role} onChange={(e) => {
                  const v = e.target.value;
                  setForm((f) => (v.startsWith("custom:") ? { ...f, role: "custom", custom_role_id: v.slice(7) } : { ...f, role: v, custom_role_id: "" }));
                }}>
                  {ROLES.map((r) => { const capped = r === "doctor" ? doctorsCapped : staffCapped; return <option key={r} value={r} disabled={capped}>{ROLE_LABELS[r].label}{capped ? " — limit reached" : ""}</option>; })}
                  {customRoles.length > 0 && <optgroup label="Custom roles">{customRoles.map((r) => { const capped = r.acts_as?.includes("doctor") ? doctorsCapped : staffCapped; return <option key={r.user_group_id} value={`custom:${r.user_group_id}`} disabled={capped}>{r.name}{capped ? " — limit reached" : ""}</option>; })}</optgroup>}
                </select>
              )}</Field>
            )}
            <Field label={isDoctor ? "Primary branch" : "Branch"}>{(id) => (
              <select id={id} value={form.branch_id} onChange={(e) => { setForm((f) => ({ ...f, branch_id: e.target.value, department_id: "" })); }}>
                <option value="">No branch assigned</option>
                {branches.map((b) => <option key={b.branch_id} value={b.branch_id}>{b.name}</option>)}
              </select>
            )}</Field>
            {departments.length > 0 && (
              <Field label="Department" hint="Where in the hospital they work. Rooms, queues and reports are grouped by department.">{(id) => (
                <select id={id} value={form.department_id} onChange={set("department_id")}><option value="">No department</option>{departments.map((d) => <option key={d.department_id} value={d.department_id}>{d.name}</option>)}</select>
              )}</Field>
            )}
            {isDoctor && branches.length > 1 && (
              <Field label="Also works at" wide hint="For a doctor who consults at more than one branch. They can switch branches from their own dashboard.">
                <div className="sd-checks">
                  {branches.filter((b) => String(b.branch_id) !== String(form.branch_id)).map((b) => (
                    <label key={b.branch_id}><input type="checkbox" checked={extraBranchIds.includes(b.branch_id)} onChange={() => toggleExtra(b.branch_id)} />{b.name}</label>
                  ))}
                </div>
              </Field>
            )}
          </Section>

          {(isDoctor || ROLE_BASICS[basicsRole]) && (
            <Section title="Professional details" hint={isDoctor ? "Patients see the specialisation and qualification when they book." : undefined}>
              {isDoctor && (
                <Field label="Specialisation" wide hint="The doctor's own field of medicine, shown to patients when they book. It can match the department, or differ from it.">{(id) => <SelectOrOther id={id} options={[...new Set([...departments.map((d) => d.name), ...SPECIALISATIONS])]} value={form.specialisation} onChange={(v) => set("specialisation")({ target: { value: v } })} placeholder="Select specialisation" otherLabel="Other specialisation…" otherPlaceholder="Type the specialisation" />}</Field>
              )}
              <Field label="Qualification" wide={isDoctor}>{(id) => <SelectOrOther id={id} options={qualificationOptions} value={form.qualification} onChange={(v) => set("qualification")({ target: { value: v } })} placeholder="Select qualification" otherLabel="Other qualification…" otherPlaceholder={isDoctor ? "e.g. MBBS, MD (Cardiology)" : "e.g. BSc Nursing"} />}</Field>
              <Field label="Experience (years)">{(id) => <input id={id} type="number" min="0" value={form.experience_years} onChange={set("experience_years")} placeholder="e.g. 10" />}</Field>
              {(isDoctor || license) && (
                <Field label={isDoctor ? "MCI / NMC registration number" : ROLE_BASICS[basicsRole].licenseLabel}>{(id) => <input id={id} value={form.registration_no} onChange={set("registration_no")} placeholder={isDoctor ? "e.g. MH-12345" : "e.g. KSNC-45678"} />}</Field>
              )}
              {license && <>
                <Field label="Issuing council or body">{(id) => <input id={id} value={form.council_name} onChange={set("council_name")} placeholder="e.g. Karnataka State Nursing Council" />}</Field>
                <Field label="Registration expiry">{(id) => <input id={id} type="date" value={form.registration_expiry} onChange={set("registration_expiry")} />}</Field>
              </>}
            </Section>
          )}

          <Section title="About them" hint="Optional. They can also fill these in themselves from My Profile.">
            <Field label="Languages spoken" wide>{(id) => <input id={id} value={form.languages} onChange={set("languages")} placeholder="e.g. English, Hindi, Kannada" maxLength={200} />}</Field>
            <Field label="Short bio" wide>{(id) => <textarea id={id} value={form.bio} onChange={set("bio")} placeholder="A line or two about them." maxLength={1000} />}</Field>
          </Section>

          {isDoctor && (
            <Section title="Consultation fees" hint={feesHere ? "What a patient is charged for this doctor." : undefined}>
              {!(user?.role === "all" && (permissions?.usage?.doctors ?? 0) <= 1) && <div className="ad-field--wide" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, marginBottom: 6 }}>
                <div><b style={{ fontSize: 13.5 }}>The hospital sets the fee</b><small style={{ display: "block", color: "var(--color-text-muted)", marginTop: 2 }}>Applies to every doctor. Off: each doctor sets their own from their profile.</small></div>
                <button type="button" role="switch" aria-checked={hospitalSetsFee} aria-label="The hospital sets doctors' consultation fees" className="sp-toggle" disabled={feeSaving} onClick={flipFeeOwner}><span /></button>
              </div>}
              {feesHere ? <>
                <Field label="New consultation (₹)">{(id) => <input id={id} type="number" min="0" step="0.01" value={form.consultation_fee ?? ""} onChange={set("consultation_fee")} placeholder="e.g. 500" />}</Field>
                <Field label="Follow-up (₹)" hint="Leave empty to charge the same.">{(id) => <input id={id} type="number" min="0" step="0.01" value={form.followup_fee ?? ""} onChange={set("followup_fee")} placeholder="Same as above" />}</Field>
                <Field label="Free follow-up (days)" hint="0 means a follow-up is never free.">{(id) => <input id={id} type="number" min="0" step="1" value={form.followup_free_days ?? ""} onChange={set("followup_free_days")} placeholder="0" />}</Field>
              </> : (
                <div className="sd-note ad-field--wide">This hospital lets each doctor set their own consultation fee, from their own profile.{editing && form.consultation_fee ? ` Their fee now: ₹${form.consultation_fee}.` : ""}</div>
              )}
            </Section>
          )}

          {isDoctor && (
            <section className="ad-section">
              <div className="ad-section-head"><h3>Working hours and rooms</h3><p>{!editing || hadSchedule ? "The days and hours this doctor sees patients, and where." : "No working hours saved yet. These are suggested hours: change them, then save."}</p></div>
              <div className="ad-field" style={{ maxWidth: 260, marginBottom: 14 }}>
                <label htmlFor="sd-slot">Appointment length</label>
                <select id="sd-slot" value={slotDuration} onChange={(e) => setSlotDuration(parseInt(e.target.value, 10))}>{[10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}</select>
              </div>
              <WorkingHoursRoomGrid schedule={schedule} setSchedule={setSchedule} rooms={rooms} blocksByDay={blocks} onAddBlock={addRoom} onRemoveBlock={removeRoom} busy={roomBusy || saving} />
              {!form.branch_id && <div className="sd-warn" style={{ marginTop: 8, fontSize: 12.5 }}>Choose a branch above to assign rooms.</div>}
            </section>
          )}
        </form>
      )}
    </Dialog>
  );
}
