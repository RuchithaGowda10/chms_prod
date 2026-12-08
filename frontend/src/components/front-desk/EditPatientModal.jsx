/** components/front-desk/EditPatientModal.jsx — front desk edits a registered patient: contact details save directly; name, date of birth and gender also need a reason. The main mobile is shown but not editable (it is the patient's sign-in). */
import { useEffect, useMemo, useState } from "react";
import { X, Lock } from "lucide-react";
import { useToast } from "../../hooks/useToast";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import { sanitizeMobileInput, mobileError } from "../../utils/validation";

const IDENTITY = ["full_name", "date_of_birth", "gender"];
const CONTACT = ["alternate_mobile", "email", "address_line1", "city", "state", "pincode", "blood_group", "marital_status", "nationality",
  "occupation", "emergency_contact_name", "emergency_contact_phone", "emergency_contact_relation"];
const MARITAL = ["Single", "Married", "Widowed", "Divorced"];
const BLOOD = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
const norm = (v) => (v == null ? "" : String(v));

function Field({ label, error, children, wide }) {
  return (
    <div style={wide ? { gridColumn: "1 / -1" } : undefined}>
      <label className="stat-label" style={{ display: "block", marginBottom: 6 }}>{label}</label>
      {children}
      {error && <div role="alert" style={{ color: "var(--color-error)", fontSize: 11.5, marginTop: 4 }}>{error}</div>}
    </div>
  );
}

function Section({ title, hint, first }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 10, margin: first ? "4px 0 14px" : "30px 0 14px", paddingBottom: 8, borderBottom: "1px solid var(--color-border)" }}>
      <span style={{ fontSize: 14, fontWeight: 700, color: "var(--color-text)" }}>{title}</span>
      {hint && <span style={{ fontSize: 12, color: "var(--color-text-muted)" }}>{hint}</span>}
    </div>
  );
}

