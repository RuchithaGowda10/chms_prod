/** components/common/ConfirmDialog.jsx — an in-app yes/no dialog (instead of the browser's confirm box). */
import { useEffect } from "react";

export default function ConfirmDialog({ title, children, confirmLabel = "Confirm", cancelLabel = "Back", tone = "primary", busy = false, onConfirm, onCancel }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !busy) onCancel(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}
      onClick={busy ? undefined : onCancel}>
      <div role="alertdialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}
        style={{ background: "var(--color-surface)", borderRadius: 16, width: "100%", maxWidth: 460, padding: 26, boxShadow: "0 20px 60px rgba(0,0,0,0.3)" }}>
        <h2 style={{ margin: "0 0 10px", fontSize: 16 }}>{title}</h2>
        <div style={{ fontSize: 13, color: "var(--color-text-secondary)", lineHeight: 1.55 }}>{children}</div>
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 22 }}>
          <button type="button" className="btn-outline" disabled={busy} onClick={onCancel} style={{ padding: "9px 16px" }}>{cancelLabel}</button>
          <button type="button" className={tone === "danger" ? "btn-outline" : "btn-primary"} disabled={busy} onClick={onConfirm}
            style={{ padding: "9px 16px", ...(tone === "danger" ? { color: "var(--color-error)", borderColor: "var(--color-error)", fontWeight: 700 } : {}) }}>
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
