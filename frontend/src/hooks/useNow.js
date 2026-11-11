/** hooks/useNow.js — the current time as a Date, refreshed every 30 seconds. All components share one timer. */
import { useSyncExternalStore } from "react";

const TICK_MS = 30000;
const listeners = new Set();
let timer = null;
let current = Date.now();

function subscribe(callback) {
  current = Date.now();                       // a first render may have read an old value; React re-checks the snapshot after subscribing
  listeners.add(callback);
  if (!timer) {
    timer = setInterval(() => {
      current = Date.now();
      listeners.forEach(l => l());
    }, TICK_MS);
  }
  return () => {
    listeners.delete(callback);
    if (listeners.size === 0 && timer) { clearInterval(timer); timer = null; }
  };
}

const getSnapshot = () => current;

export function useNow() {
  return new Date(useSyncExternalStore(subscribe, getSnapshot, getSnapshot));
}

export default useNow;
