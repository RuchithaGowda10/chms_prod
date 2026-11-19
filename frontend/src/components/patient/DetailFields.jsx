/** components/patient/DetailFields.jsx
 *  Form pieces shared by the patient's own Personal Details form and the family-member edit form: a titled section, a
 *  chip picker, an input with an icon, and the health / background / address sections (blood group, marital status,
 *  nationality, occupation, alternate mobile, address).
 */
import { useEffect, useRef, useState } from "react";
import { Droplet, Flag, Briefcase, Phone, MapPin, Building2, Map, Hash, Check, Loader2, AlertCircle } from "lucide-react";
import apiClient from "../../services/api.client";
import { calcAge, calcAgeYM } from "../../utils/age";
import API_ENDPOINTS from "../../config/api.config";
import { sanitizeMobileInput } from "../../utils/validation";

export const DETAIL_KEYS = ["blood_group", "marital_status", "nationality", "occupation", "alternate_mobile", "address_line1", "address_line2", "city", "state", "pincode"];
export const EMPTY_DETAILS = Object.fromEntries(DETAIL_KEYS.map(k => [k, ""]));
export const detailsOf = (src) => Object.fromEntries(DETAIL_KEYS.map(k => [k, (src && src[k]) || ""]));
export const ADULT_AGE = 18;
export const MAX_AGE = 130;
/** Under 18: marital status and occupation are not asked. */
export const isMinor = (dob) => { const a = calcAge(dob); return a !== null && a < ADULT_AGE; };
/** What is wrong with a date of birth, or "" when it is fine. */
export function dobProblem(dob) {
  if (!dob) return "";
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return "Enter a valid date.";
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (d > today) return "Date of birth can’t be in the future.";
  if (calcAge(dob) > MAX_AGE) return "Enter a real date of birth (not more than 130 years ago).";
  return "";
}
/** Does the relationship make sense for these two ages? `guardianDob` is the account holder's. "" when it does. */
export function relationshipProblem(rel, dob, guardianDob) {
  const age = calcAge(dob), mine = calcAge(guardianDob);
  if (age == null) return "";
  if (rel === "spouse" && age < ADULT_AGE) return "A spouse has to be 18 or older.";
  if (mine == null) return "";
  if (rel === "child" && mine - age < 12) return "A child has to be at least 12 years younger than you.";
  if (rel === "parent" && age - mine < 12) return "A parent has to be at least 12 years older than you.";
  return "";
}
/** Marital status and occupation do not apply under 18, so they are left empty. */
export const cleanFor = (f) => (isMinor(f.date_of_birth) ? { ...f, marital_status: "", occupation: "" } : f);
const ageText = (dob) => {
  const a = calcAgeYM(dob);
  if (!a) return "";
  if (a.years < 1) return a.months <= 0 ? "Under a month old" : `${a.months} month${a.months === 1 ? "" : "s"} old`;
  return `${a.years} year${a.years === 1 ? "" : "s"} old`;
};

export const INDIA_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka",
  "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu",
  "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
  "Andaman & Nicobar Islands", "Chandigarh", "Dadra & Nagar Haveli and Daman & Diu", "Delhi", "Jammu & Kashmir", "Ladakh", "Lakshadweep", "Puducherry",
];
const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
const MARITAL = ["Single", "Married", "Widowed", "Divorced"];

const label = { display: "block", fontSize: "var(--font-size-sm)", fontWeight: 600, color: "var(--color-text-secondary)", marginBottom: 6 };

