/** pages/ipd/IpdSetupPage.jsx — the hospital admin's IPD setup: the rules (bed-day, deposits, readmission), bed prices per room type and the daily
 *  charges, the beds and the nurses' ward shifts, the medicines on the price list, the dose times and pre-op checklist, and the discharge summary
 *  templates. Everything here is saved through /api/v1/ipd/ (settings, room-types, beds, wards, medicines). */
import { useCallback, useEffect, useState } from "react";
import { useListPager } from "../../components/common/PaginationControls";
import { useSearchParams } from "react-router-dom";
import { Settings2 } from "lucide-react";
import { AppShell } from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import { useToast } from "../../hooks/useToast";
import { ipdApi } from "../../api/ipd";
import { Tabs, humanize, money, refreshIpdOptions, useIpdOptions } from "./common";

const TABS = [
  { value: "rules", label: "Rules and charges" }, { value: "beds", label: "Beds and wards" }, { value: "medicines", label: "Medicines" },
  { value: "ward", label: "Doses and checklist" }, { value: "templates", label: "Discharge templates" },
];
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function useSaver() {
  const { toastSuccess, toastApiError } = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (call, after, fallback = "Could not save.") => {
    setBusy(true);
    try { const r = await call(); if (r?.message) toastSuccess(r.message); await after?.(r); return r; }
    catch (e) { toastApiError(e, fallback); return null; }
    finally { setBusy(false); }
  };
  return [run, busy];
}

export default function IpdSetupPage() {
  const options = useIpdOptions();
  const { toastApiError } = useToast();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(t => t.value === params.get("tab")) ? params.get("tab") : "rules";
  const setTab = (value) => setParams(p => { const n = new URLSearchParams(p); n.set("tab", value); return n; }, { replace: true });
  const [settings, setSettings] = useState(null);
  const load = useCallback(() => ipdApi.settings().then(setSettings).catch(e => toastApiError(e, "Could not load the IPD settings.")), [toastApiError]);
  useEffect(() => { load(); }, [load]);

  return (
    <AppShell>
      <PageShell title="Inpatient rules" description="How inpatient stays work at your hospital: deposits and charges, which wards take which patients, the medicines list, dose times and discharge templates.">
        <Tabs tabs={TABS} value={tab} onChange={setTab} />
        {!settings || !options ? <div className="card ipd-muted">Loading…</div> : (
          <>
            {tab === "rules" && <RulesTab settings={settings} options={options} onSaved={setSettings} />}
            {tab === "beds" && <BedsTab options={options} />}
            {tab === "medicines" && <MedicinesSetup options={options} />}
            {tab === "ward" && <WardRulesTab settings={settings} options={options} onSaved={setSettings} />}
            {tab === "templates" && <TemplatesTab settings={settings} options={options} onSaved={setSettings} />}
          </>
        )}
      </PageShell>
    </AppShell>
  );
}

// ── rules, deposits, bed prices, daily charges ──

