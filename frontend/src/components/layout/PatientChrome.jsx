/** components/layout/PatientChrome.jsx
 *  Patient-portal-only pieces of the app shell: brand block, family switcher and top bar.
 *  Used by AppShell when the signed-in user is a patient.
 */
import { useContext, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Bell, Check, ChevronDown, Search } from "lucide-react";
import { PatientContext } from "../../context/PatientContext";
import { useNotificationSummary } from "../../hooks/usePatientData";
import { useAuth } from "../../hooks/useAuth";
import API_ENDPOINTS from "../../config/api.config";
import ROUTES from "../../config/routes.config";

const initialsOf = (name = "") => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "?";

/** Brand block at the top of the sidebar. */
export function PatientBrand({ collapsed }) {
  // The real Atomwalk logo on a white chip (same asset as the other roles' sidebar), with the portal name beside it.
  return (
    <div style={{ height: 76, boxSizing: "border-box", margin: 0, padding: collapsed ? "0 6px" : "0 16px", display: "flex", alignItems: "center", gap: 10, justifyContent: collapsed ? "center" : "flex-start", flexShrink: 0 }}>
      <div style={{ display: "inline-flex", alignItems: "center", background: "#fff", borderRadius: 10, padding: collapsed ? "5px 7px" : "7px 12px", boxShadow: "0 2px 8px rgba(0,0,0,0.15)", flexShrink: 0 }}>
        <img src="/branding/atomwalk-full.png" alt="Atomwalk Technologies"
          style={{ height: collapsed ? 18 : 28, width: "auto", objectFit: "contain", display: "block" }} />
      </div>
      {!collapsed && (
        <span style={{ fontSize: "var(--font-size-sm)", fontWeight: 600, lineHeight: 1.25, color: "var(--color-hero-text)", opacity: 0.92 }}>
          Clinical HMS<br />Patient Portal
        </span>
      )}
    </div>
  );
}

