/** pages/front-desk/ArrivalPage.jsx — one guided flow for a patient walking in: Search → Register → Visit → Bill → Confirm.
 *  The patient, the visit (an appointment with its queue token), the invoice and the payment stay separate records; this page only walks the desk through them.
 *  Progress is kept in the browser tab, so an interrupted arrival can be picked up again. */
import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { formatDate } from "../../utils/dates";
import { useNavigate, useSearchParams } from "react-router-dom";
import PaginationControls from "../../components/common/PaginationControls";
import ServicePicker from "../../components/front-desk/ServicePicker";
import SlotPicker from "../../components/front-desk/SlotPicker";
import EditPatientModal from "../../components/front-desk/EditPatientModal";
import { arrowKeys, submitOnEnter } from "../../utils/keyboard";
import { ARRIVAL_DRAFT_KEY } from "../../utils/arrival";

// The visit (and its queue number) is made only by clicking "Create visit": the Enter key in a field of that form does nothing.
const noEnterSubmit = (e) => { if (e.key === "Enter" && e.target.tagName !== "BUTTON" && e.target.tagName !== "TEXTAREA") e.preventDefault(); };
import { Check, Search, UserRoundPlus, RefreshCw, Printer, Plus, X } from "lucide-react";
import FrontDeskHeader from "../../components/front-desk/FrontDeskHeader";
import ConsentCapture from "../../components/front-desk/ConsentCapture";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import apiClient     from "../../services/api.client";
import { patientApi } from "../../api/patient";
import { billingApi } from "../../api";
import API_ENDPOINTS from "../../config/api.config";
import DpdpRef from "../../components/common/DpdpRef";
import { ROUTES }    from "../../config/routes.config";
import { useAuth }   from "../../hooks/useAuth";
import { useToast }  from "../../hooks/useToast";
import { todayLocal } from "../../utils/dates";
import { sanitizeMobileInput, isValidMobile } from "../../utils/validation";
import { openDataUrlInNewTab } from "../../utils/fileViewer";
import "../../styles/arrival.css";
import PossibleMatches from "../../components/front-desk/PossibleMatches";
import { TRIAGE, ARRIVAL_MODES } from "../../api/ipd";

const STEPS = [
  { key: "search",   label: "Search" },
  { key: "register", label: "Register" },
  { key: "visit",    label: "Visit" },
  { key: "bill",     label: "Bill" },
  { key: "confirm",  label: "Confirm" },
];
const DRAFT_KEY = ARRIVAL_DRAFT_KEY;
const FORM_KEY  = "atomwalk_arrival_register_form";

/** The Gender box only knows "female", "male" and "other"; the network and search results say "F", "M", "O" or "Female". Anything else is left blank. */
function normalizeGender(g) {
  const v = String(g || "").trim().toLowerCase();
  if (!v) return "";
  if (v === "f" || v === "female") return "female";
  if (v === "m" || v === "male") return "male";
  return "other";
}
const RELATIONS = ["Spouse", "Parent", "Child", "Sibling", "Friend", "Other"];

const EMPTY_FORM = {
  full_name: "", mobile: "", date_of_birth: "", gender: "", email: "", address_line1: "", city: "", pincode: "",
  emergency_name: "", emergency_phone: "", emergency_relation: "", relationship: "child",
};

