// Swimlane health-journey timeline (ECharts custom series).
import React, { useMemo, useState } from 'react';
import ReactECharts from './EChart';
import {
  DAY_MS, GROWTH_FLAG_STYLE, SEVERITY_STYLE, VACCINE_STYLE, formatAgeDays, toMs, useChartTokens,
} from './theme';
import { analyteName } from './shared/format';

const BAR_H = 12;
const DOT_R = 6;
const TONE_TOKEN = { good: 'status-good', warning: 'status-warning', critical: 'status-critical', info: 'chronic', acute: 'acute' };
const BP_TOKEN = { NORMAL: 'acute', ABNORMAL: 'status-serious', CRITICAL: 'status-critical' };

// ---------------------------------------------------------------- data -> items
function buildItems(payload, axisMode) {
  const dobMs = toMs(payload.patient.dob);
  const periodEnd = toMs(payload.period.to);
  const adult = payload.profile === 'adult';
  const x = (iso) => (axisMode === 'age' ? (toMs(iso) - dobMs) / DAY_MS : toMs(iso));
  const items = [];
  const push = (lane, start, end, shape, token, meta) =>
    items.push({ value: [x(start), x(end || start), lane, shape, token], meta });

  payload.lanes.forEach((lane, i) => {
    switch (lane.type) {
      case 'birth': {
        const b = lane.items[0];
        push(i, payload.patient.dob, null, b.nicu_admission ? 'diamond' : 'dot',
          b.nicu_admission ? 'status-serious' : 'text-secondary', { kind: 'birth', ...b });
        break;
      }
      case 'growth': {
        // one marker per measurement date, coloured by the worst flag of that day
        const byDate = {};
        Object.entries(lane.series).forEach(([ind, pts]) => pts.forEach((p) => {
          (byDate[p.date] ||= { date: p.date, readings: {} }).readings[ind] = p;
        }));
        Object.values(byDate).forEach((d) => {
          const flags = Object.values(d.readings).map((r) => r.flag).filter(Boolean);
          const worst = flags.find((f) => f.startsWith('SEVERE')) || flags[0];
          push(i, d.date, null, worst ? 'diamond' : 'dot',
            worst ? GROWTH_FLAG_STYLE[worst].token : 'growth-line', { kind: 'growth', ...d, worst });
        });
        lane.alerts.forEach((a) => push(i, a.from, a.to, 'band', 'status-serious', { kind: 'faltering', ...a }));
        break;
      }
      case 'immunization': {
        // one mark per day (6 doses are usually given together); worst status wins
        const rank = { OVERDUE: 0, DUE: 1, UPCOMING: 2, SCHEDULED: 3, GIVEN: 4 };
        const byDate = {};
        lane.items.forEach((r) => { (byDate[r.date] ||= []).push(r); });
        Object.entries(byDate).forEach(([d, rows]) => {
          const worst = rows.reduce((a, b) => (rank[b.status] < rank[a.status] ? b : a));
          const st = VACCINE_STYLE[worst.status] || VACCINE_STYLE.SCHEDULED;
          push(i, d, null, st.shape, st.token, { kind: 'vaccines', date: d, rows, document_id: worst.document_id });
        });
        break;
      }
      case 'chronic': {
        function addChronic(ep) {
          const end = ep.end || payload.period.to;
          items.push({
            value: [x(ep.start), axisMode === 'age' ? (Math.min(toMs(end), periodEnd) - dobMs) / DAY_MS
              : Math.min(toMs(end), periodEnd), i, adult && ep.is_provisional ? 'pbar' : 'bar', 'chronic'],
            meta: { kind: 'chronic', label: lane.label, ...ep, attributes: lane.attributes, control_latest: lane.control_latest },
          });
          ep.events.forEach((e) => push(i, e.date, null, 'tick',
            SEVERITY_STYLE[e.severity]?.token || 'text-primary', { kind: 'visit', label: lane.label, ...e }));
        }
        (lane.episodes || [lane.episode]).forEach(addChronic);
        // adults: control band under the bar (green on target, amber close, red off target), flare-ups and procedures on the condition's lane
        const clamp = (iso) => (toMs(iso) > periodEnd ? payload.period.to : iso);
        (lane.control || []).forEach((c) => push(i, c.from, clamp(c.to), 'cband', TONE_TOKEN[c.tone] || 'acute',
          { label: lane.label, ...c, kind: 'control' }));
        (lane.flares || []).forEach((f) => push(i, f.start, null, f.peak_severity === 'CRITICAL' ? 'diamond' : 'flare',
          f.peak_severity === 'CRITICAL' ? 'status-critical' : 'status-serious',
          { parent: lane.label, recurrent: !!lane.flare_recurrence, ...f, kind: 'flare' }));
        (lane.procedures || []).forEach((p) => push(i, p.date, p.end, p.end ? 'pband' : 'square', 'text-primary',
          { ...p, kind: 'procedure' }));
        break;
      }
      case 'vitals':
        lane.items.filter((v) => v.bp).forEach((v) => push(i, v.date, null, v.severity === 'CRITICAL' ? 'diamond' : 'dot',
          BP_TOKEN[v.severity] || 'acute', { ...v, kind: 'vital' }));
        break;
      case 'medication':
        lane.items.forEach((c) => {
          const end = c.end || payload.period.to;
          push(i, c.start, toMs(end) > periodEnd ? payload.period.to : end, 'mbar', c.active ? 'text-secondary' : 'text-muted',
            { ...c, kind: 'medication' });
          (c.dose_changes || []).forEach((d) => push(i, d.date, null, 'tick', 'text-primary', { generic: c.generic, ...d, kind: 'dose' }));
        });
        break;
      case 'procedure':
        lane.items.forEach((p) => push(i, p.date, p.end, p.end ? 'pband' : 'square', 'text-primary', { ...p, kind: 'procedure' }));
        break;
      case 'acute':
        lane.episodes.forEach((ep) => {
          const st = SEVERITY_STYLE[ep.peak_severity] || SEVERITY_STYLE.NORMAL;
          const multiDay = ep.end && ep.end !== ep.start;
          push(i, ep.start, multiDay ? ep.end : null, multiDay ? 'span' : st.shape, st.token,
            { kind: 'acute', label: lane.label, recurrent: lane.is_recurrent, ...ep });
        });
        break;
      case 'hospital':
        lane.items.forEach((h) => {
          const token = h.is_critical ? 'status-critical' : 'status-serious';
          if (h.kind === 'ADMISSION') push(i, h.start, h.end || h.start, 'stay', token, { kind: 'admission', ...h });
          else push(i, h.start, null, 'diamond', token, { kind: 'lab', ...h });
        });
        break;
      default:
    }
  });
  return items;
}