/** "son" -> "Son", "grand_parent" -> "Grand Parent": how a relationship reads under a family member's name. */
const titleCase = (text) => String(text || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/** Family members: Myself first, then each member, with the current one checked. */
export function PatientFamilySwitcher({ collapsed }) {
  const ctx = useContext(PatientContext);
  const { user } = useAuth();
  if (!ctx || collapsed) return null;
  const { familyMembers, isLoadingFamily, selectedPatient, selectPatient } = ctx;
  const people = [{ awpid: null, name: "Myself", rel: "Primary account", self: true },
    ...familyMembers.map(m => ({ awpid: m.awpid, name: m.full_name, rel: titleCase(m.relationship) || "Family member", self: false }))];
  return (
    <div style={{ marginBottom: 2 }}>
      {isLoadingFamily && <div style={{ padding: "6px 12px", fontSize: "var(--font-size-xs)", opacity: 0.7 }}>Loading…</div>}
      {people.map(p => {
        const active = p.self ? selectedPatient.isSelf : selectedPatient.awpid === p.awpid;
        return (
          <button key={p.awpid || "self"} onClick={() => (p.self ? selectPatient(null, null) : selectPatient(p.awpid, p.name))}
            className={`sb-link${active ? " sb-link--active" : ""}`} aria-pressed={active} title={p.name} style={{ width: "100%" }}>
            <span aria-hidden="true" style={{ width: 28, height: 28, borderRadius: "50%", background: "color-mix(in srgb, var(--color-hero-text) 22%, transparent)",
              display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: "var(--font-size-xs)", fontWeight: 700, flexShrink: 0 }}>
              {p.self ? initialsOf(user?.full_name || user?.email?.split("@")[0] || "Me") : initialsOf(p.name)}
            </span>
            <span style={{ flex: 1, minWidth: 0, textAlign: "left" }}>
              <span style={{ display: "block", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{p.name}</span>
              <span style={{ display: "block", fontSize: "var(--font-size-xs)", opacity: 0.7 }}>{p.rel}</span>
            </span>
            {active && <Check size={15} aria-label="Selected" />}
          </button>
        );
      })}
    </div>
  );
}

const TITLES = [
  [ROUTES.PATIENT.DASHBOARD, "Dashboard", "My Health"],
  [ROUTES.PATIENT.APPOINTMENTS, "Appointments", "My Health"],
  [ROUTES.PATIENT.MY_REPORTS, "My Reports", "My Health"],
  [ROUTES.PATIENT.RECORDS, "My Reports · Health Journey", "My Health"],
  [ROUTES.PATIENT.EMERGENCY_QR, "My Reports · Emergency QR", "My Health"],
  [ROUTES.PATIENT.NOTIFICATIONS, "Notifications", "My Health"],
  [ROUTES.PATIENT.FIND, "Find Doctors & Hospitals", "Explore"],
  [ROUTES.PATIENT.MY_PROFILE, "My Profile", "Account"],
  [ROUTES.PATIENT.SHARED_RECORDS_PRIVACY, "Shared Records Privacy", "Account"],
  [ROUTES.PATIENT.CORRECTION_REQUESTS, "Request a Correction", "Account"],
];

/** Top bar: breadcrumb and title, search, viewing badge, notifications, profile menu. */
export function PatientTopBar({ user, onLogout }) {
  const ctx = useContext(PatientContext);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [q, setQ] = useState("");
  const [menu, setMenu] = useState(false);
  const { data: notif } = useNotificationSummary(null);
  const unread = (notif?.unread_count ?? 0) > 0;

  const match = TITLES.filter(([p]) => pathname === p || pathname.startsWith(`${p}/`)).sort((a, b) => b[0].length - a[0].length)[0];
  const title = match ? match[1] : pathname.includes("/doctors") ? "Doctors" : "Patient Portal";
  const section = match ? match[2] : "Explore";
  const viewingOther = ctx && !ctx.selectedPatient.isSelf;
  const name = user?.full_name || user?.email?.split("@")[0] || "Patient";

  const item = { display: "block", width: "100%", textAlign: "left", padding: "10px 12px", background: "none", border: "none", borderRadius: 8, cursor: "pointer", fontSize: "var(--font-size-base)", color: "var(--color-text)" };

  return (
    <header style={{
      height: 76, boxSizing: "border-box", flexShrink: 0, display: "flex", alignItems: "center", gap: 12, padding: "0 24px",
      background: "linear-gradient(90deg, var(--color-hero) 0%, var(--color-hero-2) 100%)", color: "var(--color-hero-text)", position: "relative", zIndex: 2,
    }}>
      <div style={{ flex: "1 1 auto", minWidth: 0, overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>
        <div className="pt-crumb" style={{ fontSize: "var(--font-size-sm)", color: "var(--color-hero-muted)" }}>Patient Portal / {section}</div>
        <h1 style={{ margin: 0, fontSize: "var(--font-size-xl)", fontWeight: 700, letterSpacing: "-0.01em" }}>{title}</h1>
      </div>
      <form onSubmit={e => { e.preventDefault(); navigate(q.trim() ? `${ROUTES.PATIENT.FIND}?q=${encodeURIComponent(q.trim())}` : ROUTES.PATIENT.FIND); }}
        className="pt-search" style={{ flex: "0 1 360px", minWidth: 120, position: "relative" }}>
        <Search size={16} style={{ position: "absolute", left: 12, top: 12, color: "var(--color-text-muted)" }} />
        <input value={q} onChange={e => setQ(e.target.value)} aria-label="Search doctors or hospitals" placeholder="Search doctors, hospitals"
          style={{ width: "100%", boxSizing: "border-box", padding: "0 12px 0 36px", height: 44, borderRadius: 10, border: "none", background: "#fff", color: "var(--color-text)", fontSize: "var(--font-size-base)" }} />
      </form>
      {viewingOther && (
        <span className="pt-viewing" style={{ padding: "4px 12px", borderRadius: 999, fontSize: "var(--font-size-sm)", fontWeight: 600, background: "#E0F2FE", color: "#075985" }}>
          Viewing {ctx.selectedPatient.name}&rsquo;s records
        </span>
      )}
      <button onClick={() => navigate(ROUTES.PATIENT.NOTIFICATIONS)} aria-label="Notifications" style={{
        position: "relative", width: 44, height: 44, flexShrink: 0, borderRadius: 10, border: "none", background: "#fff", color: "var(--color-text)", cursor: "pointer",
        display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
        <Bell size={18} />
        {unread && <span style={{ position: "absolute", top: 8, right: 10, width: 9, height: 9, borderRadius: "50%", background: "#DC2626", border: "2px solid #fff" }} />}
      </button>
      <div style={{ position: "relative" }} tabIndex={0} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false); }}>
        <button onClick={() => setMenu(m => !m)} aria-haspopup="true" style={{
          display: "inline-flex", alignItems: "center", gap: 10, height: 44, padding: "0 10px 0 6px", borderRadius: 10, border: "none", background: "#fff", color: "var(--color-text)", cursor: "pointer", fontWeight: 600 }}>
          <span aria-hidden="true" style={{ width: 30, height: 30, borderRadius: "50%", background: "var(--color-primary-light)", color: "var(--color-primary-text, var(--color-primary))", display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: "var(--font-size-sm)", fontWeight: 700 }}>
            {user?.photo ? <img src={user.photo} alt="" style={{ width: "100%", height: "100%", borderRadius: "50%", objectFit: "cover" }} /> : initialsOf(name)}
          </span>
          <span className="pt-name">{viewingOther ? ctx.selectedPatient.name : name}</span>
          <ChevronDown size={15} />
        </button>
        {menu && (
          <div className="card" style={{ position: "absolute", right: 0, top: 48, width: 220, padding: 8, zIndex: 20, color: "var(--color-text)" }}>
            <button style={item} onClick={() => { setMenu(false); navigate(ROUTES.PATIENT.MY_PROFILE); }}>My Profile</button>
            <button style={item} onClick={() => { setMenu(false); navigate(ROUTES.PATIENT.SHARED_RECORDS_PRIVACY); }}>Shared Records Privacy</button>
            <button style={{ ...item, color: "var(--color-error)" }} onClick={() => { setMenu(false); onLogout(); }}>Sign out</button>
          </div>
        )}
      </div>
    </header>
  );
}
