// Shared with the React Native app (health-journey-rn/src/healthJourney/derive.js). Keep both copies identical,
// or move them into one small package both apps import.
// Pure functions that turn the existing timeline / immunization API responses into what each
// screen needs. No network, no React: easy to unit test and identical for guardian and doctor
// (the doctor payload simply carries extra fields: icd10, evidence, event ids, flag ids, labs).
import { ageOn, analyteName, analyteUnit, daysBetween, fmtDate, fmtMonthYear, fmtNumber, fmtRange, parseISO } from './format';

const SEV_RANK = { NORMAL: 0, MILD: 1, ABNORMAL: 2, CRITICAL: 3 };
const VAX_RANK = { OVERDUE: 0, DUE: 1, UPCOMING: 2, SCHEDULED: 3, GIVEN: 4 };

export const isDoctor = (payload) => payload?.audience === 'doctor';
// "Wheezing episode" -> "Wheezing", "Cold / upper respiratory infection" -> "Cold": fits a lane label
export const shortLabel = (label) => label.split(' / ')[0].replace(/ episode$/, '');
const recurrentLabel = (doctor) => (doctor ? 'RECURRENT' : 'Happens often');
const CONTROL_TONE = { good: 'good', warning: 'warning', critical: 'critical', info: 'chronic', acute: 'acute' };
export const isAdult = (payload) => payload?.profile === 'adult';

// ------------------------------------------------------------------ lanes (chart)
// Every mark has a date range, a shape and a tone; the chart maps dates to x itself.
export function laneMarks(payload) {
  const doctor = isDoctor(payload);
  const out = [];
  for (const lane of payload.lanes) {
    const marks = [];
    const add = (start, end, shape, toneName, meta) => marks.push({ start, end: end || start, shape, tone: toneName, meta });
    switch (lane.type) {
      case 'birth': {
        const b = lane.items[0];
        add(b.date, null, b.nicu_admission ? 'diamond' : 'dot', b.nicu_admission ? 'serious' : 'acute', { kind: 'birth', ...b });
        break;
      }
      case 'growth': {
        const byDate = {};
        Object.entries(lane.series).forEach(([ind, pts]) => pts.forEach((p) => {
          (byDate[p.date] = byDate[p.date] || { date: p.date, readings: {} }).readings[ind] = p;
        }));
        lane.alerts.forEach((a) => add(a.from, a.to, 'band', 'serious', { kind: 'faltering', ...a }));
        Object.values(byDate).forEach((d) => {
          const flags = Object.values(d.readings).map((r) => r.flag).filter(Boolean);
          const worst = flags.find((f) => f.startsWith('SEVERE')) || flags[0];
          add(d.date, null, worst ? 'diamond' : 'dot', worst ? (worst.startsWith('SEVERE') ? 'critical' : 'serious') : 'ink',
            { kind: 'growth', ...d, flag: worst });
        });
        break;
      }
      case 'immunization': {
        const byDate = {};
        lane.items.forEach((r) => { (byDate[r.date] = byDate[r.date] || []).push(r); });
        Object.entries(byDate).forEach(([date, rows]) => {
          const worst = rows.reduce((a, b) => (VAX_RANK[b.status] < VAX_RANK[a.status] ? b : a));
          const map = { GIVEN: ['check', 'good'], OVERDUE: ['cross', 'critical'], DUE: ['dot', 'warning'] };
          const [shape, t] = map[worst.status] || ['ring', 'muted'];
          add(date, null, shape, t, { kind: 'vaccines', date, rows, document_id: worst.document_id });
        });
        break;
      }
      case 'chronic': {
        const ep = lane.episode;
        add(ep.start, ep.end || payload.period.to, 'bar', 'chronic', { laneId: lane.id, label: lane.label, ...ep, episodeKind: ep.kind, kind: 'chronic' });
        // adults: control strip under the bar, flare-ups on it, procedures as squares
        (lane.control || []).forEach((c) => add(c.from, c.to, 'cband', CONTROL_TONE[c.tone] || 'acute', { laneId: lane.id, ...c, kind: 'control' }));
        (lane.flares || []).forEach((f) => add(f.start, null, f.peak_severity === 'CRITICAL' ? 'diamond' : 'flare',
          f.peak_severity === 'CRITICAL' ? 'critical' : 'serious', { laneId: lane.id, ...f, flareKind: f.kind, kind: 'flare' }));
        (lane.procedures || []).forEach((pr) => add(pr.date, pr.end, pr.end ? 'pband' : 'square', 'ink', { ...pr, procKind: pr.kind, kind: 'procedure' }));
        break;
      }
      case 'medication':
        lane.items.forEach((c) => add(c.start, c.active ? payload.period.to : (c.end || c.last_seen), 'mbar', c.active ? 'ink2' : 'muted',
          { kind: 'medication', ...c }));
        break;
      case 'vitals':
        lane.items.filter((v) => v.bp).forEach((v) => add(v.date, null, v.severity === 'CRITICAL' ? 'diamond' : 'dot',
          v.severity === 'CRITICAL' ? 'critical' : v.severity === 'ABNORMAL' ? 'serious' : 'ink', { kind: 'vital', ...v }));
        break;
      case 'procedure':
        lane.items.forEach((pr) => add(pr.date, pr.end, pr.end ? 'pband' : 'square', 'ink', { ...pr, procKind: pr.kind, kind: 'procedure' }));
        break;
      case 'acute':
        lane.episodes.forEach((ep) => {
          const sev = ep.peak_severity;
          const multi = ep.end && ep.end !== ep.start;
          const shape = multi ? 'bar' : sev === 'CRITICAL' ? 'diamond' : 'dot';
          const t = sev === 'CRITICAL' ? 'critical' : sev === 'ABNORMAL' ? 'serious' : 'acute';
          add(ep.start, ep.end, shape, t, { kind: 'acute', laneId: lane.id, label: lane.label, recurrent: lane.is_recurrent, ...ep });
        });
        break;
      case 'hospital':
        lane.items.forEach((h) => add(h.start, h.end, h.kind === 'ADMISSION' ? 'bar' : 'diamond',
          h.is_critical ? 'critical' : 'serious', { kind: h.kind === 'ADMISSION' ? 'admission' : 'lab', ...h }));
        break;
      default:
    }
    const provisional = lane.type === 'chronic' ? lane.episode.is_provisional
      : lane.type === 'acute' ? lane.episodes.every((e) => e.is_provisional) : false;
    out.push({
      id: lane.id, type: lane.type, label: `${lane.parent_lane ? '↳ ' : ''}${shortLabel(lane.label)}`, marks,
      recurrent: !!lane.is_recurrent || !!lane.flare_recurrence?.is_recurrent, provisional,
      sublabel: doctor && lane.type === 'chronic' ? (lane.episode.icd10_codes || []).join(', ') : null,
    });
  }
  return out;
}