const money = (v) => Number(v || 0).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const rupees = (v) => `₹${money(v)}`;
const initialsOf = (name) => (name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join("").toUpperCase();
const queueLabel = (n) => (n ? `Q-${String(n).padStart(3, "0")}` : "—");
const lineTotal = (it) => (Number(it.quantity) || 0) * (Number(it.unit_price) || 0) * (1 + (Number(it.tax_rate) || 0) / 100);
const fieldMsg = (v) => (Array.isArray(v) ? String(v[0]) : String(v));

function loadJson(key) {
  try { return JSON.parse(sessionStorage.getItem(key) || "null"); } catch { return null; }
}
function saveJson(key, value) {
  try { if (value === null) sessionStorage.removeItem(key); else sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* storage can be blocked */ }
}

function Field({ label, htmlFor, error, hint, children }) {
  return (
    <div>
      <label className="arv-label" htmlFor={htmlFor}>{label}</label>
      {children}
      {error ? <div className="arv-err" role="alert">{error}</div> : hint ? <div className="arv-hint">{hint}</div> : null}
    </div>
  );
}

function Stepper({ current, onGo }) {
  const idx = STEPS.findIndex(s => s.key === current);
  return (
    <ol className="arv-stepper" aria-label="Arrival steps">
      {STEPS.map((s, i) => {
        const state = i === idx ? "current" : i < idx ? "done" : "todo";
        return (
          <li key={s.key} data-state={state}>
            <button type="button" className="arv-step" data-state={state} disabled={state === "current"} aria-current={state === "current" ? "step" : undefined}
              onClick={() => onGo(s.key)}>
              <span className="arv-step-n" aria-hidden="true">{state === "done" ? <Check size={18} strokeWidth={3} /> : i + 1}</span>
              <span className="arv-step-label">{s.label}</span>
              {state === "done" && <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>(done)</span>}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

// ── Step 1: find the patient before creating anyone ─────────────────────────
function SearchStep({ initialQuery, nudge, onSelect, onRegister }) {
  const { toastApiError } = useToast();
  const [q, setQ] = useState(initialQuery || "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);          // null until a search was made
  const [error, setError] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  const seenNudge = useRef(nudge);
  useEffect(() => {          // the step bar was clicked, while on this step, before a number was entered
    if (nudge === seenNudge.current) return;
    seenNudge.current = nudge;
    setError("Enter the patient's 10-digit mobile number first, then search.");
    inputRef.current?.focus();
  }, [nudge]);

  // The search runs by itself shortly after typing stops; Enter or the button only forces it at once.
  const latest = useRef(0);
  const run = useCallback(async (text, explicit = false) => {
    const query = String(text || "").trim();
    if (query.length < 2) { if (explicit) setError("Type at least 2 characters: a mobile number, patient ID or name."); return; }
    setError("");
    const mine = ++latest.current;
    setBusy(true);
    try {
      const { data: res } = await apiClient.get(API_ENDPOINTS.PATIENTS.SEARCH, { params: { q: query } });
      if (mine !== latest.current) return;           // a newer search has started
      setResult({ query, ...(res?.data || {}) });
      setActive(0);
    } catch (err) {
      if (mine === latest.current) toastApiError(err, "Could not search for the patient.");
    } finally {
      if (mine === latest.current) setBusy(false);
    }
  }, [toastApiError]);

  useEffect(() => {
    const t = q.trim();
    if (t.length < 2) { latest.current += 1; setResult(null); setBusy(false); return undefined; }
    const id = setTimeout(() => run(t), 300);
    return () => clearTimeout(id);
  }, [q, run]);

  const digits = (result?.query || "").replace(/\D/g, "");
  const prefillMobile = digits.length >= 10 ? digits.slice(-10) : "";
  const prefillName = /\d/.test(result?.query || "") ? "" : (result?.query || "");
  const matches = result?.results || [];
  const shownMatches = matches.slice(0, 8);
  const choices = shownMatches.length + (result?.network_match ? 1 : 0);
  const fresh = Boolean(result) && result.query === q.trim();          // the results on screen are for what is typed

  // A new patient can only be registered once a mobile number has been entered and searched.
  const register = (extra) => {
    if (!prefillMobile) { setError("Enter the patient's 10-digit mobile number to register a new patient."); inputRef.current?.focus(); return; }
    onRegister({ mobile: prefillMobile, ...extra });
  };
  // Family: the person found may be booking for someone in their family (a child, a parent, a spouse who shares the number).
  const [fam, setFam] = useState(null);                 // { awpid, full_name, members } once opened
  const [famBusy, setFamBusy] = useState(false);
  useEffect(() => { setFam(null); }, [result?.query]);
  const showFamily = Boolean(prefillMobile) && fresh && (Boolean(result?.network_match) || matches.some(m => !m.is_dependent));
  async function openFamily() {
    setFamBusy(true);
    try {
      const { data: res } = await apiClient.get(API_ENDPOINTS.PATIENTS.LOOKUP, { params: { mobile: prefillMobile } });
      const d = res?.data || {};
      if (!d.awpid) { setError("Could not find this person's record to add a family member to."); return; }
      setFam({ awpid: d.awpid, full_name: d.full_name, members: d.family_members || [] });
    } catch (err) { toastApiError(err, "Could not load the family."); } finally { setFamBusy(false); }
  }
  const addFamily = (member) => register({
    guardian_awpid: fam.awpid, guardian_name: fam.full_name, guardian_mobile: prefillMobile, mobile: "",
    relationship: String(member?.relationship || "child").toLowerCase(),
    full_name: member?.full_name || "", date_of_birth: member?.date_of_birth ? String(member.date_of_birth).slice(0, 10) : "", gender: member?.gender || "",
  });
  const choose = (i) => {
    if (i < shownMatches.length) onSelect(shownMatches[i]);
    else if (result?.network_match) register(result.network_match);
  };
  // ↑ ↓ pick a match, Enter selects it. With nothing found, a second Enter starts a new registration.
  function onSearchKey(e) {
    if (e.key === "Escape") { setQ(""); setResult(null); setError(""); return; }
    if (!fresh) return;
    if (choices > 0 && e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(choices - 1, a + 1)); }
    else if (choices > 0 && e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (choices > 0) choose(Math.min(active, choices - 1));
      else register({ full_name: prefillName });
    }
  }

  return (
    <div className="arv-wrap">
      <section className="arv-card" aria-labelledby="arv-search-h">
        <h2 id="arv-search-h">Search patient</h2>
        <p className="arv-sub">Search by mobile number, patient ID or name. Check for an existing record before creating a new one.</p>
        <form className="arv-search-row" style={{ marginTop: 16 }} onSubmit={e => { e.preventDefault(); run(q, true); }}>
          <div className="arv-field">
            <label className="arv-label" htmlFor="arv-q">Search patient</label>
            <input id="arv-q" ref={inputRef} className="arv-input" value={q} onChange={e => { setQ(e.target.value); setError(""); }} placeholder="e.g. 98765 43210, UHID, name or 21-03-1990" onKeyDown={onSearchKey}
              aria-invalid={error ? true : undefined} aria-describedby="arv-q-note" autoComplete="off" />
            <div id="arv-q-note" className={error ? "arv-err" : "arv-hint"} role={error ? "alert" : undefined}>{error || (fresh ? (choices > 0 ? "Press ↑ ↓ to choose, Enter to select." : "Nothing found. Press Enter to register a new patient.") : "Tip: use the mobile number first. Results appear as you type.")}</div>
          </div>
          <button type="submit" className="btn-primary arv-btn" disabled={busy} style={{ display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 22 }}>
            <Search size={15} aria-hidden="true" /> {busy ? "Searching…" : "Search"}
          </button>
          <button type="button" className="btn-outline arv-btn" style={{ marginBottom: 22 }} onClick={() => { setQ(""); setResult(null); setError(""); inputRef.current?.focus(); }}>Clear</button>
        </form>
      </section>

      {result && (
        <section className="arv-card" aria-labelledby="arv-match-h" aria-live="polite">
          <h2 id="arv-match-h">{matches.length ? (matches.length === 1 ? "Possible match" : `${matches.length} possible matches`) : "No patient found here"}</h2>
          <p className="arv-sub">{matches.length ? "Check the details before selecting. Never assume a name or phone match is the same person." : "Nobody at this hospital matches that search."}</p>
          {shownMatches.map((p, i) => (
            <div className="arv-match" key={p.patient_id} data-active={fresh && active === i}>
              <span className="arv-avatar" aria-hidden="true">{initialsOf(p.full_name)}</span>
              <div className="arv-match-main">
                <div className="arv-match-name">{p.full_name}</div>
                <div className="arv-match-meta">{[p.uhid, p.gender, p.date_of_birth ? `Born ${formatDate(p.date_of_birth)}` : "", p.mobile].filter(Boolean).join(" · ")}</div>
                {p.is_dependent && <div className="arv-match-meta">Family member{p.guardian_name ? ` of ${p.guardian_name}` : ""}</div>}
              </div>
              <span className="arv-pill warn">Possible match</span>
              <button type="button" className="btn-primary arv-btn" onClick={() => onSelect(p)}>Select patient</button>
            </div>
          ))}
          {result.truncated && <div className="arv-hint" style={{ marginTop: 10 }}>More people match. Add more of the name or the mobile number to narrow it down.</div>}

          {result.network_match && (
            <div className="arv-match" data-active={fresh && active === shownMatches.length}>
              <span className="arv-avatar" aria-hidden="true">{initialsOf(result.network_match.full_name)}</span>
              <div className="arv-match-main">
                <div className="arv-match-name">{result.network_match.full_name || "Atomwalk patient"}</div>
                <div className="arv-match-meta">Already on the Atomwalk network, not yet registered at this hospital</div>
              </div>
              <span className="arv-pill info">On the network</span>
              <button type="button" className="btn-primary arv-btn" onClick={() => register(result.network_match)}>Register here</button>
            </div>
          )}
        </section>
      )}

      {showFamily && (
        <section className="arv-card" aria-labelledby="arv-fam-h">
          <h2 id="arv-fam-h">Booking for a family member?</h2>
          <p className="arv-sub">A child, parent or spouse can be registered under this number, so they get their own record and ID.</p>
          {!fam ? (
            <button type="button" className="btn-outline arv-btn" onClick={openFamily} disabled={famBusy} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <UserRoundPlus size={16} aria-hidden="true" /> {famBusy ? "Loading…" : "Family members"}
            </button>
          ) : (
            <>
              {fam.members.length === 0 && <div className="arv-hint" style={{ marginBottom: 10 }}>No family members are linked to {fam.full_name} yet.</div>}
              {fam.members.map(m => (
                <div className="arv-match" key={m.awpid}>
                  <span className="arv-avatar" aria-hidden="true">{initialsOf(m.full_name)}</span>
                  <div className="arv-match-main">
                    <div className="arv-match-name">{m.full_name}</div>
                    <div className="arv-match-meta" style={{ textTransform: "capitalize" }}>{[m.relationship, m.date_of_birth ? `Born ${formatDate(m.date_of_birth)}` : ""].filter(Boolean).join(" · ")}</div>
                  </div>
                  {m.already_registered_here ? (
                    <button type="button" className="btn-primary arv-btn" onClick={() => setQ(m.full_name)}>Already here: find</button>
                  ) : (
                    <button type="button" className="btn-primary arv-btn" onClick={() => addFamily(m)}>Register here</button>
                  )}
                </div>
              ))}
              <button type="button" className="btn-outline arv-btn" onClick={() => addFamily(null)} style={{ marginTop: 10, display: "inline-flex", alignItems: "center", gap: 6 }}>
                <UserRoundPlus size={16} aria-hidden="true" /> Add a new family member
              </button>
            </>
          )}
        </section>
      )}

      {result && (
        <section className="arv-card" aria-labelledby="arv-new-h" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 14, flexWrap: "wrap" }}>
          <div>
            <h2 id="arv-new-h">{matches.length ? "Different person?" : "No match found?"}</h2>
            <p className="arv-sub">Create a new patient only after checking the possible matches above.</p>
          </div>
          <button type="button" className="btn-primary arv-btn" onClick={() => register({ full_name: prefillName })} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <UserRoundPlus size={16} aria-hidden="true" /> Register new patient
          </button>
        </section>
      )}
    </div>
  );
}

// ── Step 2: the permanent patient profile ───────────────────────────────────
function RegisterStep({ prefill, onRegistered, onBackToSearch, onOpenExisting }) {
  const { user } = useAuth();
  const { toastSuccess, toastApiError } = useToast();
  // Registering a family member: the person is registered under the guardian's record and number, with their own name, date of birth and ID
  const [dep] = useState(() => (prefill?.guardian_awpid ? { awpid: prefill.guardian_awpid, name: prefill.guardian_name || "", mobile: prefill.guardian_mobile || "" } : null));
  const [form, setForm] = useState(() => {
    const f = { ...EMPTY_FORM, ...(loadJson(FORM_KEY) || {}), ...Object.fromEntries(Object.entries(prefill || {}).filter(([k, v]) => k in EMPTY_FORM && v)) };
    return { ...f, gender: normalizeGender(f.gender), ...(prefill?.guardian_awpid ? { mobile: "" } : {}) };    // a saved draft or a search result may carry "F" instead of "female"
  });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [branchId, setBranchId] = useState(user?.branch_id || "");
  const [lookup, setLookup] = useState(null);
  const [lookingUp, setLookingUp] = useState(false);
  // How the guardian is confirmed before a child is linked to them (DPDP Act section 9(1)): a code emailed to them, or the desk confirming they are here
  const [gp, setGp] = useState({ method: "", code: "", sentTo: "", sending: false });
  const firstRef = useRef(null);
  useEffect(() => { firstRef.current?.focus(); }, []);
  useEffect(() => { saveJson(FORM_KEY, form); }, [form]);                      // progress is saved as the desk types

  useEffect(() => {
    if (branchId) return;
    apiClient.get(API_ENDPOINTS.ORG.BRANCHES).then(r => { const l = r.data?.data || r.data || []; if (l[0]?.branch_id) setBranchId(l[0].branch_id); }).catch(() => {});
  }, [branchId]);

  // The same mobile number may already belong to someone: check it as soon as it is complete, so no duplicate is created.
  useEffect(() => {
    const digits = form.mobile.replace(/\D/g, "");
    if (digits.length < 10) { setLookup(null); return undefined; }
    setLookingUp(true);
    const t = setTimeout(() => {
      apiClient.get(API_ENDPOINTS.PATIENTS.LOOKUP, { params: { mobile: form.mobile } })
        .then(({ data: res }) => setLookup(res?.data || null)).catch(() => setLookup(null)).finally(() => setLookingUp(false));
    }, 350);
    return () => clearTimeout(t);
  }, [form.mobile]);

  const set = (k) => (e) => {
    const v = ["mobile", "emergency_phone"].includes(k) ? sanitizeMobileInput(e.target.value) : e.target.value;
    setForm(f => ({ ...f, [k]: v }));
    setErrors(er => ({ ...er, [k]: undefined }));
  };

  const alreadyHere = Boolean(lookup?.already_registered_here);
  const onNetwork = Boolean(lookup?.exists_in_network && !lookup?.already_registered_here);

  // A person already on the network: fill in what the network knows (name, date of birth, gender) so the desk only confirms it, never re-types it
  useEffect(() => {
    if (!onNetwork) return;
    setForm(f => ({
      ...f,
      full_name: f.full_name || lookup.full_name || "",
      date_of_birth: f.date_of_birth || (lookup.date_of_birth ? String(lookup.date_of_birth).slice(0, 10) : ""),
      gender: normalizeGender(f.gender) || normalizeGender(lookup.gender),
      email: f.email || lookup.email || "",
    }));
  }, [onNetwork, lookup]);

  function validate() {
    const er = {};
    if (!form.full_name.trim()) er.full_name = "Enter the patient's full name.";
    if (dep) {
      if (!form.relationship) er.relationship = "Choose how they are related.";
      if (gp.method === "code" ? gp.code.trim().length < 4 : gp.method !== "in_person") er.guardian = gp.method === "code" ? "Enter the code the guardian received." : "Confirm the guardian first.";
    }
    else if (!form.mobile.trim()) er.mobile = "Enter the mobile number.";
    else if (!isValidMobile(form.mobile)) er.mobile = "Enter a valid 10-digit mobile number.";
    if (!form.date_of_birth) er.date_of_birth = "Enter the date of birth.";
    if (!form.gender) er.gender = "Choose the gender.";
    if (form.emergency_phone && !isValidMobile(form.emergency_phone)) er.emergency_phone = "Enter a valid 10-digit mobile number.";
    setErrors(er);
    const first = Object.keys(er)[0];
    if (first) document.getElementById(`arv-${first}`)?.focus();
    return !first;
  }

  async function submit(e) {
    e.preventDefault();
    if (saving || alreadyHere || !validate()) return;
    setSaving(true);
    try {
      const { data: envelope } = await apiClient.post(API_ENDPOINTS.PATIENTS.REGISTER, {
        ...form, full_name: form.full_name.trim(), blood_group: "", marital_status: "", nationality: "Indian", occupation: "", alternate_mobile: "", state: "",
        branch_id: branchId, referring_doctor: "",
        ...(dep
          ? { mobile: "", is_dependent: true, guardian_awpid: dep.awpid, guardian_name: dep.name, guardian_mobile: dep.mobile, relationship: form.relationship || "child",
              guardian_proof: gp.method === "code" ? { method: "code", code: gp.code.trim() } : { method: "in_person" } }
          : { is_dependent: false, guardian_awpid: "", guardian_name: "", guardian_mobile: "", relationship: "child" }),
      });
      const patient = envelope?.data;
      saveJson(FORM_KEY, null);
      toastSuccess("Patient registered.");
      onRegistered({ ...patient, patient_id: patient.patient_id, is_new: true });
    } catch (err) {
      if (err?.errors) setErrors(Object.fromEntries(Object.entries(err.errors).map(([k, v]) => [k, fieldMsg(v)])));
      toastApiError(err, "Registration failed.");
    } finally {
      setSaving(false);
    }
  }

  const err = (k) => ({ "aria-invalid": errors[k] ? true : undefined });

  async function sendGuardianCode() {
    setGp((g) => ({ ...g, sending: true }));
    try {
      const { data: res } = await apiClient.post(API_ENDPOINTS.PATIENTS.GUARDIAN_CODE, { guardian_awpid: dep.awpid });
      setGp((g) => ({ ...g, sentTo: res?.data?.sent_to || "the guardian's email" }));
      toastSuccess("Code sent to the guardian.");
    } catch (e) { toastApiError(e, "Could not send the code."); }
    finally { setGp((g) => ({ ...g, sending: false })); }
  }

  return (
    <form className="arv-wrap" onSubmit={submit} onKeyDown={submitOnEnter} noValidate>
      {dep ? (
        <div className="arv-note info" style={{ marginTop: 0 }}>Adding a family member of <b>{dep.name || "this patient"}</b>{dep.mobile ? ` (${dep.mobile})` : ""}. They get their own record and ID, linked to this number. <button type="button" className="arv-link" style={{ color: "inherit" }} onClick={onBackToSearch}>Back to search</button></div>
      ) : (
        <div className="arv-note info" style={{ marginTop: 0 }}>Not sure this patient is new? <button type="button" className="arv-link" style={{ color: "inherit" }} onClick={onBackToSearch}>Search first</button> to avoid a duplicate record. The mobile number is also checked as you type.</div>
      )}
      {dep && (
        <section className="arv-card" aria-labelledby="arv-guard-h">
          <h2 id="arv-guard-h">Confirm the guardian <DpdpRef s="9(1)" /></h2>
          <p className="arv-sub">A family member is linked to {dep.name || "this patient"} only once the guardian is confirmed. Choose one way.</p>
          <div role="radiogroup" aria-label="How the guardian is confirmed" style={{ display: "grid", gap: 10 }}>
            <label style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer" }}>
              <input type="radio" name="gp" checked={gp.method === "code"} onChange={() => setGp((g) => ({ ...g, method: "code" }))} style={{ marginTop: 3 }} />
              <span><b>Send a code to the guardian&apos;s email</b><br /><span style={{ color: "var(--color-text-muted)" }}>They read it out or type it here. Use this when the guardian is not at the desk.</span></span>
            </label>
            {gp.method === "code" && (
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginLeft: 26 }}>
                <button type="button" className="btn-outline" onClick={sendGuardianCode} disabled={gp.sending}>{gp.sentTo ? "Send again" : "Send code"}</button>
                {gp.sentTo && <span style={{ color: "var(--color-text-muted)" }}>Sent to {gp.sentTo}.</span>}
                <input className="arv-input" style={{ maxWidth: 160 }} inputMode="numeric" placeholder="Code" aria-label="Code the guardian received" value={gp.code}
                  onChange={(e) => { setGp((g) => ({ ...g, code: e.target.value.replace(/\D/g, "").slice(0, 8) })); setErrors((x) => ({ ...x, guardian: undefined })); }} />
              </div>
            )}
            <label style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer" }}>
              <input type="radio" name="gp" checked={gp.method === "in_person"} onChange={() => { setGp((g) => ({ ...g, method: "in_person" })); setErrors((x) => ({ ...x, guardian: undefined })); }} style={{ marginTop: 3 }} />
              <span><b>The guardian is here and I have checked who they are</b><br /><span style={{ color: "var(--color-text-muted)" }}>This is recorded against your name.</span></span>
            </label>
          </div>
          {errors.guardian && <div role="alert" style={{ color: "var(--color-danger)", marginTop: 8 }}>{errors.guardian}</div>}
        </section>
      )}
      <section className="arv-card" aria-labelledby="arv-reg-h">
        <h2 id="arv-reg-h">{dep ? "Family member's information" : "Basic patient information"}</h2>
        <p className="arv-sub">Fields marked * are required. Progress is saved as you type.</p>

        <div className="arv-grid cols-2">
          <Field label="Full name *" htmlFor="arv-full_name" error={errors.full_name}>
            <input id="arv-full_name" ref={firstRef} className="arv-input" value={form.full_name} onChange={set("full_name")} autoComplete="off" {...err("full_name")} />
          </Field>
          {dep ? (
            <Field label={`Relationship to ${dep.name || "the patient"} *`} htmlFor="arv-relationship" error={errors.relationship}>
              <select id="arv-relationship" className="arv-select" value={form.relationship || "child"} onChange={set("relationship")} {...err("relationship")}>
                {RELATIONS.map(r => <option key={r} value={r.toLowerCase()}>{r}</option>)}
              </select>
            </Field>
          ) : (
            <Field label="Mobile number *" htmlFor="arv-mobile" error={errors.mobile} hint={lookingUp ? "Checking for an existing patient…" : ""}>
              <input id="arv-mobile" className="arv-input" inputMode="numeric" value={form.mobile} onChange={set("mobile")} placeholder="10 digits" {...err("mobile")} />
            </Field>
          )}
        </div>

        {alreadyHere && (
          <div className="arv-note warn" role="alert">
            A patient with this number is already registered here{lookup.full_name ? `: ${lookup.full_name}` : ""}.{" "}
            <button type="button" className="arv-link" style={{ color: "inherit" }} onClick={() => onOpenExisting(form.mobile)}>Find that patient</button>
            {" "}If this is a family member who shares the number, use <a href={ROUTES.FRONT_DESK.REGISTER_PATIENT} style={{ color: "inherit", fontWeight: 700 }}>Register patient</a> and add them as a dependent.
          </div>
        )}
        {onNetwork && (
          <div className="arv-note info">This number is already on the Atomwalk network{lookup.full_name ? ` (${lookup.full_name})` : ""}. Check the details with the patient, then continue. They will be registered at this hospital.</div>
        )}

        <div className="arv-grid cols-3">
          <Field label="Date of birth *" htmlFor="arv-date_of_birth" error={errors.date_of_birth}>
            <input id="arv-date_of_birth" type="date" className="arv-input" value={form.date_of_birth} max={todayLocal()} onChange={set("date_of_birth")} {...err("date_of_birth")} />
          </Field>
          <Field label="Gender *" htmlFor="arv-gender" error={errors.gender}>
            <select id="arv-gender" className="arv-select" value={form.gender} onChange={set("gender")} {...err("gender")}>
              <option value="">Select</option><option value="female">Female</option><option value="male">Male</option><option value="other">Other</option>
            </select>
          </Field>
          <Field label="Email address" htmlFor="arv-email" error={errors.email}>
            <input id="arv-email" type="email" className="arv-input" value={form.email} onChange={set("email")} placeholder="optional" {...err("email")} />
          </Field>
        </div>

        {/* A patient already on the network has an address on file; the desk does not ask for it again */}
        {!onNetwork && <>
          <div className="arv-sec-title">Address</div>
          <div className="arv-grid cols-3" style={{ marginTop: 10 }}>
            <div style={{ gridColumn: "span 1" }}>
              <Field label="Address" htmlFor="arv-address_line1" error={errors.address_line1}>
                <input id="arv-address_line1" className="arv-input" value={form.address_line1} onChange={set("address_line1")} placeholder="Flat / street, locality" />
              </Field>
            </div>
            <Field label="City" htmlFor="arv-city" error={errors.city}><input id="arv-city" className="arv-input" value={form.city} onChange={set("city")} /></Field>
            <Field label="PIN code" htmlFor="arv-pincode" error={errors.pincode}><input id="arv-pincode" className="arv-input" inputMode="numeric" maxLength={6} value={form.pincode} onChange={set("pincode")} /></Field>
          </div>
        </>}

        <div className="arv-sec-title">Emergency contact (optional)</div>
        <div className="arv-grid cols-3" style={{ marginTop: 10 }}>
          <Field label="Contact name" htmlFor="arv-emergency_name"><input id="arv-emergency_name" className="arv-input" value={form.emergency_name} onChange={set("emergency_name")} /></Field>
          <Field label="Phone number" htmlFor="arv-emergency_phone" error={errors.emergency_phone}><input id="arv-emergency_phone" className="arv-input" inputMode="numeric" value={form.emergency_phone} onChange={set("emergency_phone")} {...err("emergency_phone")} /></Field>
          <Field label="Relationship" htmlFor="arv-emergency_relation">
            <select id="arv-emergency_relation" className="arv-select" value={form.emergency_relation} onChange={set("emergency_relation")}>
              <option value="">Select relationship</option>{RELATIONS.map(r => <option key={r} value={r.toLowerCase()}>{r}</option>)}
            </select>
          </Field>
        </div>

        <div className="arv-note ok">The patient ID is generated when you save. No visit or invoice is created at this step.</div>
      </section>

      <PossibleMatches fullName={form.full_name} dateOfBirth={form.date_of_birth} gender={form.gender} useLabel="Find this patient"
        onUse={m => onOpenExisting(m.uhid)} />

      <div className="arv-actions">
        <button type="button" className="btn-outline arv-btn" onClick={onBackToSearch}>Back to search</button>
        <button type="button" className="btn-outline arv-btn" onClick={() => { saveJson(FORM_KEY, form); }} aria-describedby="arv-draft-note">Save draft</button>
        <button type="submit" className="btn-primary arv-btn" disabled={saving || alreadyHere}>{saving ? "Saving…" : "Save & create visit"}</button>
      </div>
      <div id="arv-draft-note" className="arv-hint" style={{ textAlign: "right", marginTop: -8 }}>A draft is kept on this computer until the patient is registered.</div>
    </form>
  );
}

// ── Step 3: the visit (an appointment with its queue token) ─────────────────
function VisitStep({ patient, appointment, isNew, onCreated, onContinue }) {
  const { user } = useAuth();
  const { toastApiError } = useToast();
  const [specialisations, setSpecialisations] = useState([]);
  const [types, setTypes] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [slots, setSlots] = useState([]);
  const [searchParams] = useSearchParams();
  const [f, setF] = useState({ department: "", doctor: "", type: searchParams.get("type") === "emergency" ? "emergency" : "opd", slot: "", reason: "", date: todayLocal(), triage: "", arrival: "walk_in", mlc: false });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const today = todayLocal();
  const doctorRef = useRef(null);
  useEffect(() => { if (!appointment) doctorRef.current?.focus(); }, [appointment]);

  useEffect(() => {
    apiClient.get(API_ENDPOINTS.ORG.DOCTOR_SPECIALISATIONS).then(r => setSpecialisations(r.data?.data || r.data || [])).catch(() => {});
    apiClient.get(API_ENDPOINTS.OPD.APPOINTMENT_TYPES).then(r => { const l = (r.data?.data || []).filter(t => t.is_active); setTypes(l); }).catch(() => {});
  }, []);
  useEffect(() => {
    apiClient.get(API_ENDPOINTS.ORG.DOCTORS, { params: f.department ? { specialisation: f.department } : {} })
      .then(r => setDoctors(r.data?.data || r.data || [])).catch(() => setDoctors([]));
  }, [f.department]);
  useEffect(() => {
    setSlots([]);
    if (!f.doctor || !user?.hospital_id) return;
    patientApi.listSlots(user.hospital_id, f.doctor, f.date, { fresh: true })
      .then(rows => setSlots(rows.filter(s => !s.past))).catch(() => setSlots([]));
  }, [f.doctor, f.date, user]);

  const set = (k) => (e) => { setF(x => ({ ...x, [k]: e.target.value, ...(k === "department" ? { doctor: "", slot: "" } : {}), ...(k === "doctor" || k === "date" ? { slot: "" } : {}) })); setErrors(er => ({ ...er, [k]: undefined })); };
  const doctorName = (d) => `${d.first_name || ""} ${d.last_name || ""}`.trim() || d.full_name || d.email;
  const chosen = doctors.find(d => String(d.staff_user_id) === String(f.doctor));
  const emergency = f.type === "emergency";

  async function create(e, skipBilling = false) {
    e.preventDefault();
    if (saving) return;
    const er = {};
    if (!f.doctor) er.doctor = "Choose the doctor.";
    if (slots.length > 0 && !f.slot) er.slot = "Choose a time slot.";
    setErrors(er);
    if (Object.keys(er).length) { document.getElementById(`arv-v-${Object.keys(er)[0]}`)?.focus?.(); return; }
    setSaving(true);
    try {
      const { data: res } = await apiClient.post(API_ENDPOINTS.OPD.APPOINTMENTS, {
        patient_id: patient.patient_id, doctor_id: f.doctor, appointment_type: f.type, scheduled_date: f.date,
        ...(f.slot ? { scheduled_time: f.slot } : {}), chief_complaint: f.reason.trim(),
        ...(emergency ? { intake: { ...(f.triage ? { triage: f.triage } : {}), arrival: { mode: f.arrival }, ...(f.mlc ? { mlc: { brought_by: "" } } : {}) } } : {}),
      });
      const a = res?.data || res;
      onCreated({ ...a, doctor_name: a.doctor_name || (chosen ? doctorName(chosen) : ""), department: a.department_name || f.department || chosen?.doctor_profile?.specialisation || "", type: f.type, reason: f.reason.trim(), scheduled_date: f.date }, skipBilling === true);
    } catch (err) {
      toastApiError(err, "Could not create the visit.");
    } finally {
      setSaving(false);
    }
  }

  const patientCard = (
    <section className="arv-card" aria-labelledby="arv-pt-h">
      <h2 id="arv-pt-h">Patient selected</h2>
      <p className="arv-sub">{[patient.full_name, patient.uhid, patient.mobile].filter(Boolean).join(" · ")}</p>
      <div style={{ marginTop: 10 }}><span className={`arv-pill ${isNew ? "info" : "ok"}`}>{isNew ? "New patient" : "Returning patient"}</span></div>
    </section>
  );

  if (appointment) {
    return (
      <div className="arv-wrap">
        {patientCard}
        <section className="arv-card">
          <h2>Visit created</h2>
          <p className="arv-sub">{appointment.doctor_name ? `Dr. ${appointment.doctor_name.replace(/^Dr\.?\s+/i, "")}` : "Doctor assigned"}{appointment.department ? ` · ${appointment.department}` : ""} · Queue {queueLabel(appointment.token_number)}</p>
          <div className="arv-note ok">This visit already exists, so going back does not create it again.</div>
        </section>
        <div className="arv-actions"><button type="button" className="btn-primary arv-btn" onClick={onContinue}>Continue to billing</button></div>
      </div>
    );
  }

  return (
    <form className="arv-wrap" onSubmit={create} onKeyDown={noEnterSubmit} noValidate>
      {patientCard}
      <section className="arv-card" aria-labelledby="arv-visit-h">
        <h2 id="arv-visit-h">Visit details</h2>
        <p className="arv-sub">Choose the department and doctor for this visit. The patient's profile stays unchanged.</p>
        <div className="arv-grid cols-2">
          <Field label="Department" htmlFor="arv-v-department">
            <select id="arv-v-department" className="arv-select" value={f.department} onChange={set("department")}>
              <option value="">All departments</option>{specialisations.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </Field>
          <Field label="Doctor *" htmlFor="arv-v-doctor" error={errors.doctor}>
            <select id="arv-v-doctor" ref={doctorRef} className="arv-select" value={f.doctor} onChange={set("doctor")} aria-invalid={errors.doctor ? true : undefined}>
              <option value="">Select doctor</option>
              {doctors.map(d => <option key={d.staff_user_id} value={d.staff_user_id}>Dr. {doctorName(d).replace(/^Dr\.?\s+/i, "")}{d.doctor_profile?.specialisation ? ` · ${d.doctor_profile.specialisation}` : ""}</option>)}
            </select>
          </Field>
        </div>
        <div className="arv-grid cols-3">
          <Field label="Visit type" htmlFor="arv-v-type">
            <select id="arv-v-type" className="arv-select" value={f.type} onChange={set("type")}>
              {(types.length ? types : [{ value: "opd", name: "OPD" }]).map(t => <option key={t.value} value={t.value}>{t.name}</option>)}
            </select>
          </Field>
          <Field label="Visit date" htmlFor="arv-v-date" hint={f.date === today ? "Today: a walk-in, joins the queue now." : "A later date: the patient checks in on the day."}>
            <input id="arv-v-date" type="date" className="arv-input" value={f.date} min={today} onChange={e => e.target.value && set("date")(e)} />
          </Field>
        </div>
        {emergency && (
          <div className="arv-grid cols-3">
            <Field label="Triage category" htmlFor="arv-v-triage" hint="Red cases are prioritised in the physician's queue.">
              <select id="arv-v-triage" className="arv-select" value={f.triage} onChange={set("triage")}>
                <option value="">Not triaged</option>
                {Object.entries(TRIAGE).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
              </select>
            </Field>
            <Field label="Mode of arrival" htmlFor="arv-v-arrival">
              <select id="arv-v-arrival" className="arv-select" value={f.arrival} onChange={set("arrival")}>
                {Object.entries(ARRIVAL_MODES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </Field>
            <Field label="Medico-legal case" htmlFor="arv-v-mlc" hint="An MLC number is issued.">
              <label><input id="arv-v-mlc" type="checkbox" checked={f.mlc} onChange={e => setF(x => ({ ...x, mlc: e.target.checked }))} /> MLC</label>
            </Field>
          </div>
        )}
        {slots.length > 0 && <SlotPicker slots={slots} value={f.slot} error={errors.slot} onChange={(t) => { setF(x => ({ ...x, slot: t })); setErrors(er => ({ ...er, slot: undefined })); if (t) setTimeout(() => document.getElementById("arv-v-reason")?.focus(), 0); }} />}
        <div style={{ marginTop: 16 }}>
          <Field label="Reason for visit" htmlFor="arv-v-reason">
            <textarea id="arv-v-reason" className="arv-textarea" value={f.reason} onChange={set("reason")} placeholder="Brief reason for visit (optional)." maxLength={500} />
          </Field>
        </div>
        <div className={`arv-note ${emergency ? "bad" : "warn"}`}>
          {emergency ? "Emergency: create the visit now. You can skip billing and collect payment afterwards." : f.date === today ? "The queue number is assigned only when you click Create visit." : "This books the visit for a later date. You can still bill and collect payment now."}
        </div>
      </section>
      <div className="arv-actions">
        {emergency && <button type="button" className="btn-outline arv-btn" disabled={saving} onClick={(e) => create(e, true)}>Create visit, bill later</button>}
        <button type="submit" className="btn-primary arv-btn" disabled={saving}>{saving ? "Creating…" : "Create visit"}</button>
      </div>
    </form>
  );
}

// ── Step 4: the bill and the payment ────────────────────────────────────────
const calc = (it) => {
  const base = (Number(it.quantity) || 0) * (Number(it.unit_price) || 0);
  const rate = Number(it.tax_rate) || 0;
  const tax = Math.round(base * rate) / 100;
  return { base, rate, tax, total: base + tax };
};

function BillStep({ patient, appointment, invoice, onInvoice, onPaid, onSkip }) {
  const { toastSuccess, toastApiError } = useToast();
  const [loading, setLoading] = useState(true);
  const [lines, setLines] = useState([]);
  const [feeCheck, setFeeCheck] = useState(null);
  const [modes, setModes] = useState([]);
  const [services, setServices] = useState([]);
  const [add, setAdd] = useState({ quantity: 1 });
  const [mode, setMode] = useState("single");
  const [rows, setRows] = useState([{ mode: "", amount: "", ref: "" }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [inv, setInv] = useState(invoice);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [invoiceEmailMode, setInvoiceEmailMode] = useState("off");
  const [sendEmail, setSendEmail] = useState(false);
  const addRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const existing = await apiClient.get(API_ENDPOINTS.BILLING.INVOICES, { params: { appointment_id: appointment.appointment_id } });
      const bill = (existing.data?.data?.results || []).find(b => b.status !== "cancelled");
      if (bill) { setInv(bill); onInvoice(bill); setLines([]); setFeeCheck(null); }
      else {
        const [consult, fee] = await Promise.all([
          apiClient.get(API_ENDPOINTS.BILLING.CONSULTATION_CHARGE, { params: { appointment_id: appointment.appointment_id } }).then(r => r.data?.data).catch(() => null),
          apiClient.get(API_ENDPOINTS.BILLING.REGISTRATION_FEE, { params: { patient_id: patient.patient_id } }).then(r => r.data?.data).catch(() => null),
        ]);
        const next = [];
        if (fee?.pending) next.push({ key: "fee", auto: true, service: fee.service, description: fee.description, quantity: 1, unit_price: fee.unit_price, tax_rate: fee.tax_rate, note: "Charged once, on the first bill" });
        if (consult) next.push({ key: "consult", auto: true, service: null, description: `${consult.description}${consult.doctor_name ? ` — Dr. ${consult.doctor_name.replace(/^Dr\.?\s+/i, "")}` : ""}`, quantity: 1, unit_price: consult.unit_price, tax_rate: consult.tax_rate, note: consult.note });
        setLines(l => [...next, ...l.filter(x => !x.auto)]);
        setFeeCheck(fee || { pending: false });
      }
    } finally {
      setLoading(false);
    }
  }, [appointment.appointment_id, patient.patient_id, onInvoice]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    apiClient.get(API_ENDPOINTS.BILLING.PAYMENT_MODES).then(r => {
      const l = (r.data?.data || []).filter(m => m.is_active);
      setModes(l);
      setRows(rs => rs.map(x => ({ ...x, mode: x.mode || l[0]?.name || "" })));
    }).catch(() => {});
    apiClient.get(API_ENDPOINTS.BILLING.SERVICES).then(r => setServices((r.data?.data || []).filter(s => s.is_active !== false && !(s.package_uses > 0) && !s.is_registration_fee))).catch(() => {});
    apiClient.get(API_ENDPOINTS.ORG.EMAIL_SETTINGS)
      .then(r => { const m = r.data?.data?.invoice_email_mode || "off"; setInvoiceEmailMode(m); setSendEmail(m === "automatic"); })
      .catch(() => {});
  }, []);

  // What is on the bill, line by line.
  const shown = useMemo(() => (inv ? (inv.items || []).map(it => ({ ...it, ...calc(it), total: Number(it.total) })) : lines.map(it => ({ ...it, ...calc(it) }))), [inv, lines]);
  const subtotal = shown.reduce((s, it) => s + it.base, 0);
  const tax = inv ? Number(inv.tax_amount || 0) : shown.reduce((s, it) => s + it.tax, 0);
  const total = inv ? Number(inv.total_amount) : subtotal + tax;
  const paidSoFar = inv ? Number(inv.paid_amount || 0) : 0;
  const due = Math.max(0, total - paidSoFar);
  const received = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const remaining = Math.max(0, due - received);
  const canPay = due > 0.004;
  const empty = shown.length === 0;
  const totalPages = Math.max(1, Math.ceil(shown.length / pageSize));
  const current = Math.min(page, totalPages);
  const pageRows = shown.slice((current - 1) * pageSize, current * pageSize);
  const pagination = { total_pages: totalPages, has_next: current < totalPages, has_previous: current > 1, total_count: shown.length };

  useEffect(() => {      // a single payment follows the amount due until the desk types something else
    setRows(rs => (rs.length === 1 && !rs[0].touched ? [{ ...rs[0], amount: due > 0 ? due.toFixed(2) : "" }] : rs));
  }, [due]);

  const setRow = (i, patch) => setRows(rs => rs.map((r, idx) => (idx === i ? { ...r, ...patch, touched: true } : r)));

  // Split payment = pay part now (one or more methods) and leave the rest due, to be paid later at the desk.
  function startSplit() {
    const first = rows[0] || { mode: modes[0]?.name || "", ref: "" };
    setRows([{ mode: first.mode, ref: first.ref || "", amount: "", touched: true }]);
    setMode("split");
    setTimeout(() => document.getElementById("arv-amt-0")?.focus(), 0);
  }
  function endSplit() {
    setRows([{ mode: rows[0]?.mode || modes[0]?.name || "", amount: due > 0 ? due.toFixed(2) : "", ref: rows[0]?.ref || "" }]);
    setMode("single");
  }

  // Services the desk adds: before the invoice exists they join the preview; afterwards they are added to the saved bill.
  async function addService(svc) {
    if (!svc) return;
    const quantity = Math.max(1, Number(add.quantity) || 1);
    setError("");
    if (!inv) {
      setLines(l => (l.some(x => !x.auto && x.service === svc.billing_service_id)
        ? l.map(x => (!x.auto && x.service === svc.billing_service_id ? { ...x, quantity: Math.min(99, Number(x.quantity) + quantity) } : x))
        : [...l, { key: `svc-${Date.now()}`, service: svc.billing_service_id, description: svc.name, quantity, unit_price: svc.unit_price, tax_rate: svc.tax_rate }]));
    } else {
      setBusy(true);
      try {
        await apiClient.post(API_ENDPOINTS.BILLING.INVOICE_ITEMS(inv.invoice_id), { service: svc.billing_service_id, quantity });
        const { data: fresh } = await apiClient.get(API_ENDPOINTS.BILLING.INVOICE(inv.invoice_id));
        setInv(fresh?.data || inv); onInvoice(fresh?.data || inv);
      } catch (err) { toastApiError(err, "Could not add the service."); }
      finally { setBusy(false); }
    }
    setAdd({ quantity: 1 });
    setTimeout(() => addRef.current?.focus(), 0);
  }

  async function ensureInvoice() {
    if (inv) return inv;
    const items = lines.map(l => ({ service: l.service || null, description: l.description, quantity: Number(l.quantity) || 1, unit_price: Number(l.unit_price), tax_rate: Number(l.tax_rate) || 0 }));
    const { data: res } = await apiClient.post(API_ENDPOINTS.BILLING.INVOICES, { appointment_id: appointment.appointment_id, items });
    const created = res?.data || res;
    setInv(created); onInvoice(created);
    return created;
  }

  async function saveInvoice() {
    setBusy(true); setError("");
    try { const bill = await ensureInvoice(); toastSuccess("Invoice saved. Payment is still pending."); onPaid(bill); }
    catch (err) { setError(err?.message || "Could not create the invoice."); toastApiError(err, "Could not create the invoice."); load(); }
    finally { setBusy(false); }
  }

  async function confirmPayment() {
    setError("");
    const used = rows.filter(r => Number(r.amount) > 0);
    if (!used.length) { setError("Enter the amount received, or save the invoice to pay later."); return; }
    if (used.some(r => !r.mode)) { setError("Choose how the patient paid."); return; }
    if (received - due > 0.004) { setError(`The amount received (${rupees(received)}) is more than the amount due (${rupees(due)}).`); return; }
    setBusy(true);
    let bill = null;
    try {
      bill = await ensureInvoice();
      for (const r of used) {
        await billingApi.recordPayment({ invoice: bill.invoice_id, amount: Number(r.amount), payment_mode: r.mode, transaction_ref: r.ref.trim() });
      }
      const { data: fresh } = await apiClient.get(API_ENDPOINTS.BILLING.INVOICE(bill.invoice_id));
      toastSuccess("Payment recorded.");
      // Automatic mode is already handled server-side, unconditionally, the moment payment is recorded — this
      // explicit call is only for on_demand (the desk's own checkbox), and only once per bill either way.
      if (invoiceEmailMode === "on_demand" && sendEmail) {
        apiClient.post(API_ENDPOINTS.BILLING.INVOICE_EMAIL(bill.invoice_id)).catch(err => toastApiError(err, "Saved, but queuing the invoice email failed."));
      }
      onPaid(fresh?.data || bill);
    } catch (err) {
      setError(err?.message || "The payment could not be recorded.");
      toastApiError(err, "The payment could not be recorded.");
      if (bill) { try { const { data: fresh } = await apiClient.get(API_ENDPOINTS.BILLING.INVOICE(bill.invoice_id)); setInv(fresh?.data || bill); onInvoice(fresh?.data || bill); } catch { /* keep what we have */ } }
    } finally {
      setBusy(false);
    }
  }

  // Once the bill is on screen the amount box has the focus, so Enter is all it takes to confirm.
  useEffect(() => { if (!loading) document.getElementById("arv-amt-0")?.focus(); }, [loading]);

  if (loading) return <div className="arv-card" aria-busy="true">Loading the bill…</div>;

  const onEnter = (action) => (e) => { if (e.key === "Enter") { e.preventDefault(); action(); } };
  const canAdd = services.length > 0 && !(inv && due < 0.004 && paidSoFar > 0);
  const feeText = feeCheck?.pending ? "First eligible bill: not charged before, so the fee is added above."
    : feeCheck?.service ? "Already charged on an earlier bill, so it is not added again."
    : feeCheck ? "No registration fee is set up. A hospital admin can mark a price-list service as the registration fee in Billing Setup." : "";

  return (
    <div className="arv-wrap">
      <div className="arv-split">
        <section className="arv-card" aria-labelledby="arv-items-h">
          <h2 id="arv-items-h">Invoice items</h2>
          <p className="arv-sub">Charges come from the hospital's price list.{inv?.invoice_number ? ` Invoice ${inv.invoice_number}.` : ""}</p>

          {canAdd && (
            <div className="arv-addrow">
              <div style={{ flex: "1 1 260px", minWidth: 0 }}>
                <ServicePicker services={services} inputRef={addRef} disabled={busy} onPick={addService} />
              </div>
              <div style={{ width: 84 }}>
                <label className="arv-label" htmlFor="arv-add-qty">Qty</label>
                <input id="arv-add-qty" className="arv-input" type="number" min="1" max="99" value={add.quantity} onChange={e => setAdd(a => ({ ...a, quantity: e.target.value }))} />
              </div>
            </div>
          )}

          <div style={{ overflowX: "auto" }}>
            <table className="arv-table">
              <thead><tr><th scope="col">Service</th><th scope="col" className="num">Qty</th><th scope="col" className="num">Price</th><th scope="col" className="num">Tax</th><th scope="col" className="num">Amount</th><th scope="col"><span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>Remove</span></th></tr></thead>
              <tbody>
                {empty && <tr><td colSpan={6} style={{ color: "var(--color-text-muted)" }}>Nothing to bill yet. Add a service below.</td></tr>}
                {pageRows.map((it, i) => (
                  <tr key={it.line_id ?? it.key ?? i}>
                    <td><b>{it.description}</b>{it.note && <div className="arv-hint">{it.note}</div>}</td>
                    <td className="num">{!inv && !it.auto
                      ? <input className="arv-qty" type="number" min="1" max="99" aria-label={`Quantity of ${it.description}`} value={it.quantity} onChange={e => setLines(l => l.map(x => (x.key === it.key ? { ...x, quantity: Math.max(1, Math.min(99, Number(e.target.value) || 1)) } : x)))} />
                      : it.quantity}</td>
                    <td className="num">{rupees(it.unit_price)}</td>
                    <td className="num">{it.rate > 0 ? <>{it.rate}%<div className="arv-hint" style={{ marginTop: 0 }}>{rupees(it.tax)}</div></> : <span style={{ color: "var(--color-text-muted)" }}>None</span>}</td>
                    <td className="num"><b>{rupees(it.total)}</b></td>
                    <td>{!inv && !it.auto && <button type="button" className="arv-iconbtn" aria-label={`Remove ${it.description}`} onClick={() => setLines(l => l.filter(x => x.key !== it.key))}><X size={14} aria-hidden="true" /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {shown.length > 5 && (
            <PaginationControls pagination={pagination} page={current} pageSize={pageSize} pageSizeOptions={[5, 10, 25]} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
          )}

          <div className="arv-calc" aria-label="How the total is worked out">
            <div className="arv-sumrow"><span>Subtotal</span><span>{rupees(subtotal)}</span></div>
            <div className="arv-sumrow"><span>Tax</span><span>{rupees(tax)}</span></div>
            <div className="arv-total"><span>TOTAL BILL</span><strong>{rupees(total)}</strong></div>
            {paidSoFar > 0 && <div className="arv-sumrow"><span>Already received</span><span>− {rupees(paidSoFar)}</span></div>}
            {paidSoFar > 0 && <div className="arv-sumrow" style={{ fontWeight: 700, color: "var(--color-text)" }}><span>Amount due</span><span>{rupees(due)}</span></div>}
          </div>

          {feeText && (
            <div className="arv-note info" style={{ marginTop: 16 }}>
              <b>Registration fee check</b>
              <div style={{ fontWeight: 500, marginTop: 2 }}>{feeText}</div>
            </div>
          )}
        </section>

        <section className="arv-card" aria-labelledby="arv-pay-h">
          <h2 id="arv-pay-h">Collect payment</h2>
          <p className="arv-sub">{inv?.invoice_number ? `Invoice: ${inv.invoice_number}` : "The invoice is created when you confirm."}</p>
          <div className="arv-label" style={{ marginTop: 16 }}>Amount due</div>
          <div className="arv-due">{rupees(due)}</div>

          {invoiceEmailMode !== "off" && (
            <label className="arv-note info" style={{ display: "flex", alignItems: "center", gap: 10, cursor: invoiceEmailMode === "automatic" ? "default" : "pointer" }}>
              <input type="checkbox" checked={sendEmail} disabled={invoiceEmailMode === "automatic"} onChange={e => setSendEmail(e.target.checked)} style={{ width: 17, height: 17, flexShrink: 0 }} />
              Send invoice to the patient by email{invoiceEmailMode === "automatic" ? " — sent automatically" : ""}
            </label>
          )}

          {canPay ? (
            <>
              <div className="arv-seg" role="group" aria-label="How the patient pays" onKeyDown={arrowKeys("button", true)}>
                <button type="button" aria-pressed={mode === "single"} onClick={() => mode === "split" && endSplit()}>Single payment</button>
                <button type="button" aria-pressed={mode === "split"} onClick={() => mode === "single" && startSplit()}>Split payment</button>
              </div>
              <div className="arv-hint" style={{ marginTop: 8 }}>{mode === "single" ? "Pay the amount due now. Lower the amount to leave the rest for later." : "Pay part now, by one or more methods. The rest stays due and can be paid later at the front desk."}</div>

              {mode === "single" ? (
                <>
                  <div className="arv-label" style={{ marginTop: 16 }}>Payment method</div>
                  <div className="arv-methods" role="group" aria-label="Payment method" onKeyDown={arrowKeys(".arv-method", true)}>
                    {modes.map(m => <button key={m.list_item_id} type="button" className="arv-method" aria-pressed={rows[0]?.mode === m.name} onClick={() => setRow(0, { mode: m.name })}>{m.name}</button>)}
                  </div>
                  <div className="arv-pay-row">
                    <Field label="Amount received" htmlFor="arv-amt-0"><input id="arv-amt-0" className="arv-input" type="number" min="0" step="0.01" inputMode="decimal" value={rows[0]?.amount || ""} onChange={e => setRow(0, { amount: e.target.value })} onKeyDown={onEnter(confirmPayment)} /></Field>
                    <Field label="Transaction Reference" htmlFor="arv-ref-0"><input id="arv-ref-0" className="arv-input" value={rows[0]?.ref || ""} onChange={e => setRow(0, { ref: e.target.value })} onKeyDown={onEnter(confirmPayment)} placeholder={rows[0]?.mode && rows[0].mode.toLowerCase() !== "cash" ? "UPI / card reference" : "optional"} /></Field>
                  </div>
                </>
              ) : (
                <div style={{ marginTop: 14 }}>
                  {rows.map((r, i) => (
                    <div className="arv-prow" key={i}>
                      <div className="arv-prow-n" aria-hidden="true">{i + 1}</div>
                      <div>
                        <label className="arv-label" htmlFor={`arv-m-${i}`}>Method</label>
                        <select id={`arv-m-${i}`} className="arv-select" value={r.mode} onChange={e => setRow(i, { mode: e.target.value })}>{modes.map(m => <option key={m.list_item_id} value={m.name}>{m.name}</option>)}</select>
                      </div>
                      <div>
                        <label className="arv-label" htmlFor={`arv-amt-${i}`}>{rows.length > 1 ? "Pay now" : "Amount to pay now"}</label>
                        <input id={`arv-amt-${i}`} className="arv-input" type="number" min="0" step="0.01" inputMode="decimal" value={r.amount} onChange={e => setRow(i, { amount: e.target.value })} onKeyDown={onEnter(confirmPayment)} />
                      </div>
                      <div>
                        <label className="arv-label" htmlFor={`arv-ref-${i}`}>Reference</label>
                        <input id={`arv-ref-${i}`} className="arv-input" value={r.ref} onChange={e => setRow(i, { ref: e.target.value })} onKeyDown={onEnter(confirmPayment)} placeholder={r.mode && r.mode.toLowerCase() !== "cash" ? "UPI / card ref" : "optional"} />
                      </div>
                      <button type="button" className="arv-iconbtn" aria-label={`Remove payment ${i + 1}`} disabled={rows.length <= 1} onClick={() => setRows(rs => rs.filter((_, idx) => idx !== i))}><X size={15} aria-hidden="true" /></button>
                    </div>
                  ))}
                  {rows.length < 4 && <button type="button" className="arv-link" style={{ marginTop: 4 }} onClick={() => setRows(rs => [...rs, { mode: modes[0]?.name || "", amount: "", ref: "", touched: true }])}>+ Add another method</button>}
                  <div className="arv-later" data-empty={remaining < 0.004}>
                    <div>
                      <b>{remaining < 0.004 ? "Nothing left to pay later" : "Balance to pay later"}</b>
                      {remaining >= 0.004 && <div className="arv-hint" style={{ marginTop: 2 }}>It stays due on the invoice. The patient can pay it at the front desk any time.</div>}
                    </div>
                    <strong>{rupees(remaining)}</strong>
                  </div>
                </div>
              )}

              {mode === "split" && rows.some(r => Number(r.amount) > 0) && (
                <div className="arv-hint" style={{ marginTop: 10, color: "var(--color-text)" }}>
                  <b>Will be recorded:</b> {rows.filter(r => Number(r.amount) > 0).map(r => `${r.mode} ${rupees(r.amount)}`).join(" + ")}
                </div>
              )}
              <div className="arv-tally" style={mode === "split" && received - due <= 0.004 ? { display: "none" } : undefined} data-state={received - due > 0.004 ? "over" : remaining < 0.004 ? "full" : "part"} role="status">
                <span>Received <b>{rupees(received)}</b> of <b>{rupees(due)}</b></span>
                <span>{received - due > 0.004 ? `${rupees(received - due)} too much` : remaining < 0.004 ? "Fully paid" : `${rupees(remaining)} will stay due`}</span>
              </div>
            </>
          ) : (
            <div className="arv-note ok">{empty ? "Nothing to pay yet." : "Nothing left to pay on this invoice."}</div>
          )}
          {error && <div className="arv-note bad" role="alert">{error}</div>}
          <div className="arv-hint" style={{ marginTop: 12 }}>The invoice is marked paid only after the payment is recorded.</div>
        </section>
      </div>

      <div className="arv-actions">
        <button type="button" className="arv-link" onClick={onSkip} style={{ alignSelf: "center", marginRight: "auto" }}>Skip billing for now</button>
        {canPay && <button type="button" className="btn-outline arv-btn" onClick={saveInvoice} disabled={busy || empty}>Save invoice, pay later</button>}
        {canPay
          ? <button type="button" className="btn-primary arv-btn" onClick={confirmPayment} disabled={busy || empty}>{busy ? "Working…" : received > 0.004 ? `Confirm ${rupees(received)} payment` : "Confirm payment"}</button>
          : <button type="button" className="btn-primary arv-btn" onClick={() => onPaid(inv)} disabled={!inv}>Continue</button>}
      </div>
    </div>
  );
}

// ── Step 5: confirmation and the queue slip ─────────────────────────────────
function ConfirmStep({ patient, appointment, invoice, onFinish, onAnother }) {
  const { toastApiError } = useToast();
  const [pdfBusy, setPdfBusy] = useState(false);
  const finishRef = useRef(null);
  useEffect(() => { finishRef.current?.focus(); }, []);
  const later = Boolean(appointment.scheduled_date && appointment.scheduled_date !== todayLocal());
  const total = Number(invoice?.total_amount || 0), paid = Number(invoice?.paid_amount || 0), balance = Math.max(0, total - paid);
  const payment = !invoice ? { cls: "warn", label: "Billing skipped" } : balance < 0.004 ? { cls: "ok", label: "Payment received" } : paid > 0 ? { cls: "warn", label: `Part paid, ${rupees(balance)} due` } : { cls: "warn", label: "Payment pending" };

  async function print() {
    if (!invoice) return;
    const win = window.open("", "_blank");
    setPdfBusy(true);
    try {
      const res = await apiClient.get(API_ENDPOINTS.BILLING.INVOICE_PDF(invoice.invoice_id));
      const data = res.data?.data || res.data;
      if (data?.file_data) openDataUrlInNewTab(win, data.file_data); else if (win) win.close();
    } catch (err) { toastApiError(err, "Could not generate the receipt."); if (win) win.close(); }
    finally { setPdfBusy(false); }
  }

  return (
    <div className="arv-wrap">
      <section className="arv-card" aria-live="polite">
        <div className="arv-done">
          <span className="arv-check" aria-hidden="true"><Check size={30} /></span>
          <div>
            <h2 style={{ fontSize: 20 }}>Patient successfully checked in</h2>
            <p className="arv-sub">{[patient.full_name, patient.uhid].filter(Boolean).join(" · ")}</p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
              <span className="arv-pill ok">{later ? `Visit booked for ${formatDate(appointment.scheduled_date)}` : "Visit created"}</span>
              <span className={`arv-pill ${payment.cls}`}>{payment.label}</span>
              <span className="arv-pill info">{later ? "Check in on the day" : "Waiting for vitals"}</span>
            </div>
          </div>
        </div>
      </section>
      <div className="arv-split" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.2fr)" }}>
        <section className="arv-card" aria-labelledby="arv-q-h">
          <h2 id="arv-q-h">Queue assignment</h2>
          <p className="arv-sub">Give the patient this queue slip.</p>
          <div className="arv-label" style={{ marginTop: 16 }}>Queue number</div>
          <div className="arv-token">{queueLabel(appointment.token_number)}</div>
          <div style={{ fontWeight: 700, fontSize: 16 }}>{appointment.doctor_name ? `Dr. ${appointment.doctor_name.replace(/^Dr\.?\s+/i, "")}` : "Doctor assigned"}</div>
          <div className="arv-sub">{[appointment.department, appointment.room_name].filter(Boolean).join(" · ")}</div>
          <div className="arv-hint" style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--color-border)" }}>{later ? `Please come on ${appointment.scheduled_date} and check in at the front desk.` : "Please wait in the OPD waiting area."}</div>
        </section>
        <section className="arv-card" aria-labelledby="arv-sum-h">
          <h2 id="arv-sum-h">Visit summary</h2>
          <p className="arv-sub">A single view of what has been completed.</p>
          <div className="arv-kv" style={{ marginTop: 10 }}>
            <div>Patient ID</div><div>{patient.uhid || "—"}</div>
            <div>Visit ID</div><div>{String(appointment.appointment_id || "").slice(0, 8).toUpperCase() || "—"}</div>
            <div>Invoice</div><div>{invoice?.invoice_number || "Not billed yet"}</div>
            <div>Total bill</div><div>{invoice ? rupees(total) : "—"}</div>
            <div>Payment received</div><div>{invoice ? rupees(paid) : "—"}</div>
            <div>Balance</div><div>{invoice ? rupees(balance) : "—"}</div>
            <div>Next step</div><div>{later ? "Check in on the day" : "Nurse vitals"}</div>
          </div>
        </section>
      </div>
      {invoice && (
        <section className="arv-card" aria-labelledby="arv-bill-h">
          <h2 id="arv-bill-h">Bill details</h2>
          <p className="arv-sub">Invoice {invoice.invoice_number}</p>
          <div style={{ overflowX: "auto" }}>
            <table className="arv-table">
              <thead><tr><th scope="col">Service</th><th scope="col" className="num">Qty</th><th scope="col" className="num">Price</th><th scope="col" className="num">Tax</th><th scope="col" className="num">Amount</th></tr></thead>
              <tbody>
                {(invoice.items || []).map((it, i) => {
                  const c = calc(it);
                  return (
                    <tr key={it.line_id ?? i}>
                      <td><b>{it.description}</b></td><td className="num">{it.quantity}</td><td className="num">{rupees(it.unit_price)}</td>
                      <td className="num">{c.rate > 0 ? <>{c.rate}%<div className="arv-hint" style={{ marginTop: 0 }}>{rupees(c.tax)}</div></> : <span style={{ color: "var(--color-text-muted)" }}>None</span>}</td>
                      <td className="num"><b>{rupees(it.total)}</b></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div style={{ maxWidth: 380, marginLeft: "auto", marginTop: 8 }}>
            <div className="arv-sumrow"><span>Subtotal</span><span>{rupees(Number(invoice.subtotal))}</span></div>
            <div className="arv-sumrow"><span>Tax</span><span>{rupees(Number(invoice.tax_amount))}</span></div>
            <div className="arv-total"><span>TOTAL BILL</span><strong>{rupees(total)}</strong></div>
            {(invoice.payments || []).map(pm => (
              <div className="arv-sumrow" key={pm.payment_id}>
                <span>Received · {pm.payment_mode}{pm.transaction_ref ? ` (${pm.transaction_ref})` : ""}</span>
                <span>− {rupees(pm.amount)}</span>
              </div>
            ))}
            <div className="arv-sumrow" style={{ fontWeight: 700, color: "var(--color-text)", borderTop: "1px solid var(--color-border)", marginTop: 4 }}>
              <span>{balance > 0.004 ? "Balance due" : "Balance"}</span><span>{rupees(balance)}</span>
            </div>
          </div>
        </section>
      )}

      <div className="arv-actions">
        <button type="button" className="btn-outline arv-btn" onClick={onAnother}>Start another arrival</button>
        {invoice && <button type="button" className="btn-outline arv-btn" onClick={print} disabled={pdfBusy} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Printer size={15} aria-hidden="true" /> {pdfBusy ? "Preparing…" : "Print receipt"}</button>}
        <button type="button" ref={finishRef} className="btn-primary arv-btn" onClick={onFinish}>Finish</button>
      </div>
    </div>
  );
}

// ── The page ────────────────────────────────────────────────────────────────
const TITLES = {
  search:   ["Patient arrival", "Find an existing patient before creating a new record."],
  register: ["Patient registration", "Create the permanent patient profile. Visit and billing are separate steps."],
  visit:    ["Create visit", "Link this arrival to a new visit. The patient profile remains unchanged."],
  bill:     ["Billing & payment", "Review charges, confirm the invoice, then record the payment."],
  confirm:  ["Arrival confirmed", "The patient is registered and the visit is ready for the next clinical step."],
};

export default function ArrivalPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [flow, setFlow] = useState(() => loadJson(DRAFT_KEY) || { step: "search", patient: null, isNew: false, appointment: null, invoice: null, prefill: null, reached: 0 });
  const resumed = useRef(Boolean(loadJson(DRAFT_KEY)?.patient));
  const [searchSeed, setSearchSeed] = useState(() => params.get("q") || "");
  useEffect(() => { saveJson(DRAFT_KEY, flow); }, [flow]);
  useEffect(() => { if (params.get("q")) setParams({}, { replace: true }); }, [params, setParams]);

  const idx = STEPS.findIndex(s => s.key === flow.step);
  const [notice, setNotice] = useState("");
  const [nudge, setNudge] = useState(0);
  useEffect(() => { if (!notice) return undefined; const t = setTimeout(() => setNotice(""), 5000); return () => clearTimeout(t); }, [notice]);
  const [editOpen, setEditOpen] = useState(false);

  // Before a visit is made, the patient must have answered the hospital's consent form. A patient who already has it on file goes straight on;
  // a new patient, or one who never answered (or whose form has since changed), answers it now, on their own phone or a tablet.
  const [consentDone, setConsentDone] = useState(null);          // the patient id whose consent has been dealt with
  const [consentFor, setConsentFor] = useState(null);            // the patient shown in the consent window
  const patientId = flow.patient?.patient_id;
  useEffect(() => {
    if (flow.step !== "visit" || !patientId || consentDone === patientId) return undefined;
    let live = true;
    apiClient.get(API_ENDPOINTS.CONSENT.PATIENT(patientId))
      .then((res) => {
        if (!live) return;
        const status = res?.data?.data ?? res?.data;
        if (status?.complete && !status?.outdated) setConsentDone(patientId);
        else setConsentFor(flow.patient);
      })
      .catch(() => { if (live) setConsentDone(patientId); });        // a consent form that cannot be read must not stop the desk
    return () => { live = false; };
  }, [flow.step, patientId, consentDone]);                // eslint-disable-line react-hooks/exhaustive-deps
  const closeConsent = () => { setConsentDone(patientId); setConsentFor(null); };

  const go = useCallback((step, patch = {}) => setFlow(f => ({ ...f, ...patch, step, reached: Math.max(f.reached || 0, STEPS.findIndex(s => s.key === step)) })), []);
  // Clicking a step in the bar: allowed whenever what that step needs exists; otherwise say what is missing instead of doing nothing.
  const goTo = (key) => {
    setNotice("");
    if (key === "search") return go("search");
    if (key === "register") {
      if (flow.patient || flow.prefill) return go("register", flow.patient ? {} : { prefill: flow.prefill });
      setNudge(n => n + 1);                       // no number searched yet: point at the search box
      if (flow.step !== "search") go("search");
      return setNotice("Enter the patient's mobile number and search first. Register a new patient only if nobody matches.");
    }
    if (key === "visit") return flow.patient ? go("visit") : setNotice("Choose a patient first: search for them, or register a new patient.");
    if (key === "bill") return flow.appointment ? go("bill") : setNotice(flow.patient ? "Create the visit first." : "Choose a patient and create the visit first.");
    if (key === "confirm") return flow.appointment && (flow.reached || 0) >= 4 ? go("confirm") : setNotice("Finish billing first, or choose “Skip billing for now”.");
    return undefined;
  };
  const reset = () => { saveJson(DRAFT_KEY, null); saveJson(FORM_KEY, null); resumed.current = false; setFlow({ step: "search", patient: null, isNew: false, appointment: null, invoice: null, prefill: null, reached: 0 }); };
  const onInvoice = useCallback((invoice) => setFlow(f => ({ ...f, invoice })), []);

  const [title, subtitle] = TITLES[flow.step];

  return (
    <AppShell>
      <PageShell title="">
        <FrontDeskHeader
          title={title}
          subtitle={subtitle}
          actions={flow.patient && flow.step !== "confirm" ? (
            <button type="button" className="btn-outline" onClick={reset} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5 }}><RefreshCw size={13} aria-hidden="true" /> Start over</button>
          ) : null} />

        <div className="arv-wrap">
          <Stepper current={flow.step} onGo={goTo} />
          {notice && <div className="arv-note warn" role="status" style={{ marginTop: 0 }}>{notice}</div>}
          {resumed.current && flow.patient && flow.step !== "confirm" && (
            <div className="arv-note info" role="status">Continuing the arrival of {flow.patient.full_name}. Use “Start over” to begin with another patient.</div>
          )}

          {flow.step === "search" && (
            <SearchStep key={searchSeed} initialQuery={searchSeed} nudge={nudge}
              onSelect={(p) => go("visit", { patient: p, isNew: false, appointment: null, invoice: null })}
              onRegister={(prefill) => go("register", { prefill, patient: null, isNew: false, appointment: null, invoice: null })} />
          )}
          {flow.step === "register" && (
            flow.patient ? (
              <div className="arv-wrap">
                <section className="arv-card"><h2>{flow.patient.is_new ? "Patient registered" : "Existing patient"}</h2><p className="arv-sub">{[flow.patient.full_name, flow.patient.uhid, flow.patient.mobile].filter(Boolean).join(" · ")}</p>
                  <div className="arv-note ok">{flow.patient.is_new ? "This profile is saved, so it is not created twice." : "This patient is already registered here, so no registration is needed."}</div></section>
                <div className="arv-actions">
                  <button type="button" className="btn-outline arv-btn" onClick={() => go("search")}>Search for a different patient</button>
                  {flow.patient.patient_id && <button type="button" className="btn-outline arv-btn" onClick={() => setEditOpen(true)}>Edit details</button>}
                  <button type="button" className="btn-primary arv-btn" onClick={() => go("visit")}>Continue to visit</button>
                </div>
                {editOpen && <EditPatientModal patientId={flow.patient.patient_id} onClose={() => setEditOpen(false)}
                  onSaved={(u) => go("register", { patient: { ...flow.patient, full_name: u.full_name ?? flow.patient.full_name, mobile: u.mobile ?? flow.patient.mobile } })} />}
              </div>
            ) : (
              <RegisterStep prefill={flow.prefill} onBackToSearch={() => go("search")}
                onOpenExisting={(mobile) => { setSearchSeed(mobile); go("search"); }}
                onRegistered={(p) => go("visit", { patient: p, isNew: true, appointment: null, invoice: null })} />
            )
          )}
          {consentFor && flow.step === "visit" && (
            <ConsentCapture patient={consentFor} onDone={closeConsent} onSkip={closeConsent}
              onCancel={() => { setConsentFor(null); go("search"); }} />
          )}
          {flow.step === "visit" && flow.patient && (
            <VisitStep patient={flow.patient} isNew={flow.isNew} appointment={flow.appointment}
              onCreated={(a, skipBilling) => go(skipBilling ? "confirm" : "bill", { appointment: a })} onContinue={() => go("bill")} />
          )}
          {flow.step === "bill" && flow.patient && flow.appointment && (
            <BillStep patient={flow.patient} appointment={flow.appointment} invoice={flow.invoice} onInvoice={onInvoice} onPaid={(inv) => go("confirm", { invoice: inv })} onSkip={() => go("confirm")} />
          )}
          {flow.step === "confirm" && flow.patient && flow.appointment && (
            <ConfirmStep patient={flow.patient} appointment={flow.appointment} invoice={flow.invoice}
              onFinish={() => { reset(); navigate(ROUTES.FRONT_DESK.DASHBOARD); }} onAnother={reset} />
          )}
        </div>
      </PageShell>
    </AppShell>
  );
}
