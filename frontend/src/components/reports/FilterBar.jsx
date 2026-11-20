/** components/reports/FilterBar.jsx — the whole filter area as one slim row: the time range, a search box, and a "+ Add filter" menu. Filters in use are pills. */
import { useCallback, useEffect, useRef, useState } from "react";
import { FilterX, ListFilter, Plus, Search, X } from "lucide-react";
import DateRangeMenu from "./DateRangeMenu";
import AmountChip from "./AmountChip";
import FilterChip from "./FilterChip";
import useDismiss from "./useDismiss";
import { FILTER_DEFS, optionsOf } from "./reportFormat";

export default function FilterBar({ options, filters, update, clearAll, maxDays }) {
  const [pending, setPending] = useState([]);              // filters just added from the menu and not yet given a choice
  const [justAdded, setJustAdded] = useState(null);
  const [amountAdded, setAmountAdded] = useState(false);     // the amount range was just added from the menu
  const [menu, setMenu] = useState(false);
  const [fit, setFit] = useState({ maxHeight: 360, up: false });   // how tall the menu may be, and whether it opens upward, so it always fits the screen
  const [text, setText] = useState(filters.q);             // what is typed; the ledger follows it a moment after typing stops
  const menuRef = useRef(null);
  const closeMenu = useCallback(() => setMenu(false), []);
  useDismiss(menuRef, menu, closeMenu);

  useEffect(() => { setText(filters.q); }, [filters.q]);
  useEffect(() => {
    if (text.trim() === filters.q.trim()) return undefined;
    const t = setTimeout(() => update({ q: text }), 450);
    return () => clearTimeout(t);
  }, [text]);                                              // eslint-disable-line react-hooks/exhaustive-deps

  // a list with nothing in it (no doctors or services set up yet) is not offered as a filter
  const supported = FILTER_DEFS.filter((d) => d.single || optionsOf(d, options).length > 0);
  const isActive = (d) => (d.single ? filters[d.key] !== "all" : filters[d.key].length > 0);
  const shown = supported.filter((d) => isActive(d) || pending.includes(d.key));
  const addable = supported.filter((d) => !shown.includes(d));
  const amountActive = String(filters.amount_min).trim() !== "" || String(filters.amount_max).trim() !== "";
  const showAmount = amountActive || amountAdded;
  const anyActive = supported.some(isActive) || amountActive || !!filters.q.trim();

  return (
    <div className="rp-toolbar">
      <DateRangeMenu from={filters.date_from} to={filters.date_to} onChange={update} maxDays={maxDays} />

      <label className="rp-search rp-search--wide">
        <Search size={15} color="var(--color-text-muted)" aria-hidden="true" />
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={80} placeholder="Search a bill number, patient name, UHID or reference"
          aria-label="Search the ledger" />
        {text && <button type="button" className="rp-search-x" aria-label="Clear the search" onClick={() => { setText(""); update({ q: "" }); }}><X size={14} aria-hidden="true" /></button>}
      </label>

      {(shown.length > 0 || showAmount || addable.length > 0) && <span className="rp-divider" aria-hidden="true" />}

      {shown.map((d) => (
        <FilterChip key={d.key} label={d.label} options={optionsOf(d, options)} single={!!d.single} value={filters[d.key]} autoOpen={justAdded === d.key}
          onChange={(v) => { update({ [d.key]: v }); setPending((p) => p.filter((k) => k !== d.key)); }}
          onEmpty={() => setPending((p) => p.filter((k) => k !== d.key))} />
      ))}

      {showAmount && <AmountChip min={filters.amount_min} max={filters.amount_max} autoOpen={amountAdded && !amountActive} onChange={update} onEmpty={() => setAmountAdded(false)} />}

      {(addable.length > 0 || !showAmount) && (
        <div className="rp-anchor" ref={menuRef}>
          <button type="button" className="rp-btn rp-btn--ghost" aria-haspopup="menu" aria-expanded={menu} onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const below = window.innerHeight - r.bottom - 16, above = r.top - 16;
            const up = below < 260 && above > below;
            setFit({ maxHeight: Math.max(180, Math.min(up ? above : below, 460)), up });
            setMenu((m) => !m);
          }}>
            {shown.length || showAmount ? <Plus size={15} aria-hidden="true" /> : <ListFilter size={15} aria-hidden="true" />} {shown.length || showAmount ? "Add filter" : "Filter by…"}
          </button>
          {menu && (
            <div className={`rp-pop rp-pop--menu${fit.up ? " rp-pop--up" : ""}`} role="menu" style={{ maxHeight: fit.maxHeight }}>
              {[
                ...(showAmount ? [] : [{ key: "__amount", label: "Amount range" }]),
                ...addable,
              ].sort((a, b) => a.label.localeCompare(b.label)).map((d) => (
                <button key={d.key} type="button" role="menuitem" className="rp-opt" onClick={() => {
                  if (d.key === "__amount") { setAmountAdded(true); setMenu(false); return; }
                  setPending((p) => [...p, d.key]); setJustAdded(d.key); setMenu(false);
                }}>
                  <span className="rp-label">{d.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {anyActive && <button type="button" className="rp-link" onClick={() => { clearAll(); setText(""); setPending([]); setAmountAdded(false); }}><FilterX size={14} style={{ verticalAlign: -2, marginRight: 4 }} aria-hidden="true" />Clear filters</button>}
    </div>
  );
}