// Overview "At a glance": ongoing conditions, conditions that keep returning, hospital care.
export function miniLanes(payload, max = 4) {
  const all = laneMarks(payload);
  const pick = [
    ...all.filter((l) => l.type === 'chronic' && !l.label.startsWith('↳')),
    ...all.filter((l) => l.type === 'chronic' && l.label.startsWith('↳')),
    ...all.filter((l) => l.type === 'acute' && l.recurrent),
    ...all.filter((l) => l.type === 'hospital'),
  ];
  return pick.slice(0, max).map((l) => (l.type === 'hospital' ? { ...l, label: 'Hospital' } : l));
}

// ------------------------------------------------------------------ feed (list)
const docFields = (ev) => (ev ? {
  icd10: ev.icd10, evidence: ev.evidence, severity: ev.severity, verified: ev.verified,
  provisional: ev.is_provisional, eventId: ev.clinical_event_id,
} : null);

const BP_TEXT = { NORMAL: 'Normal', HIGH_NORMAL: 'High-normal', STAGE1: 'Raised', STAGE2: 'High', CRISIS: 'Very high' };
const PROC_TEXT = { SURGERY: 'Surgery', BIOPSY: 'Biopsy', CHEMOTHERAPY: 'Chemotherapy', RADIOTHERAPY: 'Radiotherapy',
  ANGIOPLASTY: 'Heart procedure', DIALYSIS: 'Dialysis', ENDOSCOPY: 'Scope test', OTHER: 'Procedure' };
function procedureItem(pr, dob, doctor, lane) {
  return { id: `proc:${pr.id || `${pr.date}${pr.name}`}`, date: pr.date, endDate: pr.end, ageLabel: ageOn(dob, pr.date), kind: 'procedure', filter: 'hospital',
    marker: { shape: 'square', tone: 'ink' },
    title: `${pr.name}${pr.cycle && !/cycle/i.test(pr.name) ? ` (cycle ${pr.cycle})` : ''}`,
    detail: [doctor ? pr.kind : PROC_TEXT[pr.kind] || 'Procedure', lane && lane.label, pr.end && `until ${fmtDate(pr.end)}`].filter(Boolean).join(' · '),
    chips: [], documentId: pr.document_id, laneId: lane?.id };
}

