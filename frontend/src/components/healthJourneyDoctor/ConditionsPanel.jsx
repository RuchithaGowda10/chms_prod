// Long-term conditions at a glance (adults, and children with a chronic condition).
// One card per condition: how well it is controlled now, the history of control as a strip,
// flare-ups, related problems, medicines and procedures linked to it. Doctors also see codes,
// the rule behind each status and the raw values.
import React, { useState } from 'react';
import { fmtDate } from './shared/format';

const TONE_CLASS = { good: 'good', warning: 'warning', critical: 'critical', info: 'info', acute: '' };
const METRIC_NAME = {
  HBA1C_PCT: 'HbA1c', BP: 'BP', EGFR_ML_MIN: 'eGFR', LDL_MG_DL: 'LDL', TSH_MIU_L: 'TSH',
  FLARES_12M: 'Flare-ups in 12 months', DISEASE_STATUS: 'Stage',
};
const METRIC_UNIT = { HBA1C_PCT: '%', BP: 'mmHg', EGFR_ML_MIN: 'mL/min', LDL_MG_DL: 'mg/dL', TSH_MIU_L: 'mIU/L' };

function ControlStrip({ segs, from, to, doctor }) {
  const [hover, setHover] = useState(null);
  if (!segs?.length) return null;
  const t0 = new Date(from).getTime();
  const span = Math.max(new Date(to).getTime() - t0, 1);
  const reading = (s) => (s.metric === 'DISEASE_STATUS' ? (s.value ? `stage ${s.value}` : '')
    : `${METRIC_NAME[s.metric] || s.metric} ${s.value}${METRIC_UNIT[s.metric] ? ` ${METRIC_UNIT[s.metric]}` : ''}`);
  return (
    <div className="dhj-cwrap" tabIndex={0} onMouseLeave={() => setHover(null)} aria-label="Control over time. Hover or focus to see every past value.">
      <div className="dhj-cstrip" role="img"
        aria-label={`Control over time: ${segs.map((s) => `${s.label} from ${s.from}`).join(', ')}`}>
        {segs.map((s, i) => {
          const left = ((new Date(s.from).getTime() - t0) / span) * 100;
          const width = Math.max(((new Date(s.to).getTime() - new Date(s.from).getTime()) / span) * 100, 0.8);
          return <i key={s.from} className={`dhj-cseg ${TONE_CLASS[s.tone] || ''}${hover === i ? ' hot' : ''}`} style={{ left: `${Math.max(left, 0)}%`, width: `${width}%` }}
            onMouseEnter={() => setHover(i)} />;
        })}
      </div>
      <div className="dhj-cpop" role="tooltip">
        <div className="dhj-cpop-h">Past readings{segs[0]?.target ? ` · target ${segs[0].target}` : ''}</div>
        {segs.map((s, i) => ({ s, i })).reverse().map(({ s, i }) => (
          <div key={s.from} className={`dhj-cpop-row${hover === i ? ' hot' : ''}`}>
            <span className="dhj-mono">{fmtDate(s.from)}</span>
            <span>{reading(s)}</span>
            <span className={`dhj-badge ${TONE_CLASS[s.tone] || ''}`}>{doctor ? s.status : s.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ConditionCard({ lane, doctor, payload, onOpenDocument, isChild }) {
  const ep = lane.episode;
  const ctl = lane.control_latest;
  const flares12 = (lane.flares || []).filter((f) => (new Date(payload.period.to) - new Date(f.start)) / 864e5 <= 365);
  const attrs = lane.attributes || {};
  const onc = lane.kind === 'ONCOLOGY';
  return (
    <article className={`dhj-cond ${isChild ? 'dhj-cond-child' : ''}`} aria-labelledby={`c-${lane.id}`}>
      <div className="dhj-row dhj-between">
        <div>
          <h4 id={`c-${lane.id}`} className="dhj-h4">{isChild ? '↳ ' : ''}{lane.label}</h4>
          <div className="dhj-muted">
            Since {fmtDate(ep.start)}{ep.implied ? (doctor ? ' (implied from a related event)' : ' (known from a related event)') : ''}
            {doctor && ep.icd10_codes?.length ? <span className="dhj-mono"> · {ep.icd10_codes.join(', ')}</span> : null}
          </div>
        </div>
        {ctl ? <span className={`dhj-badge ${TONE_CLASS[ctl.tone] || ''}`}>{doctor ? ctl.status : ctl.label}</span>
          : <span className="dhj-badge">{doctor ? (ep.is_provisional ? 'PROVISIONAL' : 'ACTIVE') : 'Ongoing'}</span>}
      </div>

      {ctl && (
        <p className="dhj-cond-line">
          {onc ? <>{doctor ? 'Disease status' : 'Latest status'}: <strong>{ctl.label}</strong>{attrs.stage ? ` · stage ${attrs.stage}` : ''}</>
            : <>{METRIC_NAME[ctl.metric] || ctl.metric}: <strong>{ctl.value}{METRIC_UNIT[ctl.metric] ? ` ${METRIC_UNIT[ctl.metric]}` : ''}</strong></>}
          <span className="dhj-muted"> · {fmtDate(ctl.since)}{ctl.target ? ` · target: ${ctl.target}` : ''}</span>
        </p>
      )}
      <ControlStrip segs={lane.control} from={lane.control?.[0]?.from || ep.start} to={payload.period.to} doctor={doctor} />

      {onc && (
        <p className="dhj-cond-line">
          {[attrs.site, doctor ? attrs.histology : null, doctor && attrs.tnm, doctor && attrs.intent && `${attrs.intent.toLowerCase()} intent`]
            .filter(Boolean).join(' · ')}
        </p>
      )}
      {lane.procedures?.length > 0 && (
        <ul className="dhj-cond-list">
          {lane.procedures.map((p) => (
            <li key={`${p.date}${p.name}`}>
              <span className="dhj-mono">{fmtDate(p.date)}{p.end ? ` – ${fmtDate(p.end)}` : ''}</span> {p.name}
              {p.document_id && <> · <button type="button" className="dhj-link" onClick={() => onOpenDocument?.(p.document_id)}>Report</button></>}
            </li>
          ))}
        </ul>
      )}
      {lane.flares?.length > 0 && (
        <p className="dhj-cond-line">
          {lane.flare_recurrence?.is_recurrent ? <span className="dhj-badge serious">↻ {doctor ? 'RECURRENT' : 'Happens often'}</span> : null}{' '}
          {lane.flares.length} {doctor ? 'exacerbation' : 'flare-up'}{lane.flares.length === 1 ? '' : 's'}
          {' '}({flares12.length} in the last 12 months): {lane.flares.map((f) => `${f.label.toLowerCase()} ${fmtDate(f.start)}`).join('; ')}
          {doctor && lane.flare_recurrence?.clinical_hint ? <span className="dhj-muted"> — {lane.flare_recurrence.clinical_hint}</span> : null}
        </p>
      )}
    </article>
  );
}

export default function ConditionsPanel({ payload, onOpenDocument }) {
  const doctor = payload.audience === 'doctor';
  const chronic = payload.lanes.filter((l) => l.type === 'chronic');
  const parents = chronic.filter((l) => !l.parent_lane);
  const risk = payload.risk_factors || [];
  return (
    <section className="dhj-card" aria-labelledby="conds-h">
      <div className="dhj-row dhj-between">
        <h3 id="conds-h" className="dhj-h3">{doctor ? 'Chronic conditions and control' : 'Long-term conditions'}</h3>
      </div>
      {chronic.length === 0 && <p className="dhj-muted">No long-term conditions recorded in this period.</p>}
      <div className="dhj-conds">
        {parents.map((l) => (
          <React.Fragment key={l.id}>
            <ConditionCard lane={l} doctor={doctor} payload={payload} onOpenDocument={onOpenDocument} />
            {chronic.filter((c) => c.parent_lane === l.id).map((c) => (
              <ConditionCard key={c.id} lane={c} doctor={doctor} payload={payload} onOpenDocument={onOpenDocument} isChild />
            ))}
          </React.Fragment>
        ))}
      </div>
      {risk.length > 0 && (
        <div className="dhj-risk">
          <h4 className="dhj-h4">{doctor ? 'Risk factors' : 'Habits and family history'}</h4>
          <ul className="dhj-cond-list">
            {risk.map((r) => (
              <li key={`${r.factor}${r.relation || ''}${r.condition || ''}`}>
                <strong>{r.label}</strong>
                {r.factor === 'FAMILY_HISTORY' ? `: ${r.relation || 'relative'} – ${r.condition || ''}` : r.status ? `: ${r.status.toLowerCase()}` : ''}
                {r.detail && r.factor !== 'FAMILY_HISTORY' ? <span className="dhj-muted"> ({r.detail})</span> : null}
                <span className="dhj-muted"> · {fmtDate(r.recorded_on)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="dhj-note">
        {doctor ? 'Status from config rules (HbA1c, BP, eGFR stage, LDL, TSH, exacerbations, oncologist-stated status). Strip = status over time.'
          : 'Coloured strip = how well each condition was controlled over time: green on target, amber close, red off target. Based on your reports.'}
      </p>
    </section>
  );
}
