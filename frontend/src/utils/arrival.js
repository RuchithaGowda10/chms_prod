/** utils/arrival.js — hand a patient to the Patient arrival flow, so a visit can be started from any other front desk screen. */
export const ARRIVAL_DRAFT_KEY = "atomwalk_arrival_draft";

export function startArrivalFor(patient, navigate, route) {
  try {
    sessionStorage.setItem(ARRIVAL_DRAFT_KEY, JSON.stringify({ step: "visit", patient, isNew: false, appointment: null, invoice: null, prefill: null, reached: 2 }));
  } catch { /* storage can be blocked: the flow then starts at Search */ }
  navigate(route);
}