export function feedItems(payload) {
  const doctor = isDoctor(payload);
  const dob = payload.patient.dob;
  const items = [];
  const push = (o) => items.push({ ageLabel: ageOn(dob, o.date), chips: [], ...o });

  for (const lane of payload.lanes) {
    if (lane.type === 'birth') {
      const b = lane.items[0];
      const parts = [b.gestation_weeks && `${b.gestation_weeks} weeks`, b.birth_weight_kg && `${b.birth_weight_kg} kg`,
        b.nicu_admission && `NICU ${b.nicu_days ?? '?'} days`].filter(Boolean);
      push({ id: 'birth', date: b.date, kind: 'birth', filter: 'hospital', marker: { shape: b.nicu_admission ? 'diamond' : 'dot', tone: b.nicu_admission ? 'serious' : 'acute' },
        title: 'Born', detail: parts.join(' · '),
        chips: b.preterm ? [{ tone: 'serious', text: doctor ? 'PRETERM' : 'Born early' }] : [], documentId: b.document_id });
    }
    if (lane.type === 'growth') {
      const w = lane.series.weight_kg || [];
      const last = w[w.length - 1];
      if (last) {
        const h = (lane.series.height_cm || []).find((p) => p.date === last.date);
        const hc = (lane.series.head_circ_cm || []).find((p) => p.date === last.date);
        const flags = [last, h, hc].filter((p) => p && p.flag);
        const vals = [`${last.value} kg`, h && `${h.value} cm`, hc && `head ${hc.value} cm`].filter(Boolean).join(' · ');
        push({ id: `growth:${last.date}`, date: last.date, kind: 'growth', filter: 'growth', marker: { shape: 'dot', tone: 'ink' },
          title: 'Latest growth check',
          detail: doctor ? `${vals}\nWFA z ${last.z} (P${Math.round(last.percentile)})` : vals,
          chips: flags.length ? [{ tone: 'serious', text: doctor ? flags.map((f) => f.flag).join(', ') : 'Outside usual range' }]
            : [{ tone: 'good', text: doctor ? 'Within ±2 SD' : 'Within expected range' }],
          documentId: last.document_id, target: 'growth' });
      }
      lane.alerts.forEach((a) => push({ id: `falter:${a.from}`, date: a.to, kind: 'alert', filter: 'growth',
        marker: { shape: 'diamond', tone: 'serious' }, title: doctor ? 'Growth faltering (WFA)' : 'Weight dropped',
        detail: doctor ? `z ${a.z_from} → ${a.z_to} (Δ ${a.drop} SD), ${fmtDate(a.from)} – ${fmtDate(a.to)}`
          : `Weight fell across centile lines between ${fmtMonthYear(a.from)} and ${fmtMonthYear(a.to)}.`,
        chips: [], target: 'growth' }));
    }
    if (lane.type === 'immunization') {
      const byDate = {};
      lane.items.forEach((r) => { (byDate[r.date] = byDate[r.date] || []).push(r); });
      Object.entries(byDate).forEach(([date, rows]) => {
        const pending = rows.filter((r) => r.status !== 'GIVEN');
        const given = rows.filter((r) => r.status === 'GIVEN');
        if (given.length) {
          push({ id: `vax:${date}`, date, kind: 'vaccine', filter: 'vaccines', marker: { shape: 'check', tone: 'good' },
            title: given.length === 1 ? 'Vaccine given' : `${given.length} vaccines given`,
            detail: given.map((r) => (doctor ? `${r.code}` : `${r.vaccine}${r.dose > 1 ? ` ${r.dose}` : ''}`)).join(', '),
            chips: given.some((r) => r.late) ? [{ tone: 'warning', text: doctor ? 'LATE' : 'Given late' }] : [],
            documentId: given[0].document_id, target: 'vaccines' });
        }
        pending.filter((r) => r.status === 'OVERDUE' || r.status === 'DUE').forEach((r) => push({
          id: `vax:${r.code}`, date: r.due_on, kind: 'vaccine', filter: 'vaccines',
          marker: { shape: r.status === 'OVERDUE' ? 'cross' : 'dot', tone: r.status === 'OVERDUE' ? 'critical' : 'warning' },
          title: isAdult(payload) ? r.vaccine : `${r.vaccine} dose ${r.dose}`,
          detail: isAdult(payload) ? `${r.due_age === 'once' ? 'Once' : `Due ${r.due_age}`}${r.reason === 'condition' ? (doctor ? ' · indicated by comorbidity' : ' · because of a long-term condition') : ''}`
            : doctor ? `${r.code} · due ${fmtDate(r.due_on)} (${r.due_age})` : `Due ${fmtDate(r.due_on)}`,
          chips: [{ tone: r.status === 'OVERDUE' ? 'critical' : 'warning', text: doctor ? r.status : r.status_label }],
          target: 'vaccines' }));
      });
    }
    if (lane.type === 'chronic') {
      const ep = lane.episode;
      const first = ep.events[0];
      push({ id: `chronic:${ep.key}`, date: ep.start, kind: 'chronic', filter: 'illness',
        marker: { shape: 'bar', tone: 'chronic' }, title: `${lane.label} diagnosed`,
        detail: doctor ? `CHRONIC · ${ep.event_count} encounter${ep.event_count === 1 ? '' : 's'} · last seen ${fmtDate(ep.last_seen)}`
          : `Ongoing condition, since ${fmtDate(ep.start)}.`,
        chips: [ep.is_provisional ? { tone: 'warning', text: 'PROVISIONAL' } : { tone: 'info', text: doctor ? 'CHRONIC' : 'Ongoing' }],
        documentId: ep.document_ids[0], laneId: lane.id, episodeKey: ep.key,
        doctor: doctor ? { ...docFields(first), icd10: (ep.icd10_codes || []).join(', ') || first?.icd10 } : null });
      // adults: changes in control (only when the status changes), flare-ups, procedures
      (lane.control || []).forEach((c, i) => {
        if (i === 0 && c.from <= ep.start) return;
        push({ id: `ctl:${lane.id}:${c.from}`, date: c.from, kind: 'control', filter: 'illness',
          marker: { shape: 'bar', tone: CONTROL_TONE[c.tone] || 'acute' },
          title: `${lane.label}: ${doctor ? c.status.toLowerCase() : c.label.toLowerCase()}`,
          detail: c.metric === 'DISEASE_STATUS' ? (doctor ? `Stage ${c.value}` : '') : `${analyteName(c.metric)} ${c.value}${c.target ? ` · target ${c.target.replace(/^.*?(below|above|under|over)/i, '$1')}` : ''}`,
          chips: [{ tone: CONTROL_TONE[c.tone] || 'acute', text: doctor ? c.status : c.label }], documentId: c.document_id, laneId: lane.id });
      });
      (lane.flares || []).forEach((f) => push({ id: `flare:${f.key}`, date: f.start, kind: 'flare', filter: 'illness',
        marker: { shape: f.peak_severity === 'CRITICAL' ? 'diamond' : 'flare', tone: f.peak_severity === 'CRITICAL' ? 'critical' : 'serious' },
        title: f.label, detail: doctor ? `Exacerbation of ${lane.label}${f.icd10_codes?.length ? ` · ${f.icd10_codes.join(', ')}` : ''}` : `Flare-up of ${lane.label.toLowerCase()}`,
        chips: [f.peak_severity === 'CRITICAL' ? { tone: 'critical', text: doctor ? 'CRITICAL' : 'Hospital care needed' } : { tone: 'serious', text: doctor ? 'EXACERBATION' : 'Flare-up' }],
        documentId: f.document_ids?.[0], laneId: lane.id,
        doctor: doctor ? docFields(f.events?.[0]) : null }));
      (lane.procedures || []).forEach((pr) => items.push(procedureItem(pr, dob, doctor, lane)));
    }
    if (lane.type === 'procedure') lane.items.forEach((pr) => items.push(procedureItem(pr, dob, doctor)));
    if (lane.type === 'medication') {
      lane.items.forEach((c) => {
        push({ id: `med:${c.generic}:${c.start}`, date: c.start, kind: 'medication', filter: 'medicines',
          marker: { shape: 'bar', tone: 'ink2' }, title: `Started ${c.generic}${c.dose ? ` ${c.dose}` : ''}`,
          detail: doctor ? `${c.drug_class} · ${c.drug_text}${c.frequency ? ` · ${c.frequency}` : ''}` : c.drug_class,
          chips: [], documentId: c.document_ids?.[0] });
        (c.dose_changes || []).forEach((d) => push({ id: `dose:${c.generic}:${d.date}`, date: d.date, kind: 'medication', filter: 'medicines',
          marker: { shape: 'tick', tone: 'ink' }, title: `${c.generic} dose changed`, detail: `${d.from} → ${d.to}`, chips: [] }));
        if (!c.active && (c.end || c.last_seen)) {
          push({ id: `medend:${c.generic}:${c.start}`, date: c.end || c.last_seen, kind: 'medication', filter: 'medicines',
            marker: { shape: 'bar', tone: 'muted' }, title: `${c.stopped ? 'Stopped' : 'Last prescribed'}: ${c.generic}`,
            detail: c.stopped ? (doctor ? 'Stop documented' : 'Your doctor stopped this medicine') : (doctor ? 'Not on later prescriptions' : 'Not on your later prescriptions'), chips: [] });
        }
      });
    }
    if (lane.type === 'vitals') {
      const bps = lane.items.filter((v) => v.bp);
      const last = bps[bps.length - 1];
      if (last) {
        push({ id: `bp:${last.date}`, date: last.date, kind: 'vital', filter: 'vitals', marker: { shape: 'dot', tone: last.severity === 'NORMAL' ? 'ink' : 'serious' },
          title: 'Latest blood pressure', detail: `${last.bp} mmHg${last.pulse ? ` · pulse ${last.pulse}` : ''}`,
          chips: [{ tone: last.severity === 'NORMAL' ? 'good' : last.severity === 'CRITICAL' ? 'critical' : 'serious', text: doctor ? last.bp_category : BP_TEXT[last.bp_category] || last.bp_category }],
          documentId: last.document_id, target: 'vitals' });
      }
    }
    if (lane.type === 'acute') {
      lane.episodes.forEach((ep) => {
        const sev = ep.peak_severity;
        const first = ep.events[0];
        const chips = [];
        if (sev === 'CRITICAL') chips.push({ tone: 'critical', text: doctor ? 'CRITICAL' : 'Hospital care needed' });
        else if (sev === 'ABNORMAL') chips.push({ tone: 'serious', text: doctor ? 'ABNORMAL' : 'Hospital stay' });
        if (lane.is_recurrent) chips.push({ tone: 'serious', text: `↻ ${recurrentLabel(doctor)}` });
        if (doctor && ep.is_provisional) chips.push({ tone: 'warning', text: 'PROVISIONAL' });
        push({ id: `acute:${ep.key}`, date: ep.start, endDate: ep.end, kind: 'acute', filter: 'illness',
          marker: { shape: sev === 'CRITICAL' ? 'diamond' : 'dot', tone: sev === 'CRITICAL' ? 'critical' : 'acute' },
          title: lane.label,
          detail: `${ep.event_count} doctor visit${ep.event_count === 1 ? '' : 's'}`,
          chips, documentId: ep.document_ids[0], laneId: lane.id, episodeKey: ep.key,
          doctor: doctor ? { ...docFields(first), icd10: (ep.icd10_codes || []).join(', ') || first?.icd10 } : null });
      });
    }
    if (lane.type === 'hospital') {
      lane.items.forEach((h) => {
        if (h.kind === 'ADMISSION') {
          const days = h.end ? daysBetween(h.start, h.end) : null;
          push({ id: `adm:${h.start}`, date: h.start, endDate: h.end, kind: 'hospital', filter: 'hospital',
            marker: { shape: 'diamond', tone: h.is_critical ? 'critical' : 'serious' },
            title: h.reason ? `Hospital stay: ${h.reason.toLowerCase()}` : 'Hospital stay',
            detail: [h.ward !== 'WARD' && h.ward, days != null && `${days} day${days === 1 ? '' : 's'}`].filter(Boolean).join(' · '),
            chips: [{ tone: h.is_critical ? 'critical' : 'serious', text: doctor ? (h.is_critical ? 'CRITICAL' : 'ADMISSION') : h.label }],
            documentId: h.document_id });
        } else {
          push({ id: `lab:${h.start}:${h.analyte}`, date: h.start, kind: 'lab', filter: 'hospital',
            marker: { shape: 'diamond', tone: 'critical' },
            title: doctor ? `${analyteName(h.analyte)} ${fmtNumber(h.value)} ${analyteUnit(h.analyte)}` : `${analyteName(h.analyte)} test result`,
            detail: doctor ? `Critical ${h.direction?.toLowerCase()}` : 'A result your doctor looked at closely',
            chips: [{ tone: 'critical', text: doctor ? 'CRITICAL LAB' : h.label }], documentId: h.document_id });
        }
      });
    }
  }
  // Discharge summaries put the illness on the discharge date: keep it next to its stay.
  items.sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : b.date.localeCompare(a.date)));
  return items;
}

