/** components/common/ConfirmHost.jsx — the app's own "are you sure?" box, in place of the browser's confirm() and alert().
 *
 *    if (!(await askConfirm({ title: "Cancel this appointment?", message: "…", confirmLabel: "Cancel appointment", danger: true }))) return;
 *
 *  It names the action on its button (never just "OK"), says what will happen, and a red button marks an action that removes or cancels something.
 *  <ConfirmHost /> is mounted once (main.jsx); askConfirm resolves true when the user confirms and false when they back out. */
import { useEffect, useState } from "react";
import ConfirmDialog from "./ConfirmDialog";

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

export default function ConfirmHost() {
  const [ask, setAsk] = useState(null);
  useEffect(() => {
    show = setAsk;
    if (waiting.length) setAsk(waiting.shift());
    return () => { show = null; };
  }, []);
  if (!ask) return null;
  const finish = (answer) => { ask.resolve(answer); setAsk(waiting.shift() || null); };
  return (
    <ConfirmDialog title={ask.title} message={ask.message} confirmLabel={ask.confirmLabel} cancelLabel={ask.cancelLabel} danger={ask.danger}
      onConfirm={() => finish(true)} onCancel={() => finish(false)} />
  );
}
