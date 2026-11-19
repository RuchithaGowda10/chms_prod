/** components/reports/FilterChip.jsx — one filter as a small pill ("Doctor: Dr. Rao +1"). Click it to pick; the choice is applied when the list closes.
 *  A filter that takes one choice (single) applies at once. Nothing picked means "all", so the pill disappears. */
import { useCallback, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import useDismiss from "./useDismiss";

export default function FilterChip({ label, options, value, single = false, autoOpen = false, onChange, onEmpty }) {
  const [open, setOpen] = useState(autoOpen);
  const [draft, setDraft] = useState(single ? [] : value);
  const [q, setQ] = useState("");
  const draftRef = useRef(draft);
  const ref = useRef(null);
  const put = (next) => { draftRef.current = next; setDraft(next); };

  const active = single ? value !== "all" : value.length > 0;
  const shown = useMemo(() => options.filter((o) => o.label.toLowerCase().includes(q.trim().toLowerCase())), [options, q]);

  const close = useCallback(() => {
    setOpen(false); setQ("");
    if (single) return;
    const next = draftRef.current;
    if (JSON.stringify(next.map(String)) !== JSON.stringify(value.map(String))) onChange(next);
    else if (!value.length) onEmpty?.();
  }, [single, value, onChange, onEmpty]);
  useDismiss(ref, open, close);

  const picked = new Set((single ? [value] : draft).map(String));
  const names = options.filter((o) => picked.has(String(o.value))).map((o) => o.label);
  const summary = single ? names[0] : (value.length ? options.filter((o) => value.map(String).includes(String(o.value))).map((o) => o.label) : []);
  const text = single ? summary : Array.isArray(summary) ? (summary.length <= 2 ? summary.join(", ") : `${summary[0]} +${summary.length - 1}`) : "";

  function toggle(v) {
    if (single) { onChange(v); setOpen(false); return; }
    put(picked.has(String(v)) ? draft.filter((x) => String(x) !== String(v)) : [...draft, v]);
  }

  return (
    <div className="rp-anchor" ref={ref}>
      <div className={`rp-chip${active ? "" : " rp-chip--empty"}`}>
        <button type="button" className="rp-chip-main" aria-haspopup="listbox" aria-expanded={open} onClick={() => (open ? close() : (put(single ? [] : value), setOpen(true)))}>
          <b>{label}</b>{active && <span>{text}</span>}<ChevronDown size={13} aria-hidden="true" />
        </button>
        <button type="button" className="rp-chip-x" aria-label={`Remove the ${label} filter`} onClick={() => { if (active) onChange(single ? "all" : []); else onEmpty?.(); setOpen(false); }}><X size={14} /></button>
      </div>

      {open && (
        <div className="rp-pop" role="listbox" aria-multiselectable={!single} aria-label={label}>
          {options.length > 7 && (
            <div className="rp-pop-search"><Search size={14} color="var(--color-text-muted)" aria-hidden="true" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${label.toLowerCase()}`} aria-label={`Search ${label}`} /></div>
          )}
          <div className="rp-pop-list">
            {shown.length === 0 && <div className="rp-empty-line">Nothing found.</div>}
            {shown.map((o) => {
              const on = picked.has(String(o.value));
              return (
                <button key={o.value} type="button" role="option" aria-selected={on} className="rp-opt" onClick={() => toggle(o.value)}>
                  <span className={`rp-box${single ? " rp-box--radio" : ""}`}>{on && <Check size={12} color="#fff" strokeWidth={3} />}</span>
                  <span className="rp-label">{o.label}</span>
                </button>
              );
            })}
          </div>
          {!single && (
            <div className="rp-pop-foot">
              <button type="button" className="rp-link" onClick={() => put([])}>Clear</button>
              <button type="button" className="rp-link" style={{ color: "var(--color-primary-text, var(--color-primary))" }} onClick={() => put(options.map((o) => o.value))}>Select all</button>
              <button type="button" className="rp-btn rp-btn--primary" style={{ height: 32 }} onClick={close}>Done</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
