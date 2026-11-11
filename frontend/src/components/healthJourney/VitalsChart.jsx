// Adults: blood pressure, weight, BMI and pulse over time, with the reference lines from the API.
// One measure per chart (no dual axes). People can add a home BP reading.
import React, { useEffect, useMemo, useState } from 'react';
import ReactECharts from './EChart';
import { fmtDate } from './shared/format';
import { useChartTokens } from './theme';

const METRICS = [
  { key: 'bp', label: 'Blood pressure' }, { key: 'weight', label: 'Weight' },
  { key: 'bmi', label: 'BMI' }, { key: 'pulse', label: 'Pulse' },
];
const TONE = { good: 'status-good', warning: 'status-warning', serious: 'status-serious', critical: 'status-critical' };
const BP_TEXT = { NORMAL: 'Normal', HIGH_NORMAL: 'High-normal', STAGE1: 'Raised', STAGE2: 'High', CRISIS: 'Very high' };
const BMI_TEXT = { UNDERWEIGHT: 'Underweight', NORMAL: 'Healthy', OVERWEIGHT: 'Overweight', OBESE: 'Obese' };

export default function VitalsChart({ api, patientId, doctor, onChanged }) {
  const t = useChartTokens();
  const [metric, setMetric] = useState('bp');
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState('');
  const load = () => { setData(null); return api.vitals(patientId, metric).then(setData).catch(() => setData({ points: [], error: true })); };
  useEffect(() => { load(); }, [patientId, metric]); // eslint-disable-line react-hooks/exhaustive-deps

  const charts = useMemo(() => {
    if (!data?.points?.length) return [];
    const ts = (d) => new Date(`${d}T00:00:00`).getTime();
    const bp = metric === 'bp';
    const sev = (p) => (p.severity === 'CRITICAL' ? t['status-critical'] : p.severity === 'ABNORMAL' ? t['status-serious'] : t['growth-line']);
    // one chart per measure; blood pressure is two (top number, bottom number) so each can carry its own shaded ranges
    const build = (key, name, color, dashed) => {
      const vals = data.points.map((p) => p[key]).filter((v) => v != null);
      const lo = Math.min(...vals);
      const hi = Math.max(...vals);
      const pad = Math.max(bp ? 10 : 2, (hi - lo) * 0.2);
      const yMin = Math.floor(lo - pad);
      const yMax = Math.ceil(hi + pad);
      const shade = (data.bands || []).filter((b) => !b.series || b.series === key)
        .filter((b) => (b.to == null || b.to > yMin) && (b.from == null || b.from < yMax))
        .map((b) => [
          { yAxis: Math.max(b.from ?? yMin, yMin), name: b.label, itemStyle: { color: t[TONE[b.tone]], opacity: 0.14 },
            label: { show: true, position: 'insideRight', color: t['text-muted'], fontSize: 11 } },
          { yAxis: Math.min(b.to ?? yMax, yMax) },
        ]);
      return {
        title: name,
        option: {
          backgroundColor: 'transparent', animation: false,
          grid: { left: 44, right: 64, top: 16, bottom: 36 },
          tooltip: {
            trigger: 'item', confine: true, backgroundColor: t['surface-1'], borderColor: t.grid, textStyle: { color: t['text-primary'], fontSize: 12 },
            formatter: (p) => {
              const m = p.data.meta;
              return bp ? `<div class="phj-tt-h">${m.systolic}/${m.diastolic} mmHg</div><div>${BP_TEXT[m.category] || ''}</div><div class="phj-tt-k">${fmtDate(m.date)}${m.source === 'MANUAL' ? ' · entered' : ''}</div>`
                : `<div class="phj-tt-h">${m.value} ${data.unit}</div>${m.category && metric === 'bmi' ? `<div>${BMI_TEXT[m.category] || ''}</div>` : ''}<div class="phj-tt-k">${fmtDate(m.date)}</div>`;
            },
          },
          xAxis: { type: 'time', axisLabel: { color: t['text-muted'], hideOverlap: true }, axisLine: { lineStyle: { color: t.axis } }, splitLine: { show: false } },
          yAxis: { type: 'value', min: yMin, max: yMax, name: data.unit, nameTextStyle: { color: t['text-muted'] }, axisLabel: { color: t['text-muted'] }, splitLine: { lineStyle: { color: t.grid } } },
          series: [{
            name, type: 'line', symbolSize: 8, z: 3, itemStyle: { color },
            data: data.points.filter((p) => p[key] != null).map((p) => ({ value: [ts(p.date), p[key]], meta: p, itemStyle: { color: bp ? sev(p) : color } })),
            lineStyle: { color, width: 2, type: dashed ? 'dashed' : 'solid' },
            markArea: { silent: true, data: shade },
            markLine: {
              silent: true, symbol: 'none', label: { color: t['text-muted'], fontSize: 10, formatter: '{b}' },
              lineStyle: { color: t['status-serious'], type: 'dashed', width: 1 },
              // the shaded bands already mark these limits: dashed lines only where there are no bands
              data: shade.length ? [] : (data.reference_lines || []).filter((r) => !bp || r.series === key).map((r) => ({ yAxis: r.value, name: r.label })),
            },
          }],
        },
      };
    };
    return bp
      ? [build('systolic', 'Systolic (top number)', t['growth-line']), build('diastolic', 'Diastolic (bottom number)', t['text-secondary'])]
      : [build('value', METRICS.find((m) => m.key === metric).label, t['growth-line'])];
  }, [data, metric, t]);

  const last = data?.points?.[data.points.length - 1];
  const submit = async (e) => {
    e.preventDefault();
    try {
      await api.addVital(patientId, { measured_on: form.date, systolic: Number(form.sys), diastolic: Number(form.dia), pulse: form.pulse ? Number(form.pulse) : null });
      setForm(null); setMsg('Reading saved'); await load(); onChanged?.();
    } catch (err) {
      const d = err.response?.data;
      setMsg((d && (d.non_field_errors?.[0] || Object.values(d)[0]?.[0])) || 'Could not save the reading.');
    }
  };

  return (
    <section className="phj-card" aria-labelledby="vit-h">
      <div className="phj-row phj-between">
        <h3 id="vit-h" className="phj-h3">{doctor ? 'Vitals' : 'Blood pressure and weight'}</h3>
        <div className="phj-seg" role="tablist" aria-label="Measure">
          {METRICS.map((m) => <button key={m.key} role="tab" aria-selected={metric === m.key} className={metric === m.key ? 'on' : ''} onClick={() => setMetric(m.key)}>{m.label}</button>)}
        </div>
      </div>
      {!data && <div className="phj-skeleton" style={{ height: 280 }} />}
      {data && !data.points.length && <p className="phj-muted">No readings yet. They are picked up from prescriptions{metric === 'bp' ? ', or add one below' : ''}.</p>}
      {last && (
        <p className="phj-cond-line">
          Latest: <strong>{metric === 'bp' ? `${last.systolic}/${last.diastolic} mmHg` : `${last.value} ${data.unit}`}</strong>
          {metric === 'bp' && last.category ? ` · ${doctor ? last.category : BP_TEXT[last.category]}` : ''}
          {metric === 'bmi' && last.category ? ` · ${BMI_TEXT[last.category]}` : ''}
          <span className="phj-muted"> · {fmtDate(last.date)}</span>
        </p>
      )}
      {charts.map((c) => (
        <div key={c.title}>
          {charts.length > 1 && <h4 className="phj-h4">{c.title}</h4>}
          <ReactECharts option={c.option} notMerge style={{ height: charts.length > 1 ? 230 : 300, width: '100%' }} aria-label={`${c.title} over time`} />
        </div>
      ))}
      {charts.length > 0 && data?.bands?.length > 0 && <p className="phj-note">Shaded bands show the ranges: green is healthy, amber is borderline, orange and red are raised.</p>}
      {data?.reference_note && <p className="phj-note">{data.reference_note}.</p>}
      {metric === 'bp' && (form ? (
        <form className="phj-form" onSubmit={submit} aria-label="Add a blood pressure reading">
          <label className="phj-field">Date<input id="bp-date" required type="date" max={new Date().toISOString().slice(0, 10)} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
          <label className="phj-field">Systolic<input id="bp-sys" required type="number" min="50" max="300" value={form.sys} onChange={(e) => setForm({ ...form, sys: e.target.value })} /></label>
          <label className="phj-field">Diastolic<input id="bp-dia" required type="number" min="20" max="200" value={form.dia} onChange={(e) => setForm({ ...form, dia: e.target.value })} /></label>
          <label className="phj-field">Pulse<input id="bp-pulse" type="number" min="20" max="250" value={form.pulse} onChange={(e) => setForm({ ...form, pulse: e.target.value })} /></label>
          <button className="phj-btn phj-btn-primary" type="submit">Save</button>
          <button className="phj-btn" type="button" onClick={() => setForm(null)}>Cancel</button>
        </form>
      ) : <button type="button" className="phj-btn" style={{ justifySelf: 'start' }} onClick={() => { setMsg(''); setForm({ date: new Date().toISOString().slice(0, 10), sys: '', dia: '', pulse: '' }); }}>Add a BP reading</button>)}
      {msg && <p className="phj-muted" role="status">{msg}</p>}
    </section>
  );
}
