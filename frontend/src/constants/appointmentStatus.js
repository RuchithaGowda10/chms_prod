/** constants/appointmentStatus.js — the one set of names for an appointment's status, used by every screen (front desk, doctor, nurse, patient). The stored values never change; only these labels are shown. */

export const APPOINTMENT_STATUS_LABEL = {
  scheduled:   "Scheduled",
  waiting:     "Waiting",
  vitals_done: "Vitals Done",
  in_progress: "In Progress",
  done:        "Completed",
  cancelled:   "Cancelled",
  no_show:     "No Show",
};

/** Label for a stored status value (an unknown value is shown readably rather than hidden). */
export function appointmentStatusLabel(status) {
  if (!status) return "—";
  return APPOINTMENT_STATUS_LABEL[status] || String(status).replace(/_/g, " ");
}

/** [{ value, label }] in lifecycle order, for status filters. */
export const APPOINTMENT_STATUS_OPTIONS = Object.entries(APPOINTMENT_STATUS_LABEL).map(([value, label]) => ({ value, label }));
