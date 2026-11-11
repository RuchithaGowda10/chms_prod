/** utils/appointmentTiming.js — how far an appointment that has not started is from (or past) its time.
 *
 * This is an ADVISORY indicator computed in the browser from the appointment's date and time. It never changes the appointment's status: a visit becomes
 * No Show only when staff mark it (or the backend does). Times are read in the browser's time zone, which is assumed to be the hospital's.
 */

/** Minutes after the slot before a visit that has not started is past its grace period. Matches the backend's NO_SHOW_GRACE_HOURS (2 hours);
 *  when the grace period becomes a hospital setting, this is the one value to replace. */
export const NO_SHOW_GRACE_MINUTES = 120;

/** A visit is "due now" for this many minutes after its slot, then it is "late". */
export const DUE_NOW_MINUTES = 15;

/** Statuses where the patient has not been seen yet, so being past the time matters. */
export const NOT_STARTED_STATUSES = ["scheduled", "waiting"];

const pad2 = (n) => String(n).padStart(2, "0");
const isoDay = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** "15 min", "1 h", "1 h 10 min". */
export function formatMinutes(total) {
  const m = Math.max(0, Math.round(total));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

/**
 * @param appt  { status, scheduled_date | date, scheduled_time | time }  (staff and patient payloads use different names)
 * @param now   a Date
 * @returns null when there is nothing to say, else
 *   { kind: "upcoming" | "due" | "late" | "grace_over" | "past", label, tone, minutesLate, canMarkNoShow, hint }
 */
export function appointmentTiming(appt, now = new Date()) {
  if (!appt || !NOT_STARTED_STATUSES.includes(appt.status)) return null;
  const day = appt.scheduled_date || appt.date;
  if (!day) return null;
  const today = isoDay(now);

  if (day < today) {
    return { kind: "past", label: "Past appointment", tone: "neutral", minutesLate: null, canMarkNoShow: true,
      hint: "The appointment day has passed and the visit was never started." };
  }
  if (day > today) return null;

  const time = String(appt.scheduled_time || appt.time || "").slice(0, 5);
  if (!/^\d{2}:\d{2}$/.test(time)) return null;      // booked for the day with no slot: nothing to measure within the day
  const [h, m] = time.split(":").map(Number);
  const slot = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, 0, 0);
  const diff = Math.floor((now.getTime() - slot.getTime()) / 60000);     // minutes after the slot; negative before it

  if (diff < 0) {
    return { kind: "upcoming", label: `In ${formatMinutes(-diff)}`, tone: "neutral", minutesLate: 0, canMarkNoShow: false, hint: "Not yet time for this appointment." };
  }
  if (diff < DUE_NOW_MINUTES) {
    return { kind: "due", label: "Due now", tone: "info", minutesLate: diff, canMarkNoShow: false, hint: "It is the appointment time and the patient has not been seen." };
  }
  if (diff < NO_SHOW_GRACE_MINUTES) {
    return { kind: "late", label: `${formatMinutes(diff)} late`, tone: "warning", minutesLate: diff, canMarkNoShow: false,
      hint: `Within the ${formatMinutes(NO_SHOW_GRACE_MINUTES)} grace period; the patient can still be checked in.` };
  }
  return { kind: "grace_over", label: `Grace period over · ${formatMinutes(diff)} late`, tone: "error", minutesLate: diff, canMarkNoShow: true,
    hint: `More than ${formatMinutes(NO_SHOW_GRACE_MINUTES)} past the slot. Staff can mark this visit No Show.` };
}
