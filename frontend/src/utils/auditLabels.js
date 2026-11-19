/** utils/auditLabels.js — the audit log's action codes ("billing.report_downloaded") written the way a person reads them.
 *  An action not listed here is still shown readably: its words are split and capitalised. */
const ACTIONS = {
  "patient.view":                 { label: "Opened a patient's record",       group: "patient", tone: "view" },
  "patient.history.view":         { label: "Viewed a patient's visit history", group: "patient", tone: "view" },
  "patient.document.view":        { label: "Opened a patient's document",      group: "patient", tone: "view" },
  "patient.lab_result.view":      { label: "Viewed a lab result",              group: "patient", tone: "view" },
  "patient.register":             { label: "Registered a patient",             group: "patient", tone: "create" },
  "patient.update":               { label: "Changed a patient's details",      group: "patient", tone: "change" },
  "patient.activity_status":      { label: "Changed a patient's status",       group: "patient", tone: "change" },
  "birth_history.update":         { label: "Updated a birth history",          group: "patient", tone: "change" },
  "appointment.change_doctor":    { label: "Changed the doctor of a visit",    group: "visit",   tone: "change" },
  "encounter.sign":               { label: "Signed a consultation",            group: "visit",   tone: "create" },
  "encounter.followup.marked_booked": { label: "Marked a follow-up as booked", group: "visit",   tone: "change" },
  "invoice.cancel":               { label: "Cancelled a bill",                 group: "billing", tone: "danger" },
  "invoice.discount":             { label: "Gave a discount on a bill",        group: "billing", tone: "change" },
  "invoice.line_edit":            { label: "Changed a line on a bill",         group: "billing", tone: "change" },
  "invoice.line_remove":          { label: "Removed a line from a bill",       group: "billing", tone: "danger" },
  "billing.report_downloaded":    { label: "Downloaded the payment ledger",    group: "billing", tone: "download" },
  "consent.form_saved":           { label: "Saved the consent form",           group: "consent", tone: "change" },
  "consent.link_made":            { label: "Sent a consent link",              group: "consent", tone: "create" },
  "consent.recorded":             { label: "Recorded a patient's consent",     group: "consent", tone: "create" },
};

/** The groups offered as quick filters. `match` is what the server searches the action for. */
export const AUDIT_GROUPS = [
  { key: "", label: "Everything", match: "" },
  { key: "patient", label: "Patient records", match: "patient." },
  { key: "visit", label: "Visits", match: "encounter." },
  { key: "billing", label: "Billing", match: "invoice." },
  { key: "consent", label: "Consent", match: "consent." },
];

const words = (s) => s.replace(/[._]+/g, " ").trim().replace(/^./, (c) => c.toUpperCase());

export function describeAction(code) {
  return ACTIONS[code] || { label: words(code || "Unknown action"), group: "", tone: "view" };
}

/** "OPDEncounter" -> "Consultation", "ConsentForm" -> "Consent form"; anything else gets its words split. */
const RESOURCE_NAMES = { OPDEncounter: "Consultation", ConsentForm: "Consent form", ConsentRecord: "Signed consent", Invoice: "Bill", Payment: "Payment", Appointment: "Visit", Patient: "Patient", HospitalPatient: "Patient", Report: "Report", Prescription: "Prescription" };
const REPORT_NAMES = { ledger: "Payment ledger", summary: "Revenue summary" };

export function describeResource(type, id) {
  if (!type && !id) return "—";
  if (type === "Report") return REPORT_NAMES[id] || (id ? `Report ${id}` : "Report");
  const name = RESOURCE_NAMES[type] || (type || "").replace(/([a-z])([A-Z])/g, "$1 $2");
  if (!id) return name;
  const short = String(id).length > 12 ? `${String(id).slice(0, 8)}…` : `#${id}`;
  return `${name} ${short}`;
}

export function initialsOf(email) {
  const base = String(email || "?").split("@")[0].replace(/[._-]+/g, " ").trim();
  const parts = base.split(" ").filter(Boolean);
  return ((parts[0]?.[0] || "?") + (parts[1]?.[0] || "")).toUpperCase();
}

const ROLE_NAMES = { hospital_admin: "Hospital admin", front_desk: "Front desk", doctor: "Doctor", nurse: "Nurse", lab: "Lab", pharmacy: "Pharmacy" };
export const roleName = (role) => ROLE_NAMES[role] || (role ? words(role) : "");

/** "Today, 4:20 pm", "Yesterday, 9:05 am", "12 Nov 2026, 12:20 pm" */
export function whenText(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true }).toLowerCase();
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(new Date()) - startOf(d)) / 86400000);
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Yesterday, ${time}`;
  return `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}, ${time}`;
}
