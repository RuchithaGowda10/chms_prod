/** pages/ipd/common.jsx — what the IPD pages share: the options (lists, rules, staff, departments), who may do what, tabs, and small pieces. */
import { useEffect, useState } from "react";
import { useAuth } from "../../hooks/useAuth";
import { ipdApi, STAY_STATUS } from "../../api/ipd";
import "../../styles/ipd.css";

let cachedOptions = null;

/** The IPD options, fetched once per page load. */
export function useIpdOptions() {
  const [options, setOptions] = useState(cachedOptions);
  useEffect(() => {
    if (cachedOptions) return;
    ipdApi.options().then(o => { cachedOptions = o; setOptions(o); }).catch(() => setOptions({ lists: {}, settings: {} }));
  }, []);
  return options;
}

export function refreshIpdOptions() { cachedOptions = null; }

/** What the signed-in user may do on IPD pages (mirrors apps/ipd/views.py). */
export function useIpdRole() {
  const { user } = useAuth();
  const acts = new Set([user?.role, ...(user?.acts_as || [])]);
  if (user?.role === "all") ["doctor", "nurse", "front_desk", "hospital_admin"].forEach(r => acts.add(r));
  const admin = acts.has("hospital_admin");
  return {
    userId: user?.user_id,
    isDoctor: acts.has("doctor") || admin, isNurse: acts.has("nurse") || admin, isDesk: acts.has("front_desk") || admin, isAdmin: admin,
    doctorOnly: acts.has("doctor"), nurseOnly: acts.has("nurse"),
  };
}

/** Tabs with the keyboard pattern screen readers expect: Left/Right/Home/End move between tabs; only the chosen tab is in the Tab order.
 *  The page wraps the chosen tab's content in <div role="tabpanel" id={`${idBase}-panel`} aria-labelledby={`${idBase}-${value}`}>. */
export function Tabs({ tabs, value, onChange, label, idBase = "tabs" }) {
  function onKey(e) {
    const i = tabs.findIndex(t => t.value === value);
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    onChange(next.value);
    document.getElementById(`${idBase}-${next.value}`)?.focus();
  }
  return (
    <div className="ipd-tabs" role="tablist" aria-label={label} onKeyDown={onKey}>
      {tabs.map(t => (
        <button key={t.value} id={`${idBase}-${t.value}`} type="button" role="tab" className="ipd-tab" aria-selected={value === t.value}
                aria-controls={`${idBase}-panel`} tabIndex={value === t.value ? 0 : -1} onClick={() => onChange(t.value)}>
          {t.label}{t.count != null ? <span className="ipd-tab-count">{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function StayBadge({ status, awaitingBed }) {
  const s = awaitingBed ? { label: "Awaiting bed", badge: "badge--info" } : (STAY_STATUS[status] || { label: status, badge: "badge--neutral" });
  return <span className={`badge ${s.badge}`}>{s.label}</span>;
}

export function PatientLine({ patient }) {
  if (!patient) return <span className="ipd-muted">—</span>;
  const rest = [patient.uhid, patient.gender, patient.not_registered && patient.age_years != null ? `about ${patient.age_years} y` : ""].filter(Boolean);
  return <span><b>{patient.name}</b>{rest.length > 0 && <span className="ipd-muted"> · {rest.join(" · ")}</span>}</span>;
}

/** The label for a stored value; an unknown value is shown as words ("day_care" -> "Day care"), never as a raw code. */
export const humanize = (value) => { const t = String(value ?? "").replace(/_/g, " ").trim(); return t ? t[0].toUpperCase() + t.slice(1) : "—"; };
export const labelOf = (list, value) => (list || []).find(o => o.value === value)?.label || (value ? humanize(value) : "—");
export const money = (v) => v == null ? "—" : `₹${Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function openPdf(base64, fileName) {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const w = window.open(url, "_blank");
  if (!w) { const a = document.createElement("a"); a.href = url; a.download = fileName || "document.pdf"; a.click(); }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** The doctors who work in the chosen department (branch_department_id), from the IPD options. `all` is true when the department has none
 *  set up yet and the doctors of that branch are offered instead, so the screen can say so. */
export function doctorsOfDepartment(options, branchDepartmentId) {
  const doctors = options?.doctors || [];
  const place = (options?.departments || []).find(d => String(d.branch_department_id) === String(branchDepartmentId));
  if (!place) return { doctors: [], all: false, chosen: false };
  const mine = doctors.filter(d => (d.places || []).some(([b, dep]) => b === place.branch_id && dep === place.department_id));
  if (mine.length) return { doctors: mine, all: false, chosen: true };
  const branch = doctors.filter(d => (d.places || []).some(([b]) => b === place.branch_id));
  return { doctors: branch.length ? branch : doctors, all: true, chosen: true };
}
