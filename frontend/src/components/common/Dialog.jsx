/** components/common/Dialog.jsx — the one popup the admin pages use: a clear title, a short line saying what it is for, a body that scrolls, and a footer with the buttons that
 *  stays in view. Escape and a click outside close it; focus goes into it and comes back afterwards.
 *
 *    <Dialog title="Add branch" subtitle="Where patients are seen." icon={Building2} onClose={...} footer={<>…buttons…</>} size="md">…</Dialog>
 *    <Section title="Contact" hint="Shown on printed documents.">…fields…</Section>
 *    <Field label="Phone" hint="10 digits" error="…" required>…the input…</Field>
 */
import { cloneElement, isValidElement, useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import "../../styles/admin-ui.css";

const SIZES = { sm: 460, md: 600, lg: 780, xl: 940 };

export function Dialog({ title, subtitle, icon: Icon, onClose, footer, size = "md", children, busy = false }) {
  const titleId = useId();
  const box = useRef(null);

  useEffect(() => {
    const before = document.activeElement;
    const first = box.current?.querySelector("input:not([type=hidden]), select, textarea");
    (first || box.current)?.focus?.();
    const onKey = (e) => { if (e.key === "Escape" && !busy) onClose?.(); };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, [onClose, busy]);

  return (
    <div className="ad-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose?.(); }}>
      <div className="ad-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={box} tabIndex={-1} style={{ maxWidth: SIZES[size] || SIZES.md }}>
        <header className="ad-dialog-head">
          {Icon && <span className="ad-dialog-icon"><Icon size={20} aria-hidden="true" /></span>}
          <div className="ad-dialog-title">
            <h2 id={titleId}>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button type="button" className="ad-dialog-close" onClick={onClose} disabled={busy} aria-label="Close"><X size={20} aria-hidden="true" /></button>
        </header>
        <div className="ad-dialog-body">{children}</div>
        {footer && <footer className="ad-dialog-foot">{footer}</footer>}
      </div>
    </div>
  );
}

export function Section({ title, hint, children }) {
  return (
    <section className="ad-section">
      {(title || hint) && (
        <div className="ad-section-head">
          {title && <h3>{title}</h3>}
          {hint && <p>{hint}</p>}
        </div>
      )}
      <div className="ad-grid">{children}</div>
    </section>
  );
}

/** One labelled field. `wide` makes it take the whole row. The input itself is the child, so any control works. */
/** Tie the label (and the hint or error) to a single input, select or textarea child, so screen readers announce them. */
const FIELD_TAGS = new Set(["input", "select", "textarea"]);
function linkTo(child, id, describedBy, invalid) {
  if (!isValidElement(child) || !FIELD_TAGS.has(child.type)) return child;
  return cloneElement(child, {
    id: child.props.id || id,
    "aria-describedby": child.props["aria-describedby"] || describedBy,
    "aria-invalid": invalid || child.props["aria-invalid"] || undefined,
  });
}

export function Field({ label, hint, error, required, wide, htmlFor, children }) {
  const id = useId();
  const forId = htmlFor || id;
  return (
    <div className={`ad-field${wide ? " ad-field--wide" : ""}${error ? " ad-field--error" : ""}`}>
      <label htmlFor={forId}>{label}{required && <span className="ad-req" aria-hidden="true"> *</span>}</label>
      {typeof children === "function" ? children(forId) : linkTo(children, forId, error ? `${forId}-msg` : hint ? `${forId}-msg` : undefined, !!error)}
      {error ? <small id={`${forId}-msg`} role="alert" className="ad-error">{error}</small> : hint ? <small id={`${forId}-msg`} className="ad-hint">{hint}</small> : null}
    </div>
  );
}