export function groupByYear(items, dobIso) {
  const groups = [];
  for (const it of items) {
    const y = it.date.slice(0, 4);
    let g = groups[groups.length - 1];
    if (!g || g.year !== y) {
      // items arrive newest first, so this is the oldest age reached within that year
      const age = Math.floor(daysBetween(dobIso, it.date) / 365.25);
      g = { year: y, title: `${y} · age ${age < 1 ? 'under 1' : age}`, items: [] };
      groups.push(g);
    }
    g.items.push(it);
  }
  return groups;
}

export const FEED_FILTERS = [
  { key: 'all', label: 'All' }, { key: 'illness', label: 'Illness' },
  { key: 'hospital', label: 'Hospital' }, { key: 'vaccines', label: 'Vaccines' }, { key: 'growth', label: 'Growth' },
];
export const ADULT_FEED_FILTERS = [
  { key: 'all', label: 'All' }, { key: 'illness', label: 'Conditions' }, { key: 'hospital', label: 'Hospital' },
  { key: 'medicines', label: 'Medicines' }, { key: 'vitals', label: 'BP' }, { key: 'vaccines', label: 'Vaccines' },
];
export const feedFilters = (payload) => (isAdult(payload) ? ADULT_FEED_FILTERS : FEED_FILTERS);

