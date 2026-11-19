/** components/reports/reportFormat.js — how the ledger's numbers are shown, the time-range choices, and the filter state of the Payment Ledger page. */
import { toLocalISODate } from "../../utils/dates";

export const rupees = (v) => `₹${Number(v || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** One cell as text, by the kind of its column (text, int, money). */
export function formatCell(value, kind) {
  if (value === null || value === undefined || value === "") return "—";
  if (kind === "money") return rupees(value);
  if (kind === "int") return Number(value).toLocaleString("en-IN");
  return String(value);
}

// ── time range ──────────────────────────────────────────────────────────────────────────────────
export const PRESETS = [
  ["today", "Today"], ["yesterday", "Yesterday"], ["week", "This week"], ["last7", "Last 7 days"],
  ["month", "This month"], ["last30", "Last 30 days"], ["lastmonth", "Last month"],
];

const day = (d) => toLocalISODate(d);
const shift = (d, days) => { const n = new Date(d); n.setDate(n.getDate() + days); return n; };
const parseDay = (iso) => new Date(`${iso}T00:00:00`);

/** An ISO date moved by some days. */
export const shiftDays = (iso, days) => day(shift(parseDay(iso), days));

/** The first and last day of a preset. Weeks start on Monday. */
export function presetRange(key, today = new Date()) {
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  switch (key) {
    case "today": return { date_from: day(t), date_to: day(t) };
    case "yesterday": return { date_from: day(shift(t, -1)), date_to: day(shift(t, -1)) };
    case "week": return { date_from: day(shift(t, -((t.getDay() + 6) % 7))), date_to: day(t) };
    case "last7": return { date_from: day(shift(t, -6)), date_to: day(t) };
    case "month": return { date_from: day(new Date(t.getFullYear(), t.getMonth(), 1)), date_to: day(t) };
    case "lastmonth": return { date_from: day(new Date(t.getFullYear(), t.getMonth() - 1, 1)), date_to: day(new Date(t.getFullYear(), t.getMonth(), 0)) };
    case "last30": default: return { date_from: day(shift(t, -29)), date_to: day(t) };
  }
}

/** The key of the preset whose days match these dates, or "custom". */
export function presetOf(date_from, date_to) {
  const hit = PRESETS.find(([key]) => { const r = presetRange(key); return r.date_from === date_from && r.date_to === date_to; });
  return hit ? hit[0] : "custom";
}

export function daysBetween(from, to) {
  return Math.round((parseDay(to) - parseDay(from)) / 86400000) + 1;
}

/** "1 Nov – 30 Nov 2026", or with both years when the range crosses a year. */
export function rangeLabel(from, to) {
  const a = parseDay(from), b = parseDay(to);
  const dm = (d) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  const full = (d) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  if (from === to) return full(a);
  return a.getFullYear() === b.getFullYear() ? `${dm(a)} – ${full(b)}` : `${full(a)} – ${full(b)}`;
}

// ── filter state ────────────────────────────────────────────────────────────────────────────────
/** The filters a person can add, in the order the menu offers them. `list` names the pick list in the ledger's options; `single` filters take one choice. */
export const FILTER_DEFS = [
  { key: "payment_mode", label: "Payment mode", list: "payment_modes", plain: true },
  { key: "doctor", label: "Doctor", list: "doctors" },
  { key: "department", label: "Department", list: "departments" },
  { key: "branch", label: "Branch", list: "branches" },
  { key: "category", label: "Service category", list: "categories" },
  { key: "service", label: "Service", list: "services" },
  { key: "visit_type", label: "Visit type", list: "visit_types", valued: true },
  { key: "status", label: "Bill status", list: "statuses", valued: true },
  { key: "visit_status", label: "Visit status", list: "visit_statuses", valued: true },
  { key: "patient_type", label: "Patients", list: "patient_types", valued: true, single: true },
  { key: "reference", label: "Transaction reference", list: "references", valued: true, single: true },
  { key: "payer", label: "Paid by", list: "payers", valued: true, single: true },
];
export const LIST_FILTERS = FILTER_DEFS.filter((d) => !d.single).map((d) => d.key);
export const SINGLE_FILTERS = FILTER_DEFS.filter((d) => d.single).map((d) => d.key);

/** The pick list of a filter as [{value, label}], whatever shape the server sent it in. */
export function optionsOf(def, options) {
  const list = options?.[def.list] || [];
  if (def.plain) return list.map((v) => ({ value: v, label: v }));
  if (def.valued) return list.map((o) => ({ value: o.value, label: o.label }));
  return list.map((o) => ({ value: o.id, label: o.name }));
}

export const CLEARED = { ...Object.fromEntries(LIST_FILTERS.map((k) => [k, []])), ...Object.fromEntries(SINGLE_FILTERS.map((k) => [k, "all"])), amount_min: "", amount_max: "", q: "" };

export const emptyFilters = () => ({ ...presetRange("last30"), ...CLEARED });

/** Filters from the page address. */
export function filtersFromParams(params) {
  const f = emptyFilters();
  ["date_from", "date_to", "q", "amount_min", "amount_max", ...SINGLE_FILTERS].forEach((k) => { if (params.get(k)) f[k] = params.get(k); });
  LIST_FILTERS.forEach((k) => { const v = params.get(k); if (v) f[k] = v.split(",").filter(Boolean); });
  return f;
}

/** The query string of the ledger: the dates, and only the filters that are set. The page address and the server read the same names. */
export function toQuery(filters) {
  const q = new URLSearchParams();
  q.set("date_from", filters.date_from);
  q.set("date_to", filters.date_to);
  LIST_FILTERS.forEach((k) => { if (filters[k].length) q.set(k, filters[k].join(",")); });
  SINGLE_FILTERS.forEach((k) => { if (filters[k] && filters[k] !== "all") q.set(k, filters[k]); });
  ["amount_min", "amount_max"].forEach((k) => { if (String(filters[k]).trim() !== "") q.set(k, String(filters[k]).trim()); });
  if (filters.q.trim()) q.set("q", filters.q.trim());
  return q;
}
