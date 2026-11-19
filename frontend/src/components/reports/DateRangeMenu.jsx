/** components/reports/DateRangeMenu.jsx — the time range as one button; it opens the quick choices (today, this week, last 30 days…) and a custom From / To. */
import { useCallback, useRef, useState } from "react";
import { CalendarDays, Check, ChevronDown } from "lucide-react";
import { PRESETS, daysBetween, presetOf, presetRange, rangeLabel } from "./reportFormat";
import useDismiss from "./useDismiss";

export default function DateRangeMenu({ from, to, onChange, maxDays = 366 }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ from, to });
  const ref = useRef(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);

  const preset = presetOf(from, to);
  const name = PRESETS.find(([key]) => key === preset)?.[1] || "Custom range";
  const problem = draft.from > draft.to ? "The start date is after the end date." : daysBetween(draft.from, draft.to) > maxDays ? `Choose at most ${maxDays} days.` : "";

  return (
    <div className="rp-anchor" ref={ref}>
      <button type="button" className="rp-btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => { setDraft({ from, to }); setOpen((o) => !o); }}>
        <CalendarDays size={15} aria-hidden="true" />
        <span style={{ fontWeight: 600 }}>{name}</span>
        <small>{rangeLabel(from, to)}</small>
        <ChevronDown size={14} aria-hidden="true" />
      </button>

      {open && (
        <div className="rp-pop rp-range" role="dialog" aria-label="Choose the time range">
          <div className="rp-range-presets">
            {PRESETS.map(([key, label]) => (
              <button key={key} type="button" className="rp-opt" aria-selected={preset === key} onClick={() => { onChange(presetRange(key)); close(); }}>
                <span className="rp-label" style={{ flex: 1 }}>{label}</span>
                {preset === key && <Check size={14} aria-hidden="true" />}
              </button>
            ))}
          </div>
          <div className="rp-range-custom">
            <strong style={{ fontSize: 13.5 }}>Custom range</strong>
            <div>
              <label htmlFor="rp-from">From</label>
              <input id="rp-from" type="date" className="form-input" value={draft.from} max={draft.to} onChange={(e) => e.target.value && setDraft((d) => ({ ...d, from: e.target.value }))} />
            </div>
            <div>
              <label htmlFor="rp-to">To</label>
              <input id="rp-to" type="date" className="form-input" value={draft.to} min={draft.from} onChange={(e) => e.target.value && setDraft((d) => ({ ...d, to: e.target.value }))} />
            </div>
            {problem && <div role="alert" style={{ fontSize: 12.5, color: "var(--color-error)" }}>{problem}</div>}
            <button type="button" className="rp-btn rp-btn--primary" disabled={!!problem} onClick={() => { onChange({ date_from: draft.from, date_to: draft.to }); close(); }} style={{ justifyContent: "center" }}>Apply range</button>
          </div>
        </div>
      )}
    </div>
  );
}