// ------------------------------------------------------------------ adults
// Sections shown in the header for this patient
export function sectionsFor(payload) {
  return isAdult(payload)
    ? [{ key: 'overview', label: 'Overview' }, { key: 'timeline', label: 'Timeline' }, { key: 'conditions', label: 'Conditions' },
      { key: 'medicines', label: 'Medicines' }, { key: 'vitals', label: 'Vitals' }, { key: 'vaccines', label: 'Vaccines' }]
    : [{ key: 'overview', label: 'Overview' }, { key: 'timeline', label: 'Timeline' },
      { key: 'growth', label: 'Growth' }, { key: 'vaccines', label: 'Vaccines' }];
}

export function adultTiles(payload) {
  const s = payload.summary;
  const doctor = isDoctor(payload);
  return doctor ? [
    { label: 'Chronic', value: s.chronic_conditions },
    { label: 'Uncontrolled', value: s.uncontrolled_conditions, tone: s.uncontrolled_conditions ? 'critical' : 'good' },
    { label: 'Exacerbations', value: s.flares, tone: s.flares ? 'serious' : null },
    { label: 'Admissions', value: s.hospital_stays, tone: s.readmissions ? 'critical' : s.hospital_stays ? 'serious' : null },
  ] : [
    { label: 'Long-term conditions', value: s.chronic_conditions },
    { label: 'Off target now', value: s.uncontrolled_conditions, tone: s.uncontrolled_conditions ? 'critical' : 'good' },
    { label: 'Medicines now', value: s.active_medications },
    { label: 'Hospital stays', value: s.hospital_stays, tone: s.critical_events ? 'critical' : null },
  ];
}