function RulesTab({ settings, options, onSaved }) {
  const [run, busy] = useSaver();
  const [form, setForm] = useState(() => ({
    bed_day: settings.bed_day, discharge_cutoff: settings.discharge_cutoff, readmission_days: settings.readmission_days,
    deposit: { required: !!settings.deposit?.required, by_room_type: { ...(settings.deposit?.by_room_type || {}) } },
    daily_charges: (settings.daily_charges || []).map(String),
  }));
  const [prices, setPrices] = useState(() => Object.fromEntries((options.room_types || []).map(t => [t.room_type_id, t.bed_charge_id ? String(t.bed_charge_id) : ""])));
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const services = options.services || [];

  const save = () => run(async () => {
    const r = await ipdApi.saveSettings({ ...form, readmission_days: Number(form.readmission_days) || 0, daily_charges: form.daily_charges.map(Number) });
    for (const t of options.room_types || []) {
      if ((prices[t.room_type_id] || "") !== (t.bed_charge_id ? String(t.bed_charge_id) : "")) await ipdApi.setBedPrice(t.room_type_id, prices[t.room_type_id]);
    }
    refreshIpdOptions();
    return r;
  }, r => onSaved(r.data));

  return (
    <div className="card">
      <div className="ipd-section-title">How a bed-day is counted</div>
      <div className="ipd-form">
        <label>Bed-day
          <select className="form-input" value={form.bed_day} onChange={e => set("bed_day", e.target.value)}>
            <option value="midnight">Each calendar day (midnight to midnight)</option>
            <option value="24h">Each 24 hours from admission</option>
          </select>
        </label>
        <label>Discharge after this time bills the day<input className="form-input" type="time" value={form.discharge_cutoff} onChange={e => set("discharge_cutoff", e.target.value)} /></label>
        <label>Re-admission within (days)<input className="form-input" type="number" min="0" value={form.readmission_days} onChange={e => set("readmission_days", e.target.value)} /></label>
      </div>

      <div className="ipd-section-title">Bed price and deposit per room type</div>
      <label style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 8 }}>
        <input type="checkbox" checked={form.deposit.required} onChange={e => set("deposit", { ...form.deposit, required: e.target.checked })} /> Ask for a deposit at admission
      </label>
      <table className="data-table">
        <thead><tr><th>Room type</th><th>Bed-day price (price-list service)</th><th>Deposit</th></tr></thead>
        <tbody>
          {(options.room_types || []).length === 0 && <tr><td colSpan={3} className="ipd-muted">No room types yet. Add them under Rooms.</td></tr>}
          {(options.room_types || []).map(t => (
            <tr key={t.room_type_id}>
              <td>{t.name}</td>
              <td>
                <select className="form-input" value={prices[t.room_type_id] || ""} onChange={e => setPrices(p => ({ ...p, [t.room_type_id]: e.target.value }))}>
                  <option value="">Not charged</option>
                  {services.map(s => <option key={s.service_id} value={s.service_id}>{s.name} · {money(s.unit_price)}</option>)}
                </select>
              </td>
              <td><input className="form-input" type="number" min="0" disabled={!form.deposit.required} value={form.deposit.by_room_type[String(t.room_type_id)] ?? ""}
                onChange={e => set("deposit", { ...form.deposit, by_room_type: { ...form.deposit.by_room_type, [String(t.room_type_id)]: e.target.value === "" ? undefined : Number(e.target.value) } })} /></td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="ipd-section-title">Daily charges (added for every bed-day)</div>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
        {services.map(s => (
          <label key={s.service_id} style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input type="checkbox" checked={form.daily_charges.includes(String(s.service_id))}
              onChange={e => set("daily_charges", e.target.checked ? [...form.daily_charges, String(s.service_id)] : form.daily_charges.filter(x => x !== String(s.service_id)))} />
            {s.name} <span className="ipd-muted">{money(s.unit_price)}</span>
          </label>
        ))}
        {services.length === 0 && <span className="ipd-muted">Add services such as nursing charges or the doctor's round in Billing → Services.</span>}
      </div>
      <div style={{ textAlign: "right", marginTop: 14 }}><button className="btn-primary" disabled={busy} onClick={save}>Save</button></div>
    </div>
  );
}

// ── beds and the nurses' ward shifts ──

function BedsTab({ options }) {
  const { toastApiError } = useToast();
  const [run, busy] = useSaver();
  const [beds, setBeds] = useState(null);
  const [wards, setWards] = useState(null);
  const [bed, setBed] = useState({ room: "", bed_number: "" });
  const [shift, setShift] = useState({ room: "", nurse: "", day_of_week: "0", start_time: "08:00", end_time: "14:00" });
  const load = useCallback(() => Promise.all([ipdApi.beds({ include_inactive: 1 }), ipdApi.wards()])
    .then(([b, w]) => { setBeds(b.beds); setWards(w); }).catch(e => toastApiError(e, "Could not load the beds.")), [toastApiError]);
  useEffect(() => { load(); }, [load]);
  const [findBed, setFindBed] = useState("");
  const shownBeds = (beds || []).filter(b => !findBed.trim() || `${b.label} ${b.room_type} ${b.floor}`.toLowerCase().includes(findBed.trim().toLowerCase()));
  const [pageBeds, bedsPager] = useListPager(shownBeds, 15, "beds");
  const [pageWards, wardsPager] = useListPager(wards || [], 8, "wards");

  return (
    <div>
      <div className="card" style={{ marginBottom: 14 }}>
        <div className="ipd-section-title">Add a bed</div>
        <div className="ipd-toolbar">
          <select className="form-input" value={bed.room} onChange={e => setBed(b => ({ ...b, room: e.target.value }))}>
            <option value="">Room…</option>
            {(options.rooms || []).map(r => <option key={r.room_id} value={r.room_id}>{r.name} · {r.room_type} · {r.floor}</option>)}
          </select>
          <input aria-label="Bed number" className="form-input" placeholder="Bed number" value={bed.bed_number} onChange={e => setBed(b => ({ ...b, bed_number: e.target.value }))} />
          <button className="btn-primary" disabled={busy || !bed.room || !bed.bed_number.trim()}
            onClick={() => run(() => ipdApi.addBed(bed), () => { setBed(b => ({ ...b, bed_number: "" })); return load(); })}>Add bed</button>
          <span className="ipd-muted">Each active bed counts towards the licence's beds.</span>
        </div>
        {(beds || []).length > 15 && (
          <div className="ipd-toolbar">
            <label className="sr-only" htmlFor="find-bed">Find a bed</label>
            <input id="find-bed" type="search" className="form-input" placeholder="Find a bed, room or floor" value={findBed} onChange={e => setFindBed(e.target.value)} />
            <span className="ipd-muted">{shownBeds.length} of {beds.length} beds</span>
          </div>
        )}
        <table className="data-table">
          <thead><tr><th>Bed</th><th>Room type</th><th>Floor</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {beds == null && <tr><td colSpan={5} className="ipd-muted">Loading beds…</td></tr>}
            {beds?.length === 0 && <tr><td colSpan={5} className="ipd-muted">No beds yet.</td></tr>}
            {beds?.length > 0 && shownBeds.length === 0 && <tr><td colSpan={5} className="ipd-muted">No bed matches that.</td></tr>}
            {pageBeds.map(b => (
              <tr key={b.bed_id}>
                <td>{b.label}</td><td>{b.room_type}</td><td>{b.floor}</td>
                <td>{b.is_active ? humanize(b.occupancy) : <span className="badge badge--neutral">Switched off</span>}</td>
                <td><button className="btn-outline ipd-btn-sm" disabled={busy || (b.is_active && b.admission)}
                  onClick={() => run(() => ipdApi.updateBed(b.bed_id, { is_active: !b.is_active }), load)}>{b.is_active ? "Switch off" : "Switch on"}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {bedsPager}
      </div>

      <div className="card">
        <div className="ipd-section-title">Nurses on the wards</div>
        <div className="ipd-toolbar">
          <select className="form-input" value={shift.room} onChange={e => setShift(s => ({ ...s, room: e.target.value }))}>
            <option value="">Ward…</option>
            {(wards || []).map(w => <option key={w.room_id} value={w.room_id}>{w.name} · {w.floor}</option>)}
          </select>
          <select className="form-input" value={shift.nurse} onChange={e => setShift(s => ({ ...s, nurse: e.target.value }))}>
            <option value="">Nurse…</option>
            {(options.nurses || []).map(n => <option key={n.staff_id} value={n.staff_id}>{n.name}</option>)}
          </select>
          <select className="form-input" value={shift.day_of_week} onChange={e => setShift(s => ({ ...s, day_of_week: e.target.value }))}>
            {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
          </select>
          <input className="form-input" type="time" value={shift.start_time} onChange={e => setShift(s => ({ ...s, start_time: e.target.value }))} />
          <input className="form-input" type="time" value={shift.end_time} onChange={e => setShift(s => ({ ...s, end_time: e.target.value }))} />
          <button className="btn-primary" disabled={busy || !shift.room || !shift.nurse} onClick={() => run(() => ipdApi.addShift(shift), load)}>Add shift</button>
        </div>
        {(wards || []).length === 0 && <div className="ipd-muted">Wards appear here once a room has beds.</div>}
        {pageWards.map(w => (
          <div key={w.room_id} className="ipd-item">
            <header>
              <b>{w.name}</b><span className="ipd-muted">{w.room_type} · {w.floor} · {w.occupied}/{w.beds} beds in use</span>
              <span>On now: {w.nurses_now.map(n => n.name).join(", ") || "nobody"}</span>
            </header>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {w.shifts.length === 0 && <span className="ipd-muted">No shifts.</span>}
              {w.shifts.map(s => (
                <span key={s.schedule_block_id} className="ipd-pill">
                  {s.doctor_name} · {s.day_label} {s.start_time.slice(0, 5)}–{s.end_time.slice(0, 5)}{" "}
                  <button className="btn-outline ipd-btn-sm" disabled={busy} onClick={() => run(() => ipdApi.removeShift(s.schedule_block_id), load)}>×</button>
                </span>
              ))}
            </div>
          </div>
        ))}
        {wardsPager}
      </div>
    </div>
  );
}

// ── medicines: price-list services with a form ──

const EMPTY_MEDICINE = { name: "", code: "", generic_name: "", strength: "", form: "TB", unit_price: "", tax_rate: "" };

function MedicinesSetup({ options }) {
  const { toastApiError } = useToast();
  const [run, busy] = useSaver();
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState("");
  const [form, setForm] = useState(EMPTY_MEDICINE);
  const [prices, setPrices] = useState({});
  const load = useCallback(() => ipdApi.medicines({ q: q || undefined, include_inactive: 1 }).then(setRows)
    .catch(e => toastApiError(e, "Could not load the medicines.")), [q, toastApiError]);
  useEffect(() => { load(); }, [load]);
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const [adding, setAdding] = useState(false);
  const [pageMeds, medsPager] = useListPager(rows || [], 15, "medicines");

  return (
    <div className="card">
      <div className="ipd-toolbar">
        <label className="sr-only" htmlFor="find-medicine">Find a medicine</label>
        <input id="find-medicine" type="search" className="form-input" placeholder="Find by name, generic or code" value={q} onChange={e => setQ(e.target.value)} />
        {rows && <span className="ipd-muted">{rows.length} medicines</span>}
        {!adding && <button className="btn-primary ipd-push" onClick={() => setAdding(true)}>Add a medicine</button>}
      </div>
      {adding && (<div className="ipd-compose">
      <div className="ipd-section-title">Add a medicine</div>
      <p className="ipd-muted" style={{ marginTop: 0 }}>A medicine is a price-list item in the "Medicines" category: it is ordered on the ward, chosen on prescriptions and charged per unit issued.</p>
      <div className="ipd-form">
        <label style={{ gridColumn: "span 2" }}>Name as charted<input className="form-input" value={form.name} onChange={e => set("name", e.target.value)} placeholder="Paracetamol 500 mg tablet" /></label>
        <label>Generic name<input className="form-input" value={form.generic_name} onChange={e => set("generic_name", e.target.value)} /></label>
        <label>Strength<input aria-label="500 mg" className="form-input" value={form.strength} onChange={e => set("strength", e.target.value)} placeholder="500 mg" /></label>
        <label>Form
          <select className="form-input" value={form.form} onChange={e => set("form", e.target.value)}>
            {(options.forms || []).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label>Code<input className="form-input" value={form.code} onChange={e => set("code", e.target.value)} /></label>
        <label>Price per unit<input className="form-input" type="number" min="0" step="0.01" value={form.unit_price} onChange={e => set("unit_price", e.target.value)} /></label>
        <label>Tax %<input className="form-input" type="number" min="0" step="0.01" value={form.tax_rate} onChange={e => set("tax_rate", e.target.value)} /></label>
      </div>
      <div className="ipd-row-end">
        <button className="btn-outline" onClick={() => { setAdding(false); setForm(EMPTY_MEDICINE); }} disabled={busy}>Cancel</button>
        <button className="btn-primary" disabled={busy || !form.name.trim() || form.unit_price === ""}
          onClick={() => run(() => ipdApi.addMedicine(form), () => { setForm(EMPTY_MEDICINE); setAdding(false); refreshIpdOptions(); return load(); })}>Add medicine</button>
      </div>
      </div>)}
      <table className="data-table">
        <thead><tr><th>Medicine</th><th>Generic</th><th>Form</th><th>Price</th><th>Tax %</th><th></th></tr></thead>
        <tbody>
          {rows?.length === 0 && <tr><td colSpan={6} className="ipd-muted">No medicines yet.</td></tr>}
          {pageMeds.map(m => (
            <tr key={m.medicine_id} style={m.is_active ? undefined : { opacity: 0.55 }}>
              <td>{m.name}{m.code && <span className="ipd-muted"> · {m.code}</span>}</td>
              <td>{m.generic_name} {m.strength}</td>
              <td>{m.form_label}</td>
              <td style={{ width: 120 }}><input className="form-input" type="number" min="0" step="0.01" value={prices[m.medicine_id] ?? m.unit_price}
                onChange={e => setPrices(p => ({ ...p, [m.medicine_id]: e.target.value }))} /></td>
              <td>{m.tax_rate}</td>
              <td style={{ whiteSpace: "nowrap" }}>
                {prices[m.medicine_id] != null && prices[m.medicine_id] !== m.unit_price && (
                  <button className="btn-primary ipd-btn-sm" disabled={busy}
                    onClick={() => run(() => ipdApi.updateMedicine(m.medicine_id, { unit_price: prices[m.medicine_id] }), () => { setPrices(p => { const n = { ...p }; delete n[m.medicine_id]; return n; }); return load(); })}>Save price</button>
                )}{" "}
                <button className="btn-outline ipd-btn-sm" disabled={busy} onClick={() => run(() => ipdApi.updateMedicine(m.medicine_id, { is_active: !m.is_active }), load)}>
                  {m.is_active ? "Stop using" : "Use again"}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {medsPager}
    </div>
  );
}

// ── dose times, missed-dose window, pre-op checklist ──

function WardRulesTab({ settings, options, onSaved }) {
  const [run, busy] = useSaver();
  const [times, setTimes] = useState(() => Object.fromEntries((options.frequencies || []).map(f => [f.value, (settings.dose_times?.[f.value] || []).join(", ")])));
  const [missed, setMissed] = useState(settings.missed_dose_after_minutes);
  const [checklist, setChecklist] = useState((settings.pre_op_checklist || []).join("\n"));

  const save = () => run(() => ipdApi.saveSettings({
    dose_times: Object.fromEntries(Object.entries(times).map(([k, v]) => [k, v.split(",").map(x => x.trim()).filter(x => /^\d{1,2}:\d{2}$/.test(x))]).filter(([, v]) => v.length)),
    missed_dose_after_minutes: Number(missed) || 60,
    pre_op_checklist: checklist.split("\n").map(x => x.trim()).filter(Boolean),
  }), r => { refreshIpdOptions(); onSaved(r.data); });

  return (
    <div className="card">
      <div className="ipd-section-title">When doses are due on the ward</div>
      <p className="ipd-muted" style={{ marginTop: 0 }}>Times as HH:MM, separated by commas. A frequency with no times (as needed, stat) has no fixed doses.</p>
      <div className="ipd-form">
        {(options.frequencies || []).map(f => (
          <label key={f.value}>{f.label}<input className="form-input" value={times[f.value] || ""} onChange={e => setTimes(t => ({ ...t, [f.value]: e.target.value }))} placeholder="09:00, 21:00" /></label>
        ))}
        <label>A dose shows as missed after (minutes)<input className="form-input" type="number" min="5" value={missed} onChange={e => setMissed(e.target.value)} /></label>
      </div>
      <div className="ipd-section-title">Pre-op checklist (one item per line)</div>
      <textarea className="form-input" rows={6} style={{ width: "100%" }} value={checklist} onChange={e => setChecklist(e.target.value)} />
      <p className="ipd-muted">Every item must be ticked before a procedure can start. Changes apply to procedures scheduled from now on.</p>
      <div style={{ textAlign: "right" }}><button className="btn-primary" disabled={busy} onClick={save}>Save</button></div>
    </div>
  );
}

// ── discharge summary templates ──

function TemplatesTab({ settings, options, onSaved }) {
  const [run, busy] = useSaver();
  const [templates, setTemplates] = useState(() => structuredClone(settings.discharge_templates || []));
  const [current, setCurrent] = useState(0);
  const t = templates[current];
  const sources = options.summary_sources || [];
  const setT = (patch) => setTemplates(ts => ts.map((x, i) => i === current ? { ...x, ...patch } : x));
  const setSection = (j, patch) => setT({ sections: t.sections.map((x, k) => k === j ? { ...x, ...patch } : x) });
  const move = (j, by) => {
    const list = [...t.sections]; const [x] = list.splice(j, 1); list.splice(j + by, 0, x); setT({ sections: list });
  };

  return (
    <div className="card">
      <p className="ipd-muted" style={{ marginTop: 0 }}>
        A discharge summary starts from a template. Each section is written from the records you tick, following its instruction; the doctor reads,
        edits and signs. Required sections must have text before signing.
      </p>
      <div className="ipd-toolbar">
        {templates.map((x, i) => (
          <button key={i} className={i === current ? "btn-primary ipd-btn-sm" : "btn-outline ipd-btn-sm"} onClick={() => setCurrent(i)}>{x.name || "Untitled"}</button>
        ))}
        <button className="btn-outline ipd-btn-sm" onClick={() => { setTemplates(ts => [...ts, { key: "", name: "New template", sections: [{ key: "", title: "Course in hospital", prompt: "", sources: sources.map(s => s.value), required: true }] }]); setCurrent(templates.length); }}>New template</button>
      </div>
      {t && (
        <>
          <div className="ipd-toolbar">
            <label>Name <input className="form-input" value={t.name} onChange={e => setT({ name: e.target.value })} /></label>
            {templates.length > 1 && <button className="btn-outline ipd-btn-sm" onClick={() => { setTemplates(ts => ts.filter((_, i) => i !== current)); setCurrent(0); }}>Remove template</button>}
            {current === 0 && <span className="ipd-muted">Used first for a new summary.</span>}
          </div>
          {t.sections.map((x, j) => (
            <div key={j} className="ipd-item">
              <header>
                <input aria-label="Section title" className="form-input" style={{ fontWeight: 600, flex: 1 }} value={x.title} onChange={e => setSection(j, { title: e.target.value })} placeholder="Section title" />
                <label style={{ display: "flex", gap: 4, alignItems: "center" }}><input type="checkbox" checked={!!x.required} onChange={e => setSection(j, { required: e.target.checked })} /> Required</label>
                <button className="btn-outline ipd-btn-sm" disabled={j === 0} onClick={() => move(j, -1)}>↑</button>
                <button className="btn-outline ipd-btn-sm" disabled={j === t.sections.length - 1} onClick={() => move(j, 1)}>↓</button>
                <button className="btn-outline ipd-btn-sm" onClick={() => setT({ sections: t.sections.filter((_, k) => k !== j) })}>Remove</button>
              </header>
              <textarea className="form-input" rows={2} style={{ width: "100%" }} value={x.prompt} onChange={e => setSection(j, { prompt: e.target.value })}
                placeholder="What this section should say, e.g. 'How the stay went day by day in short'" />
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 13, marginTop: 4 }}>
                <span className="ipd-muted">Written from:</span>
                {sources.map(s => (
                  <label key={s.value} style={{ display: "flex", gap: 4, alignItems: "center" }}>
                    <input type="checkbox" checked={(x.sources || []).includes(s.value)}
                      onChange={e => setSection(j, { sources: e.target.checked ? [...(x.sources || []), s.value] : (x.sources || []).filter(v => v !== s.value) })} /> {s.label}
                  </label>
                ))}
              </div>
            </div>
          ))}
          <button className="btn-outline ipd-btn-sm" onClick={() => setT({ sections: [...t.sections, { key: "", title: "", prompt: "", sources: [], required: false }] })}>Add section</button>
        </>
      )}
      <div style={{ textAlign: "right", marginTop: 14 }}>
        <button className="btn-primary" disabled={busy} onClick={() => run(() => ipdApi.saveSettings({ discharge_templates: templates }), r => { setTemplates(structuredClone(r.data.discharge_templates)); onSaved(r.data); })}>
          <Settings2 size={15} /> Save templates
        </button>
      </div>
    </div>
  );
}
