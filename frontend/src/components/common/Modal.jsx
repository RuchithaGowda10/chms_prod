/** components/common/Modal.jsx
 *  A centred dialog over a dimmed page: icon, title and subtitle at the top, a scrolling body, and a close button.
 *  Closes with Escape and the X; `closeOnBackdrop={false}` stops a click outside from throwing away a half-filled form.
 *  When another dialog is open on top of this one (e.g. the photo dialog), Escape closes only that one.
 */
import { useEffect, useId } from "react";
import { X } from "lucide-react";

export default function Modal({ title, subtitle, icon: Icon, onClose, width = 560, busy = false, closeOnBackdrop = true, children }) {
  const id = useId();
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape" || busy) return;
      if (document.querySelectorAll("[role=dialog]").length > 1) return;       // a dialog on top handles it
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.45)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
      onMouseDown={() => { if (closeOnBackdrop && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby={id} onMouseDown={e => e.stopPropagation()} className="card"
        style={{ width: `min(${width}px, 100%)`, maxHeight: "92vh", display: "flex", flexDirection: "column", padding: 0, overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "16px 20px", borderBottom: "1px solid var(--color-border-strong, #A3B8AE)", background: "var(--color-bg)" }}>
          {Icon && <span className="icon-chip icon-chip--green" style={{ width: 38, height: 38, flexShrink: 0 }}><Icon size={18} /></span>}
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 id={id} style={{ margin: 0, fontSize: "var(--font-size-lg)" }}>{title}</h3>
            {subtitle && <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)", marginTop: 2 }}>{subtitle}</div>}
          </div>
          <button type="button" aria-label="Close" onClick={onClose} disabled={busy} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--color-text-muted)", padding: 4 }}><X size={18} /></button>
        </div>
        <div style={{ padding: 20, overflowY: "auto" }}>{children}</div>
      </div>
    </div>
  );
}