// One card per long-term condition (complications right after their parent)
export function conditionCards(payload) {
  const doctor = isDoctor(payload);
  const to = payload.period.to;
  const chronic = payload.lanes.filter((l) => l.type === 'chronic');
  const ordered = chronic.filter((l) => !l.parent_lane).flatMap((l) => [l, ...chronic.filter((c) => c.parent_lane === l.id)]);
  return ordered.map((l) => {
    const ep = l.episode;
    const c = l.control_latest;
    const attrs = l.attributes || {};
    const onc = l.kind === 'ONCOLOGY';
    const flares12 = (l.flares || []).filter((f) => daysBetween(f.start, to) <= 365).length;
    return {
      laneId: l.id, label: l.label, child: !!l.parent_lane, oncology: onc,
      since: fmtDate(ep.start), implied: !!ep.implied, codes: (ep.icd10_codes || []).join(', '),
      status: c ? { tone: CONTROL_TONE[c.tone] || 'acute', text: doctor ? c.status : c.label } : { tone: 'info', text: doctor ? 'ACTIVE' : 'Ongoing' },
      reading: c ? (onc ? `${doctor ? 'Status' : 'Latest'}: ${c.label}${attrs.stage ? ` · stage ${attrs.stage}` : ''}`
        : `${analyteName(c.metric)} ${c.value}${analyteUnit(c.metric) ? ` ${analyteUnit(c.metric)}` : c.metric === 'BP' ? ' mmHg' : ''} · ${fmtDate(c.since)}`) : null,
      target: c?.target || null,
      strip: (l.control || []).map((x) => ({ from: x.from, to: x.to, tone: CONTROL_TONE[x.tone] || 'acute' })),
      stripFrom: l.control?.[0]?.from || ep.start, stripTo: to,
      cancer: onc ? [attrs.site, doctor && attrs.histology, doctor && attrs.tnm, doctor && attrs.intent && `${attrs.intent.toLowerCase()} intent`].filter(Boolean).join(' · ') : null,
      flares: (l.flares || []).length ? `${l.flares.length} ${doctor ? 'exacerbation' : 'flare-up'}${l.flares.length === 1 ? '' : 's'}, ${flares12} in the last 12 months` : null,
      flareRecurrent: !!l.flare_recurrence?.is_recurrent,
      procedures: (l.procedures || []).map((pr) => ({ date: fmtDate(pr.date), name: `${pr.name}${pr.cycle && !/cycle/i.test(pr.name) ? ` (cycle ${pr.cycle})` : ''}`, documentId: pr.document_id })),
      medicines: (l.medications || []).filter((m) => m.active).map((m) => `${m.generic}${m.dose ? ` ${m.dose}` : ''}`).join(', '),
    };
  });
}

// ------------------------------------------------------------------ overview
export function attentionItems(payload) {
  const doctor = isDoctor(payload);
  const out = [];
  const imm = payload.lanes.find((l) => l.type === 'immunization');
  (imm?.items || []).filter((r) => r.status === 'OVERDUE').forEach((r) => out.push({
    id: `vax:${r.code}`, tone: 'critical', icon: 'cross', action: 'book',
    title: doctor ? `${r.code} overdue` : `${r.vaccine} vaccine is overdue`,
    detail: doctor ? `${r.vaccine} dose ${r.dose}, due ${fmtDate(r.due_on)} (${r.due_age})` : `Dose ${r.dose} was due on ${fmtDate(r.due_on)}.`,
  }));
  (imm?.items || []).filter((r) => r.status === 'DUE').forEach((r) => out.push({
    id: `vax:${r.code}`, tone: 'warning', icon: 'dot', action: 'book',
    title: doctor ? `${r.code} due` : `${r.vaccine} vaccine is due`, detail: `Due ${fmtDate(r.due_on)}.`,
  }));
  if (isAdult(payload)) {
    // adult vaccines are reminders, not overdue doses: one line for all of them
    const pending = out.filter((o) => o.id.startsWith('vax:'));
    out.splice(0, out.length);
    if (pending.length) {
      out.push({ id: 'vax', tone: 'warning', icon: 'dot', action: 'vaccines',
        title: doctor ? `${pending.length} adult vaccines due` : `${pending.length} vaccine${pending.length > 1 ? 's' : ''} recommended`,
        detail: (imm?.items || []).filter((r) => r.status !== 'GIVEN').map((r) => r.vaccine).join(', ') });
    }
    payload.lanes.filter((l) => l.type === 'chronic' && l.control_latest?.tone === 'critical').forEach((l) => out.unshift({
      id: `ctl:${l.id}`, tone: 'critical', icon: 'diamond', action: 'conditions',
      title: doctor ? `${l.label}: ${l.control_latest.status}` : `${l.label} is off target`,
      detail: `${l.control_latest.metric === 'DISEASE_STATUS' ? l.control_latest.label : `${analyteName(l.control_latest.metric)} ${l.control_latest.value}`} on ${fmtDate(l.control_latest.since)}${l.control_latest.target ? ` · target ${l.control_latest.target}` : ''}.` }));
    (payload.lanes.find((l) => l.type === 'hospital')?.items || []).filter((h) => h.readmission).forEach((h) => out.unshift({
      id: `readm:${h.start}`, tone: 'critical', icon: 'diamond', action: null,
      title: doctor ? 'Readmission within 30 days' : 'Back in hospital within a month', detail: `${fmtDate(h.start)}${h.reason ? ` · ${h.reason}` : ''}` }));
    return out;
  }
  const growth = payload.lanes.find((l) => l.type === 'growth');
  const w = growth?.series.weight_kg || [];
  const last = w[w.length - 1];
  if (last?.flag) out.push({ id: 'growth', tone: 'serious', icon: 'diamond', action: 'growth',
    title: doctor ? `Weight ${last.flag} (z ${last.z})` : 'Latest weight is outside the usual range',
    detail: `Measured ${fmtDate(last.date)}.` });
  return out;
}

