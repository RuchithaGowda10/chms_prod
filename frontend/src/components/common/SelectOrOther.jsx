/** A dropdown that always opens straight below its field, with a scrollable list (a native <select> picks its own place and can cover the form).
 *  The last choice, "Other…", opens a text box for anything not in the list. */
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Check } from "lucide-react";

const OTHER = "__other__";

const TRIGGER = {
  width: "100%", boxSizing: "border-box", minHeight: 44, padding: "8px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8,
  borderRadius: 10, border: "1.5px solid var(--color-border)", background: "var(--color-surface, #fff)", color: "var(--color-text)",
  font: "inherit", fontSize: 14, textAlign: "left", cursor: "pointer",
};

export function SelectOrOther({ id, options, value, onChange, placeholder = "Select", otherLabel = "Other…", otherPlaceholder = "Type it", style, disabled, maxListHeight = 260 }) {
  const saved = !!value && !options.includes(value);       // a saved value that is not in the list
  const [typing, setTyping] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const wrap = useRef(null);
  const list = useRef(null);
  const showText = typing || saved;
  const items = [{ v: "", label: placeholder, muted: true }, ...options.map((o) => ({ v: o, label: o })), { v: OTHER, label: otherLabel }];
  const current = showText ? otherLabel : (value || "");

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (wrap.current && !wrap.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  useEffect(() => {                                        // keep the highlighted row in view
    if (open && active >= 0) list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  function pick(v) {
    setOpen(false);
    if (v === OTHER) { setTyping(true); onChange(saved ? value : ""); }
    else { setTyping(false); onChange(v); }
  }

  function onKey(e) {
    if (disabled) return;
    if (e.key === "Escape") { setOpen(false); return; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) { setOpen(true); setActive(Math.max(0, items.findIndex((i) => i.v === (showText ? OTHER : (value || ""))))); return; }
      setActive((a) => Math.min(items.length - 1, Math.max(0, a + (e.key === "ArrowDown" ? 1 : -1))));
    } else if ((e.key === "Enter" || e.key === " ") && open && active >= 0) {
      e.preventDefault(); pick(items[active].v);
    }
  }

  return (
    <div ref={wrap} style={{ position: "relative" }}>
      <button type="button" id={id} role="combobox" aria-expanded={open} aria-haspopup="listbox" disabled={disabled}
        style={{ ...TRIGGER, ...style, color: current ? "var(--color-text)" : "var(--color-text-muted)" }}
        onClick={() => { setOpen((o) => !o); setActive(-1); }} onKeyDown={onKey}>
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{current || placeholder}</span>
        <ChevronDown size={16} aria-hidden="true" style={{ flexShrink: 0, transition: "transform .15s", transform: open ? "rotate(180deg)" : "none" }} />
      </button>
      {open && (
        <ul ref={list} role="listbox" style={{
          position: "absolute", top: "calc(100% + 4px)", left: 0, right: 0, zIndex: 60, margin: 0, padding: 4, listStyle: "none",
          maxHeight: maxListHeight, overflowY: "auto", background: "var(--color-surface, #fff)", border: "1px solid var(--color-border)",
          borderRadius: 10, boxShadow: "0 12px 28px rgba(0,0,0,.18)",
        }}>
          {items.map((it, i) => {
            const selected = it.v === (showText ? OTHER : (value || ""));
            return (
              <li key={it.v || "__none__"} role="option" aria-selected={selected}
                onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); pick(it.v); }}
                style={{
                  display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "9px 12px", borderRadius: 7, fontSize: 14, cursor: "pointer",
                  color: it.muted ? "var(--color-text-muted)" : "var(--color-text)", fontWeight: selected ? 600 : 400,
                  background: i === active ? "var(--color-primary-light, rgba(16,150,110,.12))" : "transparent",
                }}>
                <span>{it.label}</span>{selected && <Check size={15} aria-hidden="true" style={{ color: "var(--color-primary)" }} />}
              </li>
            );
          })}
        </ul>
      )}
      {showText && (
        <input style={{ ...TRIGGER, ...style, marginTop: 8, cursor: "text" }} disabled={disabled} maxLength={100}
          placeholder={otherPlaceholder} value={value || ""} onChange={(e) => onChange(e.target.value)} autoFocus={typing && !saved} />
      )}
    </div>
  );
}
