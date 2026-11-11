/** components/front-desk/ServicePicker.jsx — search the price list by typing; ↑ ↓ to move, Enter or a click to add. */
import { useState, useEffect, useMemo, useRef } from "react";
import { Search } from "lucide-react";
import "../../styles/arrival.css";

const rupees = (v) => `₹${Number(v || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const SERVICE_LIMIT = 40;
export default function ServicePicker({ services, onPick, inputRef, disabled }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef(null);

  const matches = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = services.filter(s => {
      const text = `${s.name} ${s.code || ""} ${s.category || ""}`.toLowerCase();
      return words.every(w => text.includes(w));
    });
    return list.slice(0, SERVICE_LIMIT);
  }, [services, q]);
  const hidden = Math.max(0, services.length - matches.length);

  useEffect(() => { setActive(0); }, [q]);
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [active, open]);

  const pick = (svc) => { if (!svc) return; onPick(svc); setQ(""); setOpen(true); setActive(0); };

  function onKey(e) {
    if (e.key === "ArrowDown") { e.preventDefault(); if (!open) setOpen(true); else setActive(a => Math.min(matches.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
    else if (e.key === "Enter") { if (open && matches[active]) { e.preventDefault(); pick(matches[active]); } }
    else if (e.key === "Escape") { if (open || q) { e.preventDefault(); e.stopPropagation(); setOpen(false); setQ(""); } }
  }

  return (
    <div className="arv-combo" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <label className="arv-label" htmlFor="arv-add-svc">Add a service (test, procedure, injection…)</label>
      <div style={{ position: "relative" }}>
        <Search size={15} aria-hidden="true" style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-muted)", pointerEvents: "none" }} />
        <input id="arv-add-svc" ref={inputRef} className="arv-input" style={{ paddingLeft: 34 }} role="combobox" aria-expanded={open} aria-controls="arv-add-list" aria-autocomplete="list"
          aria-activedescendant={open && matches[active] ? `arv-opt-${matches[active].billing_service_id}` : undefined} autoComplete="off" disabled={disabled}
          placeholder="Type to search, e.g. blood, x-ray, vaccine" value={q} onChange={e => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKey} />
      </div>
      {open && (
        <ul id="arv-add-list" ref={listRef} className="arv-combo-list" role="listbox" aria-label="Price list">
          {matches.length === 0 && <li className="arv-combo-empty" role="option" aria-disabled="true" aria-selected="false">No service matches “{q.trim()}”.</li>}
          {matches.map((s, i) => (
            <li key={s.billing_service_id} id={`arv-opt-${s.billing_service_id}`} role="option" aria-selected={i === active} className="arv-combo-opt"
              onMouseDown={e => e.preventDefault()} onClick={() => pick(s)} onMouseMove={() => active !== i && setActive(i)}>
              <span style={{ minWidth: 0 }}>
                <span className="arv-combo-name">{s.name}</span>
                {s.category && <span className="arv-combo-cat">{s.category}</span>}
              </span>
              <span className="arv-combo-price">{rupees(s.unit_price)}{Number(s.tax_rate) > 0 ? <span className="arv-combo-tax"> + {Number(s.tax_rate)}% tax</span> : null}</span>
            </li>
          ))}
          {hidden > 0 && !q.trim() && <li className="arv-combo-empty" role="presentation">{hidden} more. Keep typing to narrow the list.</li>}
        </ul>
      )}
    </div>
  );
}