// ------------------------------------------------------------------ episode detail
const keyDate = (k) => k.split(':').pop();

export function findLane(payload, laneId) {
  return payload?.lanes.find((l) => l.id === laneId) || null;
}

export function episodeModel(payload, laneId) {
  const lane = findLane(payload, laneId);
  if (!lane) return null;
  const doctor = isDoctor(payload);
  const dob = payload.patient.dob;
  const episodes = (lane.type === 'chronic' ? [lane.episode] : lane.episodes).slice().sort((a, b) => b.start.localeCompare(a.start));
  const rec = lane.recurrence;
  const lines = [];
  const chips = [];
  if (lane.type === 'chronic') {
    chips.push({ tone: 'info', text: doctor ? 'CHRONIC' : 'Ongoing condition' });
    lines.push(doctor ? `Onset ${fmtDate(lane.episode.start)} (age ${lane.episode.onset_age}). ${lane.episode.event_count} encounter(s).`
      : `Ongoing since ${fmtDate(lane.episode.start)}, when ${payload.patient.sex === 'female' ? 'she' : 'he'} was ${lane.episode.onset_age} old.`);
  }
  if (rec?.is_recurrent) {
    chips.push({ tone: 'serious', text: `↻ ${recurrentLabel(doctor)}` });
    const dates = rec.episode_keys.map(keyDate);
    const n = rec.rule.min_count;
    const wm = rec.rule.window_months;
    const window = wm >= 1200 ? 'at any age' : wm % 12 === 0 ? `within ${wm / 12 === 1 ? 'a year' : `${wm / 12} years`}` : `within ${wm} months`;
    if (doctor) {
      const age = rec.age_max_days ? `, age < ${Math.round(rec.age_max_days / 365.25)} y` : '';
      lines.push(`Rule ${rec.group}: ≥${n} episodes ${wm >= 1200 ? 'ever' : `/ ${wm} mo`}${age}. Triggered ${fmtDate(rec.triggered_on)} by episodes on ${dates.map(fmtDate).join(', ')}.`);
      if (rec.clinical_hint) lines.push(`Hint: ${rec.clinical_hint}.`);
    } else {
      lines.push(`${lane.label} came back ${n} times ${window}, between ${fmtMonthYear(dates[0])} and ${fmtMonthYear(dates[dates.length - 1])}.`);
      lines.push(`The clinic is alerted when this happens ${n} times ${window}.`);
    }
  } else if (rec?.context === 'typical for age') {
    lines.push(doctor ? `${rec.episodes_last_12m} episode(s) in 12 months; expected ≤${rec.expected_per_year}/year for age.`
      : `${rec.episodes_last_12m} in the last 12 months. This is typical for ${payload.patient.sex === 'female' ? 'her' : 'his'} age.`);
  }
  if (doctor && episodes.some((e) => e.is_provisional)) chips.push({ tone: 'warning', text: 'PROVISIONAL' });
  // adults: control history, flare-ups, linked procedures and medicines, cancer details
  const control = (lane.control || []).slice().reverse().map((c) => ({
    from: fmtDate(c.from), tone: CONTROL_TONE[c.tone] || 'acute', text: doctor ? c.status : c.label,
    value: c.metric === 'DISEASE_STATUS' ? (doctor ? `stage ${c.value}` : '') : `${analyteName(c.metric)} ${c.value}`, documentId: c.document_id }));
  if (lane.control_latest?.target) lines.push(`${doctor ? 'Target' : 'Aim'}: ${lane.control_latest.target}.`);
  if (lane.flare_recurrence?.is_recurrent) {
    chips.push({ tone: 'serious', text: `↻ ${doctor ? 'RECURRENT EXACERBATIONS' : 'Flare-ups happen often'}` });
    if (doctor && lane.flare_recurrence.clinical_hint) lines.push(`Hint: ${lane.flare_recurrence.clinical_hint}.`);
  }
  if (lane.parent_lane) {
    const parent = findLane(payload, lane.parent_lane);
    if (parent) lines.push(doctor ? `Complication of ${parent.label}.` : `Related to ${parent.label.toLowerCase()}.`);
  }
  if (lane.episode?.implied) lines.push(doctor ? 'Implied by a related event (no separate diagnosis on file).' : 'Known from a related event in your reports.');
  const attrs = lane.attributes || {};
  const cancer = lane.kind === 'ONCOLOGY' ? [
    ['Site', attrs.site], ['Stage', attrs.stage], doctor && ['TNM', attrs.tnm], doctor && ['Histology', attrs.histology],
    doctor && ['Intent', attrs.intent], ['Status', lane.control_latest?.label],
  ].filter((x) => x && x[1]) : [];
  return {
    control, cancer,
    flares: (lane.flares || []).slice().reverse().map((f) => ({ key: f.key, label: f.label, date: fmtDate(f.start), severity: f.peak_severity,
      documentId: f.document_ids?.[0], icd10: (f.icd10_codes || []).join(', ') })),
    procedures: (lane.procedures || []).map((pr) => ({ key: `${pr.date}${pr.name}`, date: fmtRange(pr.date, pr.end), name: `${pr.name}${pr.cycle && !/cycle/i.test(pr.name) ? ` (cycle ${pr.cycle})` : ''}`,
      kind: pr.kind, documentId: pr.document_id })),
    medicines: (lane.medications || []).map((m) => ({ key: `${m.generic}${m.start}`, name: `${m.generic}${m.dose ? ` ${m.dose}` : ''}${m.frequency ? ` ${m.frequency}` : ''}`,
      since: fmtDate(m.start), active: m.active, end: m.active ? null : fmtDate(m.end || m.last_seen) })),
    lane, episodes, recurrence: rec || null, lines, chips, doctor,
    title: lane.label,
    flag: doctor && rec?.is_recurrent ? { id: rec.flag_id, acknowledgedAt: rec.acknowledged_at, hint: rec.clinical_hint } : null,
    rows: episodes.map((e) => ({
      key: e.key, range: fmtRange(e.start, e.end && e.end !== e.start ? e.end : null),
      age: ageOn(dob, e.start), visits: e.event_count, severity: e.peak_severity, severityLabel: e.peak_severity_label,
      documentId: e.document_ids[0], provisional: e.is_provisional, icd10: (e.icd10_codes || []).join(', '),
      events: e.events,
    })),
  };
}