// ---------------------------------------------------------------- shapes
function shapeFor(shape, cx, cy, x1, color, surface) {
  const ring = { stroke: surface, lineWidth: 2 };   // 2px surface ring on overlapping marks
  switch (shape) {
    case 'bar':
      return { type: 'rect', shape: { x: cx, y: cy - BAR_H / 2, width: Math.max(x1 - cx, 6), height: BAR_H, r: 4 },
        style: { fill: color, ...ring } };
    case 'span':      // an illness that lasted days, and
    case 'stay': {    // a hospital stay: a bar when it is long enough to see, else the same round or diamond mark as a one-day event (never a squashed oval)
      const w = x1 - cx;
      if (w >= 2 * DOT_R) return shapeFor('bar', cx, cy, x1, color, surface);
      return shapeFor(shape === 'stay' ? 'diamond' : 'dot', cx + w / 2, cy, x1, color, surface);
    }
    case 'pbar':   // provisional chronic: outline only
      return { type: 'rect', shape: { x: cx, y: cy - BAR_H / 2, width: Math.max(x1 - cx, 6), height: BAR_H, r: 4 },
        style: { fill: surface, stroke: color, lineWidth: 1.5, lineDash: [3, 2] } };
    case 'cband':  // control band just under a chronic bar
      return { type: 'rect', shape: { x: cx, y: cy + BAR_H / 2 + 2, width: Math.max(x1 - cx, 3), height: 4, r: 2 },
        style: { fill: color } };
    case 'mbar':   // medicine course: thinner than a condition bar
      return { type: 'rect', shape: { x: cx, y: cy - 4, width: Math.max(x1 - cx, 6), height: 8, r: 4 },
        style: { fill: color, ...ring } };
    case 'pband':  // procedure with a duration (radiotherapy, weekly chemotherapy)
      return { type: 'rect', shape: { x: cx, y: cy - 3, width: Math.max(x1 - cx, 6), height: 6, r: 1 },
        style: { fill: color, opacity: 0.85 } };
    case 'square':
      return { type: 'rect', shape: { x: cx - 4.5, y: cy - 4.5, width: 9, height: 9 }, style: { fill: color, ...ring } };
    case 'flare':   // flare-up: triangle on the condition bar
      return { type: 'polygon', shape: { points: [[cx, cy - 7], [cx + 6.5, cy + 5], [cx - 6.5, cy + 5]] }, style: { fill: color, stroke: surface, lineWidth: 1.5 } };
    case 'band':
      return { type: 'rect', shape: { x: cx, y: cy - BAR_H, width: Math.max(x1 - cx, 6), height: BAR_H * 2, r: 4 },
        style: { fill: color, opacity: 0.18 }, z2: -1 };
    case 'diamond': {
      const r = DOT_R + 1;
      return { type: 'polygon', shape: { points: [[cx, cy - r], [cx + r, cy], [cx, cy + r], [cx - r, cy]] },
        style: { fill: color, ...ring } };
    }
    case 'ring':
      return { type: 'circle', shape: { cx, cy, r: DOT_R - 1 }, style: { fill: surface, stroke: color, lineWidth: 2 } };
    case 'tick':
      return { type: 'rect', shape: { x: cx - 1, y: cy - BAR_H / 2 - 4, width: 2, height: BAR_H + 8 },
        style: { fill: color } };
    case 'check':
      return { type: 'group', children: [
        { type: 'circle', shape: { cx, cy, r: DOT_R }, style: { fill: color, ...ring } },
        { type: 'polyline', shape: { points: [[cx - 3, cy], [cx - 1, cy + 2.5], [cx + 3.5, cy - 2.5]] },
          style: { stroke: surface, lineWidth: 1.6, fill: 'none' } }] };
    case 'cross':
      return { type: 'group', children: [
        { type: 'circle', shape: { cx, cy, r: DOT_R }, style: { fill: color, ...ring } },
        { type: 'line', shape: { x1: cx - 2.5, y1: cy - 2.5, x2: cx + 2.5, y2: cy + 2.5 }, style: { stroke: surface, lineWidth: 1.6 } },
        { type: 'line', shape: { x1: cx + 2.5, y1: cy - 2.5, x2: cx - 2.5, y2: cy + 2.5 }, style: { stroke: surface, lineWidth: 1.6 } }] };
    default:
      return { type: 'circle', shape: { cx, cy, r: DOT_R }, style: { fill: color, ...ring } };
  }
}

