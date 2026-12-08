/** pages/ipd/StayDetails.jsx — what else is known of a stay (ipd.details): medico-legal details with the MLC number, police custody, attendants
 *  with passes, an emergency consent exception, care level and isolation, maternity, the planned date and a missing guardian. The front desk
 *  and the ward edit it; a recorded consent exception is never rewritten. Also: holding a free bed for a requested stay. */
import { useEffect, useState } from "react";
import { BedDouble } from "lucide-react";
import { Dialog, Field, Section } from "../../components/common/Dialog";
import { useToast } from "../../hooks/useToast";
import { ipdApi, fmtDateTime } from "../../api/ipd";
import { phoneError } from "../../components/front-desk/PatientPicker";

const CARE = { WD: "Ward", HD: "High dependency", IC: "ICU", NI: "Neonatal ICU" };
const ISOLATION = { airborne: "Airborne", droplet: "Droplet", contact: "Contact", protective: "Protective (reverse)" };

const blank = (d) => ({
  planned_date: d.planned_date || "", care_level: d.care_level || "", isolation: d.isolation || "", guardian_missing: !!d.guardian_missing,
  mlc: { police_station: "", informed_at: "", informed_by: "", officer_name: "", officer_badge: "", injuries: "", brought_by: "", ...(d.mlc || {}) },
  custody: { in_custody: false, police_station: "", officer_name: "", officer_phone: "", case_number: "", notes: "", ...(d.custody || {}) },
  maternity: { lmp: "", edd: "", gravida: "", para: "", living: "", abortions: "", blood_group: "", high_risk: false, notes: "", ...(d.maternity || {}) },
  attendants: d.attendants || [],
  consent_exception: { reason: "", decided_by: "" },
});
const isoLocal = (iso) => (iso ? iso.slice(0, 16) : "");