// ------------------------------------------------------------------ doctor
export function reviewQueue(payload) {
  if (!isDoctor(payload)) return [];
  const q = [];
  for (const lane of payload.lanes) {
    const eps = lane.type === 'chronic' ? [lane.episode] : lane.type === 'acute' ? lane.episodes : [];
    eps.forEach((ep) => ep.events.filter((e) => e.is_provisional && !e.verified).forEach((e) => q.push({
      id: `ev:${e.clinical_event_id}`, kind: 'provisional', eventId: e.clinical_event_id, laneId: lane.id,
      title: `${e.text}${e.icd10 ? ` (${e.icd10})` : ''}`, detail: `Provisional · ${fmtDate(e.date)}${e.evidence ? ` · “${e.evidence}”` : ''}`,
      documentId: e.document_id,
    })));
    if (lane.recurrence?.is_recurrent && lane.recurrence.flag_id && !lane.recurrence.acknowledged_at) {
      q.push({ id: `flag:${lane.recurrence.flag_id}`, kind: 'flag', flagId: lane.recurrence.flag_id, laneId: lane.id,
        title: `Recurrent: ${lane.label}`, detail: lane.recurrence.clinical_hint || `Triggered ${fmtDate(lane.recurrence.triggered_on)}` });
    }
  }
  return q;
}

export function problemList(payload) {
  if (!isDoctor(payload)) return [];
  return payload.lanes.filter((l) => l.type === 'chronic' || (l.type === 'acute' && l.is_recurrent)).map((l) => {
    const ep = l.type === 'chronic' ? l.episode : l.episodes[0];
    const codes = l.type === 'chronic' ? l.episode.icd10_codes : [...new Set(l.episodes.flatMap((e) => e.icd10_codes || []))];
    return {
      laneId: l.id, label: l.label, codes: (codes || []).join(', '),
      status: l.type === 'chronic' ? (ep.is_provisional ? 'PROVISIONAL' : 'ACTIVE') : 'RECURRENT',
      since: l.type === 'chronic' ? fmtDate(ep.start) : `${l.episodes.length} episodes`,
      // adults: latest control status, flare count, parent condition (complication)
      control: l.control_latest || null,
      flares: (l.flares || []).length,
      child: !!l.parent_lane,
      implied: !!ep?.implied,
      stage: l.attributes?.stage || null,
    };
  });
}

export function abnormalLabs(payload) {
  return (payload.clinical?.labs || []).map((l) => {
    const lim = l.limits || {};
    const ref = lim.low != null && lim.high != null ? `${lim.low}–${lim.high}` : lim.high != null ? `≤ ${lim.high}` : lim.low != null ? `≥ ${lim.low}` : '';
    return { ...l, name: analyteName(l.analyte), unit: l.unit_raw || analyteUnit(l.analyte), ref,
      // adults: which limits applied (sex-specific or default) and whether the value was calculated (eGFR)
      band: l.limits_key ? l.limits_key.replace('_male', ' · M').replace('_female', ' · F') : l.age_band,
      derived: !!l.is_derived,
      flag: `${l.direction === 'LOW' ? 'L' : 'H'}${l.severity === 'CRITICAL' ? '!!' : ''}` };
  });
}

export function sortRowsByAge(rows) {
  return rows.slice().sort((a, b) => parseISO(a.due_on) - parseISO(b.due_on));
}

export { SEV_RANK };