// ---------------------------------------------------------------- tooltip text
function tooltipHtml(m, axisLabel, adult) {
  const row = (k, v) => (v == null || v === '' || v === false ? '' : `<div><span class="phj-tt-k">${k}</span> ${v}</div>`);
  const head = (t) => `<div class="phj-tt-h">${t}</div>`;
  switch (m.kind) {
    case 'control':
      return head(m.label) + row('Status', m.label === m.status ? m.status : `${m.label}`) + row('Based on', m.metric && m.metric !== 'DISEASE_STATUS' && `${analyteName(m.metric)} ${m.value ?? ''}`)
        + row('Target', m.target) + row('From', `${m.from} → ${m.to}`);
    case 'flare':
      return head(`${m.label} (${m.parent})`) + row('Date', m.end && m.end !== m.start ? `${m.start} → ${m.end}` : m.start)
        + row('', m.peak_severity_label !== 'NORMAL' ? m.peak_severity_label : '') + (m.recurrent ? row('', 'Happens often') : '')
        + row('ICD-10', m.icd10_codes?.join(', '));
    case 'procedure':
      return head(m.name) + row('Date', m.end ? `${m.date} → ${m.end}` : m.date) + row('Cycle', m.cycle) + row('', m.details);
    case 'medication':
      return head(m.generic) + row('Class', m.drug_class) + row('Dose', [m.dose, m.frequency].filter(Boolean).join(' · '))
        + row('Since', m.start) + row(m.active ? 'Status' : 'Until', m.active ? 'Taking now' : (m.end || m.last_seen))
        + (m.dose_changes?.length ? row('Changes', m.dose_changes.map((d) => `${d.date}: ${d.from} → ${d.to}`).join('<br>')) : '');
    case 'dose':
      return head(`${m.generic}: dose changed`) + row('Date', m.date) + row('', `${m.from} → ${m.to}`);
    case 'vital':
      return head(`BP ${m.bp} mmHg`) + row('Date', m.date) + row('Pulse', m.pulse) + row('SpO₂', m.spo2 && `${m.spo2}%`)
        + row('', m.bp_category && m.bp_category.replace('_', ' ').toLowerCase());
    case 'birth':
      return head('Birth') + row('Gestation', m.gestation_weeks && `${m.gestation_weeks} weeks${m.preterm ? ' (preterm)' : ''}`)
        + row('Birth weight', m.birth_weight_kg && `${m.birth_weight_kg} kg`) + row('NICU', m.nicu_admission ? `${m.nicu_days ?? '?'} days` : 'No');
    case 'growth':
      return head(`Growth · ${m.date}`) + Object.entries(m.readings).map(([k, r]) =>
        row({ weight_kg: 'Weight', height_cm: 'Height', head_circ_cm: 'Head', bmi: 'BMI' }[k],
          `${r.value} ${k === 'weight_kg' ? 'kg' : k === 'bmi' ? '' : 'cm'} · ${r.percentile != null ? `${r.percentile}th centile` : (adult ? '' : 'no reference chart for this age')}${r.flag ? ` · ${GROWTH_FLAG_STYLE[r.flag].label}` : ''}`)).join('');
    case 'faltering':
      return head('Weight dropped across centiles') + row('From', m.from) + row('To', m.to) + row('Change', `${m.drop} SD`);
    case 'vaccines':
      return head(`Vaccines · ${m.date}`) + m.rows.map((r) => row(
        `${(VACCINE_STYLE[r.status] || VACCINE_STYLE.SCHEDULED).icon} ${r.status_label}`,
        `${r.vaccine}${adult ? '' : ` dose ${r.dose}`}${r.status === 'GIVEN' ? '' : ` (due ${r.due_age})`}${r.late ? ' · late' : ''}`)).join('');
    case 'chronic':
      return head(m.label) + row('Since', `${m.start} (age ${m.onset_age})`) + row('Visits', m.event_count) + row('Status', m.control_latest ? `${m.control_latest.label}${m.control_latest.value ? ` (${m.control_latest.value})` : ''}` : 'Ongoing')
        + row('Stage', m.attributes?.stage) + row('Type', m.attributes?.histology);
    case 'visit':
      return head(`${m.label} – visit`) + row('Date', `${m.date} (${m.age_label})`) + row('Noted as', m.text);
    case 'acute':
      return head(m.label) + row('Date', m.end && m.end !== m.start ? `${m.start} → ${m.end}` : m.start)
        + row('Age', m.onset_age) + row('Visits', m.event_count) + row('', m.peak_severity_label !== 'NORMAL' ? m.peak_severity_label : '')
        + (m.recurrent ? row('', 'Happens often') : '');
    case 'admission':
      return head(m.label) + row('Ward', m.ward) + row('Dates', `${m.start}${m.end ? ` → ${m.end}` : ''}`) + row('Reason', m.reason)
        + (m.readmission ? row('', 'Back in hospital within 30 days') : '');
    case 'lab':
      return head(m.label) + row('Test', m.analyte.replace(/_/g, ' ').toLowerCase()) + row('Value', `${m.value} (${m.direction?.toLowerCase()})`) + row('Date', m.start);
    default:
      return axisLabel;
  }
}