export function DetailsTab({ stay, canEdit, onSaved }) {
  const { toastSuccess, toastApiError } = useToast();
  const d = stay.details || {};
  const [f, setF] = useState(() => blank(d));
  const [isMlc, setIsMlc] = useState(!!stay.is_mlc);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setF(blank(stay.details || {})); setIsMlc(!!stay.is_mlc); }, [stay]);
  const set = (k, v) => setF(x => ({ ...x, [k]: v }));
  const sub = (sec, k, v) => setF(x => ({ ...x, [sec]: { ...x[sec], [k]: v } }));
  const ro = !canEdit;
  const dirty = JSON.stringify(f) !== JSON.stringify(blank(d)) || isMlc !== !!stay.is_mlc;
  const errs = {
    custody_station: f.custody.in_custody && !f.custody.police_station.trim() ? "Give the police station." : "",
    officer_phone: f.custody.in_custody ? phoneError(f.custody.officer_phone) : "",
    attendants: f.attendants.map(a => phoneError(a.phone)),
  };
  const hasErr = !!(errs.custody_station || errs.officer_phone || errs.attendants.some(Boolean));
  const showMaternity = ["F", "Female"].includes(stay.patient?.gender) || !!d.maternity;

  async function save() {
    setBusy(true);
    const body = {
      is_mlc: isMlc, planned_date: f.planned_date || null, care_level: f.care_level || null, isolation: f.isolation || null, guardian_missing: f.guardian_missing,
      mlc: isMlc ? { ...f.mlc, informed_at: f.mlc.informed_at ? new Date(f.mlc.informed_at).toISOString() : null } : null,
      custody: f.custody.in_custody ? f.custody : null,
      maternity: Object.entries(f.maternity).some(([k, v]) => k !== "high_risk" && v) || f.maternity.high_risk ? f.maternity : null,
      attendants: f.attendants.filter(a => (a.name || "").trim()),
      ...(!d.consent_exception && f.consent_exception.reason.trim() ? { consent_exception: f.consent_exception } : {}),
    };
    try { const r = await ipdApi.saveDetails(stay.admission_id, body); toastSuccess(r.message || "Details saved."); onSaved?.(); }
    catch (e) { toastApiError(e, "Unable to save the details."); }
    finally { setBusy(false); }
  }

  return (
    <div className="card" style={{ display: "grid", gap: 4 }}>
      {d.ask && <p className="ipd-muted">Admission requested by {d.ask.asked_by} on {fmtDateTime(d.ask.at)}{d.ask.note ? `: ${d.ask.note}` : ""}</p>}
      {d.triage && <p className="ipd-muted">Triage: {{ R: "Red", A: "Amber", G: "Green" }[d.triage]}{d.triaged_by ? ` (by ${d.triaged_by})` : ""}</p>}
      {d.arrival?.mode && <p className="ipd-muted">Mode of arrival: {d.arrival.mode.replace("_", " ")}{d.arrival.brought_by_name ? `; accompanied by ${d.arrival.brought_by_name}` : ""}{d.arrival.brought_by_phone ? ` (${d.arrival.brought_by_phone})` : ""}</p>}
      <Section title="Care">
        <Field label="Planned admission date"><input type="date" disabled={ro} value={f.planned_date} onChange={e => set("planned_date", e.target.value)} /></Field>
        <Field label="Care level"><select disabled={ro} value={f.care_level} onChange={e => set("care_level", e.target.value)}><option value="">Not set</option>{Object.entries(CARE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Isolation"><select disabled={ro} value={f.isolation} onChange={e => set("isolation", e.target.value)}><option value="">None</option>{Object.entries(ISOLATION).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Guardian"><label><input type="checkbox" disabled={ro} checked={f.guardian_missing} onChange={e => set("guardian_missing", e.target.checked)} /> Guardian not present</label></Field>
      </Section>
      <Section title="Medico-legal case" hint={d.mlc?.number ? `MLC number ${d.mlc.number}` : "An MLC number is issued on saving."}>
        <Field label="Medico-legal"><label><input type="checkbox" disabled={ro} checked={isMlc} onChange={e => setIsMlc(e.target.checked)} /> Medico-legal case</label></Field>
        {isMlc && <>
          <Field label="Police station"><input disabled={ro} value={f.mlc.police_station} onChange={e => sub("mlc", "police_station", e.target.value)} /></Field>
          <Field label="Police intimated at"><input type="datetime-local" disabled={ro} value={isoLocal(f.mlc.informed_at)} onChange={e => sub("mlc", "informed_at", e.target.value)} /></Field>
          <Field label="Intimated by"><input disabled={ro} value={f.mlc.informed_by} onChange={e => sub("mlc", "informed_by", e.target.value)} /></Field>
          <Field label="Officer"><input disabled={ro} value={f.mlc.officer_name} onChange={e => sub("mlc", "officer_name", e.target.value)} /></Field>
          <Field label="Badge number"><input disabled={ro} value={f.mlc.officer_badge} onChange={e => sub("mlc", "officer_badge", e.target.value)} /></Field>
          <Field label="Brought by"><input disabled={ro} value={f.mlc.brought_by} onChange={e => sub("mlc", "brought_by", e.target.value)} /></Field>
          <Field label="Injuries" wide><textarea disabled={ro} value={f.mlc.injuries} onChange={e => sub("mlc", "injuries", e.target.value)} /></Field>
        </>}
      </Section>
      <Section title="Police custody">
        <Field label="In custody"><label><input type="checkbox" disabled={ro} checked={!!f.custody.in_custody} onChange={e => sub("custody", "in_custody", e.target.checked)} /> Patient in police custody</label></Field>
        {f.custody.in_custody && <>
          <Field label="Police station" required error={errs.custody_station}><input disabled={ro} value={f.custody.police_station} onChange={e => sub("custody", "police_station", e.target.value)} /></Field>
          <Field label="Escorting officer"><input disabled={ro} value={f.custody.officer_name} onChange={e => sub("custody", "officer_name", e.target.value)} /></Field>
          <Field label="Officer's phone" error={errs.officer_phone}><input disabled={ro} inputMode="numeric" maxLength={10} value={f.custody.officer_phone} onChange={e => sub("custody", "officer_phone", e.target.value)} /></Field>
          <Field label="Case number"><input disabled={ro} value={f.custody.case_number} onChange={e => sub("custody", "case_number", e.target.value)} /></Field>
        </>}
      </Section>
      <Section title="Attendants" hint="Up to 10 attendants with pass numbers.">
        {f.attendants.map((a, i) => (
          <div key={i} style={{ display: "flex", gap: 6, gridColumn: "1 / -1", flexWrap: "wrap" }}>
            {["name", "phone", "relation", "pass_number"].map(k => (
              <input key={k} className="form-input" style={{ flex: "1 1 120px" }} disabled={ro} placeholder={{ name: "Name", phone: "Phone", relation: "Relation", pass_number: "Pass number" }[k]}
                value={a[k] || ""} onChange={e => set("attendants", f.attendants.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} />
            ))}
            {!ro && <button type="button" className="btn-ghost btn-sm" onClick={() => set("attendants", f.attendants.filter((_, j) => j !== i))}>Remove</button>}
            {errs.attendants[i] && <small className="ad-error" role="alert" style={{ flexBasis: "100%" }}>Phone: {errs.attendants[i]}</small>}
          </div>
        ))}
        {!ro && f.attendants.length < 10 && <div style={{ gridColumn: "1 / -1" }}><button type="button" className="btn-outline btn-sm" onClick={() => set("attendants", [...f.attendants, { name: "" }])}>Add attendant</button></div>}
      </Section>
      <Section title="Emergency consent exception" hint="Treatment initiated without consent in an emergency. This entry cannot be edited once saved.">
        {d.consent_exception ? (
          <p style={{ gridColumn: "1 / -1" }}>{d.consent_exception.reason} · decided by {d.consent_exception.decided_by} · {fmtDateTime(d.consent_exception.at)}</p>
        ) : <>
          <Field label="Reason" wide><textarea disabled={ro} value={f.consent_exception.reason} placeholder="e.g. Patient unconscious; no relative present" onChange={e => sub("consent_exception", "reason", e.target.value)} /></Field>
          <Field label="Authorising physician"><input disabled={ro} value={f.consent_exception.decided_by} onChange={e => sub("consent_exception", "decided_by", e.target.value)} /></Field>
        </>}
      </Section>
      {showMaternity && <Section title="Maternity">
        <Field label="LMP"><input type="date" disabled={ro} value={f.maternity.lmp} onChange={e => sub("maternity", "lmp", e.target.value)} /></Field>
        <Field label="EDD"><input type="date" disabled={ro} value={f.maternity.edd} onChange={e => sub("maternity", "edd", e.target.value)} /></Field>
        {["gravida", "para", "living", "abortions"].map(k => (
          <Field key={k} label={k[0].toUpperCase() + k.slice(1)}><input type="number" min="0" max="20" disabled={ro} value={f.maternity[k] ?? ""} onChange={e => sub("maternity", k, e.target.value)} /></Field>
        ))}
        <Field label="Blood group"><input disabled={ro} maxLength={3} value={f.maternity.blood_group} onChange={e => sub("maternity", "blood_group", e.target.value)} /></Field>
        <Field label="High risk"><label><input type="checkbox" disabled={ro} checked={!!f.maternity.high_risk} onChange={e => sub("maternity", "high_risk", e.target.checked)} /> High-risk pregnancy</label></Field>
      </Section>}
      {canEdit && (
        <div className="ipd-row-end">
          {!dirty && <span className="ipd-muted">No unsaved changes.</span>}
          {dirty && <button className="btn-outline" disabled={busy} onClick={() => { setF(blank(d)); setIsMlc(!!stay.is_mlc); }}>Discard changes</button>}
          <button className="btn-primary" disabled={busy || !dirty || hasErr} aria-busy={busy || undefined} onClick={save}>Save details</button>
        </div>
      )}
    </div>
  );
}

/** Hold a free bed for a requested stay until it is admitted (let go after the hospital's reservation hours). */
export function HoldBedDialog({ stay, onClose, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const [beds, setBeds] = useState(null);
  const [bed, setBed] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { ipdApi.beds({ branch: stay.branch_id }).then(b => setBeds((b?.beds || []).filter(x => x.occupancy === "free"))).catch(e => { setBeds([]); toastApiError(e, "Unable to load available beds."); }); }, [stay.branch_id, toastApiError]);
  async function go(value) {
    setBusy(true);
    try { const r = await ipdApi.reserveBed(stay.admission_id, value); toastSuccess(r.message || "Done."); onDone(); }
    catch (e) { toastApiError(e, "Unable to reserve the bed."); }
    finally { setBusy(false); }
  }
  return (
    <Dialog title="Reserve bed" subtitle="The bed is reserved for this patient until admission or until the reservation period ends." icon={BedDouble} onClose={onClose} busy={busy}
      footer={<>
        {stay.bed && <button className="btn-danger-outline ad-btn" disabled={busy} onClick={() => go(null)}>Release reservation</button>}
        <button className="btn-outline ad-btn" onClick={onClose} disabled={busy}>Back</button>
        <button className="btn-primary ad-btn" disabled={busy || !bed} onClick={() => go(bed)}>Reserve bed</button></>}>
      <Section title="Bed">
        {stay.bed && <Field label="Currently reserved" wide>{stay.bed.label}{stay.bed_held_until ? ` · until ${fmtDateTime(stay.bed_held_until)}` : ""}</Field>}
        <Field label="Available bed" wide hint={beds?.length === 0 ? "No beds are currently available. Check the bed board for beds being cleaned." : undefined}>
          <select value={bed} disabled={!beds?.length} onChange={e => setBed(e.target.value)}>
            <option value="">{beds == null ? "Loading available beds…" : beds.length ? "Choose…" : "No beds available"}</option>
            {(beds || []).map(b => <option key={b.bed_id} value={b.bed_id}>{b.label} · {b.room_type}{b.is_icu ? " · ICU" : ""}{b.is_isolation ? " · isolation" : ""}</option>)}
          </select>
        </Field>
      </Section>
    </Dialog>
  );
}