/** A titled block of a form, with a round icon, a short hint and its fields in a responsive grid. */
export function FormSection({ icon: Icon, title, hint, children, cols = 220, action }) {
  return (
    <section style={{ margin: "14px 0 0", padding: 16, border: "1px solid var(--color-border-strong, #A3B8AE)", borderRadius: 14, background: "var(--color-surface)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, paddingBottom: 12, marginBottom: 14, borderBottom: "1px solid var(--color-border-strong, #A3B8AE)" }}>
        <span className="icon-chip icon-chip--green" style={{ width: 30, height: 30 }}><Icon size={15} /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: "var(--font-size-md)" }}>{title}</div>
          {hint && <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)" }}>{hint}</div>}
        </div>
        {action}
      </div>
      <div className="fs-grid" style={{ "--fs-min": cols + "px" }}>{children}</div>
    </section>
  );
}

/** One choice out of a few, shown as pills that can be clicked again to clear. */
export function ChipSelect({ label: text, value, options, onChange, span = true }) {
  return (
    <div data-span={span ? "" : undefined}>
      <span style={label} id={`chips-${text}`}>{text}</span>
      <div role="radiogroup" aria-labelledby={`chips-${text}`} style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {options.map(o => {
          const on = value === o.value;
          return (
            <button key={o.value} type="button" role="radio" aria-checked={on} onClick={() => onChange(on ? "" : o.value)} style={{
              padding: "7px 16px", borderRadius: 999, fontSize: "var(--font-size-base)", fontWeight: on ? 700 : 500, cursor: "pointer",
              border: "1.5px solid " + (on ? "var(--color-primary)" : "var(--color-border-strong, #A3B8AE)"),
              background: on ? "var(--color-primary)" : "var(--color-surface)", color: on ? "#fff" : "var(--color-text-secondary)",
              transition: "background 120ms ease, border-color 120ms ease",
            }}>{o.label}</button>
          );
        })}
      </div>
    </div>
  );
}

/** A date-of-birth input that cannot pick a future date, shows the age that results, and says what is wrong. */
export function DobField({ label: text = "Date of birth", value, onChange, icon: Icon, extraError = "" }) {
  const problem = dobProblem(value) || extraError;
  const today = new Date();
  const min = new Date(today.getFullYear() - MAX_AGE, today.getMonth(), today.getDate()).toISOString().slice(0, 10);
  return (
    <div>
      <label style={label}>{text}</label>
      <div style={{ position: "relative" }}>
        {Icon && <Icon size={16} aria-hidden="true" style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-muted)", pointerEvents: "none" }} />}
        <input type="date" required className="profile-edit-input" value={value || ""} onChange={onChange} min={min} max={today.toISOString().slice(0, 10)} aria-invalid={!!problem}
          style={{ width: "100%", boxSizing: "border-box", height: 42, padding: Icon ? "0 12px 0 38px" : "0 12px", borderRadius: 10, background: "var(--color-surface)", fontSize: "var(--font-size-base)",
            border: "1.5px solid " + (problem ? "var(--color-error)" : "var(--color-border-strong, #A3B8AE)") }} />
      </div>
      {(problem || value) && (
        <div role={problem ? "alert" : undefined} style={{ fontSize: "var(--font-size-sm)", marginTop: 6, fontWeight: problem ? 600 : 400, color: problem ? "var(--color-error)" : "var(--color-text-muted)" }}>
          {problem || ageText(value)}
        </div>
      )}
    </div>
  );
}

/** A text input with a small icon inside its left edge. */
export function IconInput({ icon: Icon, label: text, value, onChange, span, ...rest }) {
  return (
    <div data-span={span ? "" : undefined}>
      <label style={label}>{text}</label>
      <div style={{ position: "relative" }}>
        {Icon && <Icon size={16} aria-hidden="true" style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-muted)", pointerEvents: "none" }} />}
        <input className="profile-edit-input" value={value || ""} onChange={onChange}
          style={{ width: "100%", boxSizing: "border-box", height: 42, padding: Icon ? "0 12px 0 38px" : "0 12px", borderRadius: 10, border: "1.5px solid var(--color-border-strong, #A3B8AE)", background: "var(--color-surface)", fontSize: "var(--font-size-base)" }}
          {...rest} />
      </div>
    </div>
  );
}

export default function DetailFields({ form, setForm, minor = false, ownAddress = null }) {
  const set = (k, clean = v => v) => e => setForm(f => ({ ...f, [k]: clean(e.target.value) }));
  const choose = k => v => setForm(f => ({ ...f, [k]: v }));
  return (
    <>
      <FormSection icon={Droplet} title="Health" hint={minor ? "Helps doctors in an emergency" : "Helps doctors in an emergency. Marital status is asked for adults only."} cols={360}>
        <ChipSelect span={minor} label="Blood group" value={form.blood_group} options={BLOOD_GROUPS.map(g => ({ value: g, label: g }))} onChange={choose("blood_group")} />
        {!minor && <ChipSelect span={false} label="Marital status" value={form.marital_status} options={MARITAL.map(m => ({ value: m, label: m }))} onChange={choose("marital_status")} />}
      </FormSection>

      <FormSection icon={Briefcase} title="Background & contact">
        <IconInput icon={Flag} label="Nationality" maxLength={50} value={form.nationality} onChange={set("nationality")} />
        {!minor && <IconInput icon={Briefcase} label="Occupation" maxLength={100} value={form.occupation} onChange={set("occupation")} />}
        <IconInput icon={Phone} label="Alternate mobile" inputMode="numeric" maxLength={10} placeholder="10 digits (optional)" value={form.alternate_mobile} onChange={set("alternate_mobile", sanitizeMobileInput)} />
      </FormSection>

      <AddressSection form={form} setForm={setForm} set={set} ownAddress={ownAddress} />
    </>
  );
}

/** Address: type the pincode and the state and city fill in (still editable). State is a dropdown; city suggests the district and the local areas but takes any text. */
export function AddressSection({ form, setForm, set: setProp, ownAddress = null }) {
  const set = setProp || ((k, clean = v => v) => e => setForm(f => ({ ...f, [k]: clean(e.target.value) })));
  const [status, setStatus] = useState({ kind: "idle", text: "" });
  const [suggest, setSuggest] = useState([]);
  const [areas, setAreas] = useState([]);              // the local areas (post offices) of the pincode, e.g. Electronics City
  const lastPin = useRef(form.pincode || "");
  const seq = useRef(0);
  const formRef = useRef(form);
  formRef.current = form;                              // the latest form, for the lookup that finishes later
  const autoLine2 = useRef("");                      // the area this form put into address line 2 by itself, so a new pincode can replace it

  // Ask the server about one pincode. `apply` = write state and city into the form (the person just typed a new pincode);
  // otherwise only load the suggestions (a saved pincode shown when the form opens must not overwrite what is saved).
  async function lookup(pin, apply) {
    const mine = ++seq.current;
    setStatus({ kind: "loading", text: "Looking up…" });
    try {
      const { data } = await apiClient.get(API_ENDPOINTS.PORTAL.PINCODE(pin));
      if (mine !== seq.current) return;
      const r = data?.data || {};
      if (!r.found) { setSuggest([]); setAreas([]); setStatus({ kind: "missing", text: "We couldn’t find this pincode. Check it, or fill in the city and state yourself." }); return; }
      const found = r.areas || [];
      setAreas(found);
      setSuggest([...(r.districts || []), ...found]);
      // one area for the pincode: put it in address line 2 (if that is empty); several: the person picks below
      if (apply && formRef.current.pincode === pin) {
        const cur = formRef.current;
        const mayFill = !cur.address_line2 || cur.address_line2 === autoLine2.current;   // never overwrite something the person typed
        const next = mayFill ? (found.length === 1 ? found[0] : "") : cur.address_line2;
        if (mayFill) autoLine2.current = next;
        setForm(f => (f.pincode === pin ? { ...f, state: r.state || f.state, city: r.district || f.city, address_line2: next } : f));
      }
      setStatus({ kind: "ok", text: [found.length === 1 ? found[0] : "", r.district, r.state].filter(Boolean).join(", ") });
    } catch {
      if (mine !== seq.current) return;
      setSuggest([]); setAreas([]);
      setStatus({ kind: "error", text: "Couldn’t look this up right now. Please fill in the city and state yourself." });
    }
  }

  // eslint-disable-next-line react-hooks/exhaustive-deps -- look the saved pincode up once, when the form opens
  useEffect(() => { if (/^\d{6}$/.test(form.pincode || "")) lookup(form.pincode, false);   }, []);

  function onPincode(e) {
    const pin = e.target.value.replace(/\D/g, "").slice(0, 6);
    setForm(f => ({ ...f, pincode: pin }));
    if (/^\d{6}$/.test(pin) && pin !== lastPin.current) { lastPin.current = pin; lookup(pin, true); }
    else if (pin.length < 6) { lastPin.current = ""; seq.current++; setAreas([]); setStatus({ kind: "idle", text: "" }); }
  }

  const hasOwn = !!ownAddress && ownAddress.pincode !== undefined && ["address_line1", "address_line2", "city", "state", "pincode"].some(k => ownAddress[k]);
  const states = INDIA_STATES.includes(form.state) || !form.state ? INDIA_STATES : [form.state, ...INDIA_STATES];
  const tone = { ok: "var(--color-success, #1B5E43)", loading: "var(--color-text-muted)", missing: "var(--color-warning, #B07C24)", error: "var(--color-warning, #B07C24)" }[status.kind];
  const StatusIcon = { ok: Check, loading: Loader2, missing: AlertCircle, error: AlertCircle }[status.kind];

  return (
    <FormSection icon={MapPin} title="Address" hint="Type your pincode and the city and state fill in" cols={200} action={hasOwn && (
      <button type="button" className="btn-outline" style={{ fontSize: "var(--font-size-sm)", padding: "6px 14px", flexShrink: 0 }}
        onClick={() => { setForm(f => ({ ...f, ...ownAddress })); setStatus({ kind: "idle", text: "" }); setAreas([]); lastPin.current = ownAddress.pincode || ""; }}>
        Use my address
      </button>
    )}>
      <div>
        <IconInput icon={Hash} label="Pincode" inputMode="numeric" maxLength={6} placeholder="6 digits" value={form.pincode} onChange={onPincode} />
        {status.kind !== "idle" && (
          <div role="status" style={{ display: "flex", gap: 6, alignItems: "flex-start", marginTop: 6, fontSize: "var(--font-size-sm)", color: tone }}>
            <StatusIcon size={14} style={{ flexShrink: 0, marginTop: 2 }} className={status.kind === "loading" ? "spin" : undefined} />
            <span>{status.text}</span>
          </div>
        )}
      </div>
      <div>
        <label style={label}>State</label>
        <div style={{ position: "relative" }}>
          <Map size={16} aria-hidden="true" style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-muted)", pointerEvents: "none" }} />
          <select className="profile-edit-input" value={form.state || ""} onChange={set("state")}
            style={{ width: "100%", boxSizing: "border-box", height: 42, padding: "0 12px 0 38px", borderRadius: 10, border: "1.5px solid var(--color-border-strong, #A3B8AE)", background: "var(--color-surface)", fontSize: "var(--font-size-base)" }}>
            <option value="">Select state</option>
            {states.map(st => <option key={st} value={st}>{st}</option>)}
          </select>
        </div>
      </div>
      <div>
        <IconInput icon={Building2} label="City" maxLength={100} placeholder="City or district" list="city-suggestions" value={form.city} onChange={set("city")} />
        <datalist id="city-suggestions">{[...new Set(suggest)].map(n => <option key={n} value={n} />)}</datalist>
      </div>
      <IconInput icon={MapPin} label="Address line 1" span maxLength={255} placeholder="House or flat number, building name" value={form.address_line1} onChange={set("address_line1")} />
      <IconInput icon={MapPin} label="Address line 2 (optional)" span maxLength={255} placeholder="Street, area, landmark" list="area-suggestions" value={form.address_line2} onChange={set("address_line2")} />
      <datalist id="area-suggestions">{areas.map(n => <option key={n} value={n} />)}</datalist>
    </FormSection>
  );
}