// ---------------------------------------------------------------- adults: lanes grouped into five categories
// An adult can have a dozen conditions, medicines and events. Each category is one row when collapsed (all its marks
// on that row) and a heading plus its own lanes when expanded. Children keep one lane per row.
const GROUPS = [
  { key: 'conditions', label: 'Conditions' },
  { key: 'medicines', label: 'Medicines' },
  { key: 'hospital', label: 'Procedures & hospital' },
  { key: 'other', label: 'Other health events' },
];
const GROUP_OF = {
  chronic: 'conditions', medication: 'medicines', procedure: 'hospital', hospital: 'hospital',
  acute: 'other', immunization: 'other', birth: 'other',
};
const START_COLLAPSED = ['medicines', 'hospital', 'other'];
const HEADER = /^[▾▸] /;
const laneLabel = (l) => `${l.parent_lane ? '↳ ' : ''}${l.label}${l.is_recurrent || l.flare_recurrence ? '  ↻' : ''}`;

function layoutRows(payload, hidden, collapsed) {
  const lanes = payload.lanes;
  if (payload.profile !== 'adult') return { rows: lanes.map((l, i) => ({ label: laneLabel(l), lane: i })), rowOf: lanes.map((_, i) => i), groups: [] };
  const rows = [];
  const rowOf = lanes.map(() => -1);
  const groups = [];
  GROUPS.forEach((g) => {
    const idx = lanes.map((l, i) => (GROUP_OF[l.type] === g.key ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) return;
    groups.push(g);
    if (hidden.has(g.key)) return;
    if (collapsed.has(g.key)) {
      const r = rows.push({ label: `▸ ${g.label} · ${idx.length}`, group: g.key }) - 1;
      idx.forEach((i) => { rowOf[i] = r; });
      return;
    }
    rows.push({ label: `▾ ${g.label}`, group: g.key });
    idx.forEach((i) => { rowOf[i] = rows.push({ label: laneLabel(lanes[i]), lane: i }) - 1; });
  });
  return { rows, rowOf, groups };
}

// ---------------------------------------------------------------- component
export default function TimelineChart({ payload, axisMode = 'age', onOpenDocument }) {
  const t = useChartTokens();
  const adult = payload.profile === 'adult';
  const [hidden, setHidden] = useState(() => new Set());
  const [collapsed, setCollapsed] = useState(() => new Set(START_COLLAPSED));
  const flip = (set, key) => { const n = new Set(set); if (n.has(key)) n.delete(key); else n.add(key); return n; };
  const lay = useMemo(() => layoutRows(payload, hidden, collapsed), [payload, hidden, collapsed]);
  const option = useMemo(() => {
    const items = buildItems(payload, axisMode)
      .filter((it) => lay.rowOf[it.value[2]] >= 0)
      .map((it) => ({ ...it, value: [it.value[0], it.value[1], lay.rowOf[it.value[2]], it.value[3], it.value[4]] }));
    const lanes = lay.rows.map((r) => r.label);
    const laneTips = Object.fromEntries(lay.rows.filter((r) => r.lane != null).map((r) => [r.label, payload.lanes[r.lane]]));
    const esc = (v) => String(v ?? '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const axisTip = (p) => {
      const l = laneTips[p.name];
      return l && l.full_label ? `<b>${esc(l.full_label)}</b>${l.codes?.length ? `<br/>${esc(l.codes.join(', '))}` : ''}` : esc(p.name);
    };
    const dobMs = toMs(payload.patient.dob);
    const yearOnly = adult && (toMs(payload.period.to) - toMs(payload.period.from)) / DAY_MS / 30.4375 > 72;
    const xFmt = axisMode === 'age' ? (v) => (v < 1 ? 'Birth' : formatAgeDays(v))
      : (v) => new Date(v).toLocaleDateString('en-IN', yearOnly ? { year: 'numeric' } : { month: 'short', year: 'numeric' });
    const xMin = axisMode === 'age' ? Math.max(0, (toMs(payload.period.from) - dobMs) / DAY_MS) : toMs(payload.period.from);
    const xMax = axisMode === 'age' ? (toMs(payload.period.to) - dobMs) / DAY_MS : toMs(payload.period.to);
    // age axis ticks on whole months: 1, 3, 6 or 12-month steps depending on span
    const spanM = (xMax - xMin) / 30.4375;
    const narrow = typeof window !== 'undefined' && window.innerWidth < 600;
    const baseStep = spanM <= 8 ? 1 : spanM <= 30 ? 3 : spanM <= 72 ? 6 : adult ? (spanM <= 180 ? 12 : spanM <= 480 ? 60 : 120) : spanM <= 144 ? 12 : 24;
    const stepM = narrow ? baseStep * 2 : baseStep;
    const zoomable = spanM > 36;                         // a long history can be zoomed and panned
    const marks = items.map((it) => it.value[0]);
    const twoYears = 24 * 30.4375;
    const openOnTwoYears = axisMode === 'age' && zoomable && marks.length > 0 && marks.filter((v) => v <= twoYears).length / marks.length >= 0.6;
    const zoomEnd = openOnTwoYears ? Math.min(100, Math.max(5, ((twoYears - xMin) / (xMax - xMin)) * 100)) : 100;
    const xMinAxis = axisMode === 'age' ? Math.floor(xMin / (stepM * 30.4375)) * stepM * 30.4375 : xMin;

    return {
      backgroundColor: 'transparent',
      animation: false,
      // the age bar (zoom slider) sits on top of the chart, the age scale right under it
      grid: { left: narrow ? 104 : 220, right: narrow ? 16 : 36, top: zoomable ? 70 : 40, bottom: 16 },
      dataZoom: zoomable ? [
        { type: 'inside', xAxisIndex: 0, filterMode: 'none', start: 0, end: zoomEnd },
        { type: 'slider', xAxisIndex: 0, filterMode: 'none', start: 0, end: zoomEnd, height: 22, top: 6, brushSelect: false, borderColor: t.grid,
          fillerColor: t['band-inner'], textStyle: { color: t['text-muted'], fontSize: 12 }, labelFormatter: (v) => xFmt(v) },
      ] : undefined,
      tooltip: {
        trigger: 'item', confine: true,
        backgroundColor: t['surface-1'], borderColor: t.grid, textStyle: { color: t['text-primary'], fontSize: 13 },
        extraCssText: 'box-shadow: 0 8px 24px rgba(0,0,0,0.14); border-radius: 10px; padding: 10px 12px;',
        formatter: (p) => tooltipHtml(p.data.meta, xFmt(p.value[0]), payload.profile === 'adult'),
      },
      xAxis: {
        type: axisMode === 'age' ? 'value' : 'time', position: 'top', min: xMinAxis, max: xMax,
        ...(axisMode === 'age' ? { interval: stepM * 30.4375 } : {}),
        axisLabel: { color: t['text-muted'], fontSize: 13, formatter: xFmt, hideOverlap: true, showMaxLabel: false },
        axisLine: { lineStyle: { color: t.axis } },
        splitLine: { show: true, lineStyle: { color: t.grid, width: 1 } },
      },
      yAxis: {
        type: 'category', data: lanes, inverse: true,
        triggerEvent: true, tooltip: { show: true, confine: true, formatter: axisTip },
        axisTick: { show: false }, axisLine: { show: false },
        axisLabel: { color: t['text-secondary'], fontSize: narrow ? 12 : 14, fontWeight: 500, width: narrow ? 96 : 200, overflow: 'truncate',
          formatter: (v) => (HEADER.test(v) ? `{h|${v}}` : v), rich: { h: { fontWeight: 700, color: t['text-primary'] } } },
        splitLine: { show: true, lineStyle: { color: t.grid, width: 1 } },
        splitArea: { show: true, areaStyle: { color: ['transparent', t['band-outer']] } },
      },
      series: [{
        type: 'custom',
        clip: true,
        encode: { x: [0, 1], y: 2 },
        data: items,
        renderItem: (params, api) => {
          const [x0, cy] = api.coord([api.value(0), api.value(2)]);
          const [x1] = api.coord([api.value(1), api.value(2)]);
          const cs = params.coordSys;
          const isSpan = ['bar', 'band', 'span', 'stay'].includes(api.value(3));
          const px = isSpan ? x0 : Math.min(Math.max(x0, cs.x + 7), cs.x + cs.width - 7);      // a point mark never sits half outside the plot
          return shapeFor(api.value(3), px, cy, x1, t[api.value(4)] || t['text-primary'], t['surface-1']);
        },
      }],
    };
  }, [payload, axisMode, t, lay, adult]);

  const zoomable = (toMs(payload.period.to) - toMs(payload.period.from)) / DAY_MS / 30.4375 > 36;
  const height = 56 + lay.rows.length * 46 + (zoomable ? 38 : 0);
  const toggleGroup = (key) => setCollapsed((c) => flip(c, key));
  const allOpen = collapsed.size === 0;
  const onClick = (e) => {
    if (e.componentType === 'yAxis') { const g = lay.rows.find((r) => r.label === e.value)?.group; if (g) toggleGroup(g); return; }
    const id = e.data?.meta?.document_id;
    if (id && onOpenDocument) onOpenDocument(id);
  };
  return (
    <>
      {adult && (
        <div className="phj-cats" role="group" aria-label="Show categories">
          {lay.groups.map((g) => (
            <button key={g.key} type="button" className={`phj-cat${hidden.has(g.key) ? '' : ' on'}`} aria-pressed={!hidden.has(g.key)}
              onClick={() => setHidden((h) => flip(h, g.key))}>{g.label}</button>
          ))}
          <button type="button" className="phj-link" onClick={() => setCollapsed(allOpen ? new Set(GROUPS.map((g) => g.key)) : new Set())}>
            {allOpen ? 'Collapse all' : 'Expand all'}
          </button>
        </div>
      )}
    <ReactECharts
      option={option}
      notMerge
      style={{ height, width: '100%' }}
      onEvents={{ click: onClick }}
      aria-label="Health timeline chart"
    />
    </>
  );
}

export { buildItems };