export default function EditPatientModal({ patientId, onClose, onSaved }) {
  const { toastSuccess, toastApiError } = useToast();
  const [orig, setOrig] = useState(null);
  const [form, setForm] = useState(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [newMobile, setNewMobile] = useState("");   // only for a patient with no main mobile yet (registered in an emergency)
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let live = true;
    apiClient.get(API_ENDPOINTS.PATIENTS.DETAIL(patientId))
      .then(({ data }) => {
        if (!live) return;
        const d = data?.data || data;
        const start = {};
        [...IDENTITY, ...CONTACT].forEach(k => { start[k] = norm(d[k]); });
        setOrig({ ...start, mobile: norm(d.mobile), uhid: d.uhid, is_dependent: !!d.is_dependent });
        setForm(start);
      })
      .catch(() => live && setLoadFailed(true));
    return () => { live = false; };
  }, [patientId]);

  const changed = useMemo(() => (orig && form ? [...IDENTITY, ...CONTACT].filter(k => norm(form[k]) !== norm(orig[k])) : []), [orig, form]);
  const identityChanged = changed.some(k => IDENTITY.includes(k));
  const set = (k) => (v) => setForm(f => ({ ...f, [k]: v }));
  const text = (k, extra = {}) => <input className="form-input" value={form[k]} onChange={e => set(k)(e.target.value)} {...extra} />;

  const errs = form ? {
    full_name: form.full_name.trim().length < 2 ? "Enter the patient's full name." : "",
    date_of_birth: !form.date_of_birth && orig.is_dependent ? "A dependent needs a date of birth." : "",
    alternate_mobile: mobileError(form.alternate_mobile),
    emergency_contact_phone: mobileError(form.emergency_contact_phone),
    email: form.email && !/^\S+@\S+\.\S+$/.test(form.email) ? "Enter a valid email address." : "",
  } : {};
  const canAddMobile = !!orig && !orig.mobile && !orig.is_dependent;
  if (form && canAddMobile) errs.mobile = mobileError(newMobile);
  const hasErr = Object.values(errs).some(Boolean);
  const edits = changed.length + (canAddMobile && newMobile ? 1 : 0);

  async function submit(e) {
    e.preventDefault();
    setError("");
    if (hasErr) { setError("Fix the highlighted fields."); return; }
    if (identityChanged && reason.trim().length < 3) { setError("Say why the name, date of birth or gender is being changed."); return; }
    const payload = {};
    changed.forEach(k => { payload[k] = k === "full_name" ? form[k].trim() : form[k]; });
    if (identityChanged) payload.reason = reason.trim();
    if (payload.date_of_birth === "") delete payload.date_of_birth;
    if (canAddMobile && newMobile) payload.mobile = newMobile;
    if (!Object.keys(payload).length) { setError("Nothing was changed."); return; }
    setSaving(true);
    try {
      const { data } = await apiClient.patch(API_ENDPOINTS.PATIENTS.DETAIL(patientId), payload);
      const updated = data?.data || data;
      toastSuccess("Patient details updated.");
      onSaved?.(updated);
      onClose();
    } catch (err) {
      const msg = err?.data?.errors ? Object.values(err.data.errors).flat().join(" ") : (err?.data?.message || "");
      setError(msg || "Could not save the changes.");
      toastApiError(err, "Could not save the changes.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", zIndex: 200, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} onClick={onClose}>
      <div className="card" role="dialog" aria-modal="true" aria-label="Edit patient details"
        style={{ width: "100%", maxWidth: 760, maxHeight: "92vh", overflowY: "auto", padding: "26px 30px 0" }} onClick={e => e.stopPropagation()}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
          <h2 style={{ margin: 0, fontSize: 16 }}>Edit patient details{orig?.uhid ? ` · ${orig.uhid}` : ""}</h2>
          <button type="button" onClick={onClose} aria-label="Close" style={{ border: "none", background: "none", cursor: "pointer" }}><X size={18} /></button>
        </div>

        {loadFailed ? (
          <p style={{ color: "var(--color-error)", fontSize: 13 }}>Could not load this patient. Close this window and try again.</p>
        ) : !form ? (
          <p style={{ color: "var(--color-text-muted)", fontSize: 13 }}>Loading…</p>
        ) : (
          <form onSubmit={submit}>
            <p style={{ fontSize: 12.5, color: "var(--color-text-muted)", margin: "2px 0 18px" }}>
              Changes are saved to the patient's shared record and logged. Only what you change is sent.
            </p>

            <Section first title="Identity" hint="Changing the name, date of birth or gender needs a reason." />
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "18px 16px", alignItems: "start" }}>
              <Field label="Full name" error={errs.full_name}>{text("full_name", { maxLength: 100 })}</Field>
              <Field label="Date of birth" error={errs.date_of_birth}>
                <input className="form-input" type="date" value={form.date_of_birth} max={new Date().toISOString().slice(0, 10)} onChange={e => set("date_of_birth")(e.target.value)} />
              </Field>
              <Field label="Gender">
                <select className="form-input" value={form.gender} onChange={e => set("gender")(e.target.value)}>
                  <option value="M">Male</option><option value="F">Female</option><option value="O">Other</option>
                  {!["M", "F", "O"].includes(form.gender) && <option value={form.gender}>{form.gender || "Not recorded"}</option>}
                </select>
              </Field>
            </div>
            {identityChanged && (
              <div style={{ marginTop: 18, padding: "14px 16px", borderRadius: 10, background: "var(--color-primary-light)" }}>
                <Field label="Reason for the change *">
                  <input className="form-input" value={reason} maxLength={300} onChange={e => setReason(e.target.value)} placeholder="e.g. Name was misspelt at registration" />
                </Field>
              </div>
            )}

            <Section title="Contact and personal details" />
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "18px 16px", alignItems: "start" }}>
              <Field label="Main mobile number" error={canAddMobile ? errs.mobile : undefined}>
                {canAddMobile ? (
                  <>
                    <input className="form-input" inputMode="numeric" maxLength={10} value={newMobile} onChange={e => setNewMobile(sanitizeMobileInput(e.target.value))} placeholder="Not given yet" aria-label="Main mobile number" />
                    <div style={{ fontSize: 11, color: "var(--color-text-muted)", marginTop: 4 }}>None yet. Once added it becomes the patient's sign-in, which they change in their own app.</div>
                  </>
                ) : (
                  <>
                    <div style={{ position: "relative" }}>
                      <input className="form-input" value={orig.mobile || (orig.is_dependent ? "— (dependent)" : "—")} readOnly disabled style={{ paddingRight: 32 }} />
                      <Lock size={13} style={{ position: "absolute", right: 11, top: 13, color: "var(--color-text-muted)" }} aria-hidden="true" />
                    </div>
                    <div style={{ fontSize: 11, color: "var(--color-text-muted)", marginTop: 4 }}>The patient's sign-in; they change it in their own app.</div>
                  </>
                )}
              </Field>
              <Field label="Alternate mobile" error={errs.alternate_mobile}>{text("alternate_mobile", { maxLength: 10, onChange: e => set("alternate_mobile")(sanitizeMobileInput(e.target.value)), placeholder: "10 digits (optional)" })}</Field>
              <Field label="Email" error={errs.email}>{text("email", { placeholder: "patient@example.com (optional)" })}</Field>
              <Field label="Blood group">
                <select className="form-input" value={form.blood_group} onChange={e => set("blood_group")(e.target.value)}>
                  <option value="">Not known</option>{BLOOD.map(b => <option key={b} value={b}>{b}</option>)}
                </select>
              </Field>
              <Field label="Address" wide>{text("address_line1", { placeholder: "House / flat, street, area" })}</Field>
              <Field label="City">{text("city")}</Field>
              <Field label="State">{text("state")}</Field>
              <Field label="Pincode">{text("pincode", { maxLength: 10 })}</Field>
              <Field label="Marital status">
                <select className="form-input" value={form.marital_status} onChange={e => set("marital_status")(e.target.value)}>
                  <option value="">Not stated</option>{MARITAL.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </Field>
              <Field label="Nationality">{text("nationality")}</Field>
              <Field label="Occupation">{text("occupation")}</Field>
            </div>

            <Section title="Emergency contact" />
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "18px 16px", alignItems: "start" }}>
              <Field label="Name">{text("emergency_contact_name")}</Field>
              <Field label="Phone" error={errs.emergency_contact_phone}>{text("emergency_contact_phone", { maxLength: 10, onChange: e => set("emergency_contact_phone")(sanitizeMobileInput(e.target.value)) })}</Field>
              <Field label="Relationship">{text("emergency_contact_relation")}</Field>
            </div>

            {error && <div role="alert" style={{ marginTop: 14, color: "var(--color-error)", fontSize: 12.5, fontWeight: 600 }}>{error}</div>}
            <div style={{ position: "sticky", bottom: 0, display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 26, padding: "14px 0 18px", background: "var(--color-surface)", borderTop: "1px solid var(--color-border)" }}>
              <button type="button" className="btn-outline" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving || edits === 0}>
                {saving ? "Saving…" : edits ? `Save ${edits} change${edits > 1 ? "s" : ""}` : "No changes"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
