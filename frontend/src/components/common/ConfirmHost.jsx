/** components/common/ConfirmHost.jsx — the app's own "are you sure?" box, in place of the browser's confirm() and alert().
 *
 *    if (!(await askConfirm({ title: "Cancel this appointment?", message: "…", confirmLabel: "Cancel appointment", danger: true }))) return;
 *
 *  It names the action on its button (never just "OK"), says what will happen, and a red button marks an action that removes or cancels something.
 *  <ConfirmHost /> is mounted once (main.jsx); askConfirm resolves true when the user confirms and false when they back out. */
import { useEffect, useId, useState } from "react";
import { PencilLine } from "lucide-react";
import ConfirmDialog from "./ConfirmDialog";
import Modal from "./Modal";

let show = null;
const waiting = [];

export function askConfirm({ title, message, confirmLabel = "Continue", cancelLabel = "Go back", danger = false }) {
  return new Promise((resolve) => {
    const ask = { title, message, confirmLabel, cancelLabel, danger, resolve };
    if (show) show(ask); else waiting.push(ask);
  });
}

/** A message the user must read (in place of alert()): one button to close it. */
export function tellUser({ title, message }) {
  return askConfirm({ title, message, confirmLabel: "OK", cancelLabel: null });
}

/** Ask for a short reason (in place of prompt()). Resolves the trimmed text, or null when the user backs out.
 *  required: the confirm button stays off until something is typed. */
export function askReason({ title, message, label = "Reason", confirmLabel = "Save", cancelLabel = "Go back", danger = false, required = true, placeholder = "" }) {
  return new Promise((resolve) => {
    const ask = { reason: true, title, message, label, confirmLabel, cancelLabel, danger, required, placeholder, resolve };
    if (show) show(ask); else waiting.push(ask);
  });
}

function ReasonDialog({ ask, onDone }) {
  const [text, setText] = useState("");
  const id = useId();
  const ok = !ask.required || text.trim();
  const submit = (e) => { e.preventDefault(); if (ok) onDone(text.trim()); };
  return (
    <Modal title={ask.title} icon={PencilLine} width={480} onClose={() => onDone(null)}>
      <form onSubmit={submit}>
        {ask.message && <p className="confirm-message">{ask.message}</p>}
        <label htmlFor={id} className="form-label">{ask.label}{ask.required ? " *" : " (optional)"}</label>
        <textarea id={id} className="form-input" rows={2} autoFocus value={text} placeholder={ask.placeholder} onChange={e => setText(e.target.value)} />
        <div className="confirm-actions">
          <button type="button" className="btn-outline" onClick={() => onDone(null)}>{ask.cancelLabel}</button>
          <button type="submit" className={ask.danger ? "btn-danger" : "btn-primary"} disabled={!ok}>{ask.confirmLabel}</button>
        </div>
      </form>
    </Modal>
  );
}

export default function ConfirmHost() {
  const [ask, setAsk] = useState(null);
  useEffect(() => {
    show = setAsk;
    if (waiting.length) setAsk(waiting.shift());
    return () => { show = null; };
  }, []);
  if (!ask) return null;
  const finish = (answer) => { ask.resolve(answer); setAsk(waiting.shift() || null); };
  if (ask.reason) return <ReasonDialog key={ask.title} ask={ask} onDone={finish} />;
  return (
    <ConfirmDialog title={ask.title} message={ask.message} confirmLabel={ask.confirmLabel} cancelLabel={ask.cancelLabel} danger={ask.danger}
      onConfirm={() => finish(true)} onCancel={() => finish(false)} />
  );
}
