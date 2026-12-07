import { useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Pencil, Trash2 } from "lucide-react";
import { MILESTONE_DOMAIN_OPTIONS as DOMAIN_OPTIONS } from "../../constants/labels";
import "../../styles/admin-ui.css";
import "../../styles/branches.css";
import "../../styles/schedules.css";

const ageText = (min, max) => {
  const a = Number(min) || 0;
  const fmt = (d) => (d >= 365 && d % 365 === 0 ? `${d / 365} yr` : d >= 30 && d % 30 === 0 ? `${d / 30} mo` : d >= 7 && d % 7 === 0 ? `${d / 7} wk` : `${d} d`);
  return max === "" || max === null || max === undefined ? `from ${fmt(a)}` : `${fmt(a)} to ${fmt(Number(max))}`;
};

/** One rule of a schedule. It shows as one line (what, when, whether it is a must); open it to change it. `kind` (scheduleKinds.js) decides whether it is vaccine + dose or domain + milestone. */
export function RuleRow({ kind, rule, onChange, onRemove, onMove, isFirst, isLast, index }) {
  const [open, setOpen] = useState(() => !String(rule[kind.nameKey] || "").trim());          // a new, empty rule opens by itself
  const set = (k) => (v) => onChange({ ...rule, [k]: v });
  const t = kind.text;
  const isVaccine = kind.extraKey === "dose_number";
  const name = String(rule[kind.nameKey] || "").trim() || "New rule";
  const domain = DOMAIN_OPTIONS.find(([v]) => v === rule.domain)?.[1];

  return (
    <article className={`vr-row${open ? " vr-row--open" : ""}`}>
      <div className="vr-head">
        <span className="vr-num" aria-hidden="true">{index + 1}</span>
        <button type="button" className="vr-summary" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <b>{name}{isVaccine && rule.dose_number ? <span className="vr-dose">Dose {rule.dose_number}</span> : null}{!isVaccine && domain ? <span className="vr-dose">{domain}</span> : null}</b>
          <small>{[rule.scheduled_label, ageText(rule.min_age_days, rule.max_age_days)].filter(Boolean).join(" · ")}</small>
        </button>
        {rule.mandatory && <span className="vr-must">Must have</span>}
        <div className="vr-actions">
          <button type="button" className="br-icon-btn" onClick={() => onMove(-1)} disabled={isFirst} title="Move up" aria-label="Move up"><ArrowUp size={15} aria-hidden="true" /></button>
          <button type="button" className="br-icon-btn" onClick={() => onMove(1)} disabled={isLast} title="Move down" aria-label="Move down"><ArrowDown size={15} aria-hidden="true" /></button>
          <button type="button" className="br-icon-btn" onClick={() => setOpen((o) => !o)} title={open ? "Close" : "Edit"} aria-label={open ? "Close" : "Edit this rule"}>{open ? <ChevronDown size={15} aria-hidden="true" /> : <Pencil size={15} aria-hidden="true" />}</button>
          <button type="button" className="br-icon-btn br-icon-btn--danger" onClick={onRemove} title="Remove" aria-label="Remove this rule"><Trash2 size={15} aria-hidden="true" /></button>
        </div>
      </div>

      {open && (
        <div className="vr-body">
          <div className="ad-grid">
            {isVaccine ? <>
              <div className="ad-field"><label>{t.nameLabel}</label><input value={rule[kind.nameKey]} onChange={(e) => set(kind.nameKey)(e.target.value)} placeholder={t.nameExample} required /></div>
              <div className="ad-field"><label>Dose number</label><input aria-label="Dose number" type="number" min={1} value={rule.dose_number} onChange={(e) => set("dose_number")(Number(e.target.value))} /></div>
            </> : <>
              <div className="ad-field"><label>Domain *</label><select aria-label="Domain" value={rule.domain} onChange={(e) => set("domain")(e.target.value)}>{DOMAIN_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
              <div className="ad-field"><label>{t.nameLabel}</label><input value={rule[kind.nameKey]} onChange={(e) => set(kind.nameKey)(e.target.value)} placeholder={t.nameExample} required /></div>
            </>}
            <div className="ad-field ad-field--wide"><label>{t.labelLabel}</label><input value={rule.scheduled_label} onChange={(e) => set("scheduled_label")(e.target.value)} placeholder={t.labelExample} required /></div>
            <div className="vr-ages ad-field--wide">
              <div className="ad-field"><label>Earliest age (days) *</label><input aria-label="Earliest age (days)" type="number" min={0} value={rule.min_age_days} onChange={(e) => set("min_age_days")(Number(e.target.value))} required /></div>
              <div className="ad-field"><label>Latest age (days)</label><input aria-label="Latest age (days)" type="number" min={0} value={rule.max_age_days ?? ""} onChange={(e) => set("max_age_days")(e.target.value === "" ? "" : Number(e.target.value))} placeholder="No limit" /></div>
              <div className="ad-field"><label>Order in the list</label><input aria-label="Order in the list" type="number" value={rule.sort_order} onChange={(e) => set("sort_order")(Number(e.target.value))} /></div>
            </div>
          </div>
          <label className="vr-check"><input type="checkbox" checked={!!rule.mandatory} onChange={(e) => set("mandatory")(e.target.checked)} /> {t.mandatory}</label>
        </div>
      )}
    </article>
  );
}
