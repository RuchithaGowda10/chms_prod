/** components/common/ConfirmDialog.jsx
 *  "Are you sure?" dialog: an optional message and a list of changes (old → new), with a keep-editing and a confirm button.
 *  Used before saving a form and before removing something, so Enter never changes anything without asking.
 */
import { CircleHelp, TriangleAlert } from "lucide-react";
import Modal from "./Modal";

export default function ConfirmDialog({ title, subtitle, message, rows = [], confirmLabel = "Yes, save changes", cancelLabel = "Keep editing", danger = false, busy = false, onConfirm, onCancel }) {
  const line = "1px solid var(--color-border-strong, #A3B8AE)";
  return (
    <Modal title={title} subtitle={subtitle} icon={danger ? TriangleAlert : CircleHelp} width={520} busy={busy} onClose={onCancel}>
      {message && <p style={{ margin: "0 0 14px", fontSize: "var(--font-size-base)", color: "var(--color-text-secondary)", lineHeight: 1.55 }}>{message}</p>}
      {rows.length > 0 && (
        <ul style={{ listStyle: "none", margin: 0, padding: 0, border: line, borderRadius: 12, overflow: "hidden" }}>
          {rows.map((c, i) => (
            <li key={c.label} style={{ display: "grid", gridTemplateColumns: "130px 1fr", gap: 10, padding: "10px 14px", borderTop: i ? line : "none", fontSize: "var(--font-size-base)" }}>
              <span style={{ color: "var(--color-text-muted)", fontWeight: 600 }}>{c.label}</span>
              <span style={{ wordBreak: "break-word" }}>
                {c.from !== undefined && (
                  <>
                    <span style={{ color: "var(--color-text-muted)", textDecoration: c.from === "—" ? "none" : "line-through" }}>{c.from}</span>
                    <span aria-hidden="true" style={{ margin: "0 8px", color: "var(--color-text-muted)" }}>→</span>
                  </>
                )}
                <b>{c.to}</b>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 18 }}>
        <button type="button" className="btn-outline" style={{ padding: "9px 20px" }} onClick={onCancel} disabled={busy}>{cancelLabel}</button>
        <button type="button" className="btn-primary" autoFocus disabled={busy} onClick={onConfirm}
          style={{ padding: "9px 22px", fontWeight: 700, ...(danger ? { background: "var(--color-error)" } : null) }}>{confirmLabel}</button>
      </div>
    </Modal>
  );
}
