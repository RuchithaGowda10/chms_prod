/** pages/patient/DashboardPage.jsx */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Building2, Calendar, ClipboardList, FlaskConical, Search, Stethoscope } from "lucide-react";
import { AppShell }    from "../../components/layout/AppShell";
import { PageShell }   from "../../components/common/PageShell";
import { useMyBookings, usePatientProfile, usePlatformStats, useDocumentCounts, useSpecialties } from "../../hooks/usePatientData";
import { bookingsForPatient } from "../../api/patient";
import { useAuth }     from "../../hooks/useAuth";
import { usePatientContext } from "../../context/PatientContext";
import ROUTES          from "../../config/routes.config";
import { PORTAL_APPOINTMENT_BADGE as BADGE } from "../../constants/badges";
import { todayLocal } from "../../utils/dates";


const QUICK_LINKS = [
  { label: "Book an Appointment", icon: Calendar,      to: "#doctors" },
  { label: "Find a Hospital",     icon: Building2,     to: "#hospitals" },
  { label: "View Health Journey", icon: ClipboardList, to: ROUTES.PATIENT.RECORDS },
];

// "2026-11-16" + "12:15" → "Today · Mon, 16 Nov · 12:15 PM"
function whenLabel(date, time) {
  if (!date) return "—";
  const [y, m, d] = String(date).split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const day = dt.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
  const diff = Math.round((dt - new Date(new Date().setHours(0, 0, 0, 0))) / 86400000);
  const rel = diff === 0 ? "Today · " : diff === 1 ? "Tomorrow · " : "";
  let t = "";
  if (time) {
    const [hh, mm] = String(time).split(":").map(Number);
    t = ` · ${((hh + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${hh >= 12 ? "PM" : "AM"}`;
  }
  return `${rel}${day}${t}`;
}


const STAT_CARDS = ({ upcoming, visited, doctors, records, loading }) => [
  { label: "Upcoming appointments", icon: Calendar,     value: loading ? null : upcoming, to: ROUTES.PATIENT.APPOINTMENTS },
  { label: "Hospitals visited",     icon: Building2,    value: loading ? null : visited,  to: "#hospitals" },
  { label: "Available doctors",     icon: Stethoscope,  value: doctors,                   to: "#doctors" },
  { label: "Reports and documents", icon: FlaskConical, value: records,                   to: ROUTES.PATIENT.MY_REPORTS },
];

// Status color map for booking cards
const STATUS_COLORS = {
  scheduled:   { bg: "var(--color-primary-light)", border: "var(--color-primary)" },
  waiting:     { bg: "var(--color-warning-light)",  border: "var(--color-warning)" },
  vitals_done: { bg: "var(--color-success-light)",  border: "var(--color-success)" },
  in_progress: { bg: "var(--color-info-light)",     border: "var(--color-info)" },
  done:        { bg: "var(--color-success-light)",  border: "var(--color-success)" },
  cancelled:   { bg: "var(--color-error-light)",    border: "var(--color-error)" },
};

export default function PatientDashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const { data, isLoading } = useMyBookings();
  const { selectedPatient } = usePatientContext();
  const { data: profile } = usePatientProfile();
  // Everything on this page follows the person picked in the sidebar (Myself or a family member).
  const bookings = bookingsForPatient(data?.results, selectedPatient, profile?.awpid);
  // "Upcoming" = still active (not done/cancelled/no_show) AND its day hasn't
  const todayStr = todayLocal();
  const upcoming = bookings.filter(b =>
    !["done", "cancelled", "no_show"].includes(b.status) && b.date >= todayStr
  );

  // Hospitals the patient has actually been seen at (completed visits), not every hospital on the platform.
  const hospitalsVisited = new Set(bookings.filter(b => b.status === "done").map(b => b.hospital_id)).size;

  const { data: stats } = usePlatformStats();
  const { data: docCounts } = useDocumentCounts(selectedPatient);

  // Find Doctors & Hospitals is its own page (not in the sidebar): the hero search, quick actions and stat cards open it.
  const [query, setQuery] = useState("");
  const [specialty, setSpecialty] = useState("");
  const { data: specData } = useSpecialties();
  const specialties = specData?.results || [];
  const openFind = ({ tab, q, spec } = {}) => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (spec) p.set("spec", spec);
    if (tab === "hospitals") p.set("tab", "hospitals");
    const qs = p.toString();
    navigate(qs ? `${ROUTES.PATIENT.FIND}?${qs}` : ROUTES.PATIENT.FIND);
  };
  const go = (to) => (to === "#doctors" ? openFind() : to === "#hospitals" ? openFind({ tab: "hospitals" }) : navigate(to));
  const goSearch = () => openFind({ q: query.trim(), spec: specialty });

  const greeting = () => {
    const h = new Date().getHours();
    if (h < 12) return "Good morning";
    if (h < 17) return "Good afternoon";
    return "Good evening";
  };
  const firstName = (selectedPatient.isSelf ? (user?.full_name || user?.email?.split("@")[0] || "there") : selectedPatient.name || "there").split(" ")[0];

  return (
    <AppShell>
      <PageShell title="">
        {/* Hero — greeting and a single search that opens Find Doctors & Hospitals */}
        <div className="hero-card" style={{ marginBottom: 24, padding: "28px 28px 28px" }}>
          <div style={{ fontFamily: "var(--font-display)", fontSize: "var(--font-size-h1)", fontWeight: 600, letterSpacing: "-0.01em", lineHeight: 1.25, color: "var(--color-hero-text)" }}>
            {greeting()}, <em style={{ fontStyle: "italic" }}>{firstName}</em>
          </div>
          <div style={{ fontSize: "var(--font-size-base)", fontWeight: 500, color: "var(--color-hero-muted)", marginTop: 4, marginBottom: 20 }}>
            Your health journey, all in one place.
          </div>
          <form onSubmit={e => { e.preventDefault(); goSearch(); }} style={{ display: "flex", gap: 10, flexWrap: "wrap", maxWidth: 620 }}>
            <div style={{ position: "relative", flex: "1 1 280px" }}>
              <Search size={16} style={{ position: "absolute", left: 16, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-muted)" }} />
              <input value={query} onChange={e => setQuery(e.target.value)} aria-label="Search doctors or hospitals"
                placeholder="Search doctors or hospitals"
                style={{ width: "100%", boxSizing: "border-box", padding: "13px 16px 13px 42px", fontSize: "var(--font-size-md)", borderRadius: 12, border: "none", background: "#fff", color: "var(--color-text)" }} />
            </div>
            <select value={specialty} onChange={e => setSpecialty(e.target.value)} aria-label="Specialization" style={{ padding: "0 12px", minHeight: 44, borderRadius: 12, border: "none", background: "#fff", color: "var(--color-text)", fontSize: "var(--font-size-base)" }}>
              <option value="">All specialties</option>
              {specialties.map(s => <option key={s.name} value={s.name}>{s.name}</option>)}
            </select>
            <button type="submit" style={{ padding: "0 22px", minHeight: 44, borderRadius: 12, border: "1px solid color-mix(in srgb, var(--color-hero-text) 30%, transparent)", background: "#fff", color: "var(--color-primary-text, var(--color-primary))", fontWeight: 700, cursor: "pointer" }}>
              Search
            </button>
          </form>
        </div>

          <>
            <style>{`
              .ql-tile { transition: transform 160ms ease, box-shadow 160ms ease; }
              .ql-tile:hover { transform: translateY(-2px); box-shadow: 0 8px 24px rgba(0,0,0,0.10) !important; }
            `}</style>

            {/* Health overview — icon and number side by side */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 14, marginBottom: 24 }}>
              {STAT_CARDS({ upcoming: upcoming.length, visited: hospitalsVisited, doctors: stats?.doctors, records: docCounts?.total, loading: isLoading }).map(s => (
                <button key={s.label} onClick={() => go(s.to)} className="card card--interactive ql-tile"
                  style={{ textAlign: "left", padding: "14px 16px", cursor: "pointer", display: "flex", alignItems: "center", gap: 12 }}>
                  <div className="icon-chip icon-chip--green" style={{ width: 42, height: 42, flexShrink: 0 }}><s.icon size={20} /></div>
                  <div style={{ fontFamily: "var(--font-display)", fontSize: "var(--font-size-display)", fontWeight: 700, lineHeight: 1, flexShrink: 0 }}>{s.value ?? "—"}</div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: "var(--font-size-base)", lineHeight: 1.25 }}>{s.label}</div>
                  </div>
                </button>
              ))}
            </div>

            <div style={{ marginBottom: 8 }}><span className="dot-label dot-label--green">Quick actions</span></div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 14, marginBottom: 24 }}>
              {QUICK_LINKS.map(q => (
                <button key={q.label} onClick={() => go(q.to)} className="card card--interactive ql-tile"
                  style={{ textAlign: "left", padding: 16, cursor: "pointer", display: "flex", gap: 12, alignItems: "center" }}>
                  <div style={{ width: 42, height: 42, borderRadius: 12, background: "var(--color-primary)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    <q.icon size={20} />
                  </div>
                  <div style={{ fontWeight: 600, fontSize: "var(--font-size-md)" }}>{q.label}</div>
                </button>
              ))}
            </div>

            {/* Upcoming appointments — doctor first */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <span className="dot-label dot-label--green">Upcoming appointments</span>
              <button onClick={() => navigate(ROUTES.PATIENT.APPOINTMENTS)} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--color-primary-text, var(--color-primary))", fontWeight: 700, fontSize: "var(--font-size-base)" }}>View all</button>
            </div>
            {isLoading ? (
              <div className="card" style={{ padding: 32, textAlign: "center", color: "var(--color-text-muted)" }}>Loading…</div>
            ) : upcoming.length === 0 ? (
              <div className="card" style={{ padding: 36, textAlign: "center" }}>
                <div style={{ fontFamily: "var(--font-display)", fontSize: "var(--font-size-lg)", fontWeight: 600, marginBottom: 6 }}>No upcoming appointments</div>
                <div style={{ fontSize: "var(--font-size-base)", color: "var(--color-text-muted)", marginBottom: 14 }}>Find a doctor to book your next visit.</div>
                <button className="btn-primary" onClick={() => openFind()}>Find a doctor</button>
              </div>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 14, marginBottom: 28 }}>
                {upcoming.slice(0, 2).map(b => {
                  const st = STATUS_COLORS[b.status] || { bg: "#F8F8F6", border: "var(--color-border)" };
                  return (
                    <article key={b.patient_booking_id} className="card" style={{ padding: 18, display: "grid", gap: 14 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
                        <div style={{ display: "flex", gap: 12, minWidth: 0 }}>
                          {b.doctor_photo ? (
                            <img src={b.doctor_photo} alt="" style={{ width: 60, height: 60, borderRadius: "50%", objectFit: "cover", flexShrink: 0 }} />
                          ) : (
                            <div aria-hidden="true" style={{ width: 60, height: 60, borderRadius: "50%", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
                              background: "var(--color-primary-light)", color: "var(--color-primary-text, var(--color-primary))", fontWeight: 700, fontSize: "var(--font-size-lg)" }}>
                              {(b.doctor || "Dr").replace(/^dr\.?\s*/i, "").split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase()}
                            </div>
                          )}
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: "var(--font-size-xl)", lineHeight: 1.25 }}>{b.doctor}</div>
                            <div style={{ fontSize: "var(--font-size-md)", fontWeight: 600, color: "var(--color-text-secondary)" }}>{b.doctor_specialisation || "Specialisation not listed"}{b.doctor_experience_years != null ? ` · ${b.doctor_experience_years} yrs experience` : ""}</div>
                            {b.doctor_id && b.hospital_id && (
                              <button onClick={() => navigate(ROUTES.PATIENT.DOCTOR_PROFILE(b.hospital_id, b.doctor_id))}
                                style={{ padding: 0, background: "none", border: "none", cursor: "pointer", fontSize: "var(--font-size-sm)", fontWeight: 700, color: "var(--color-primary-text, var(--color-primary))" }}>
                                View doctor profile
                              </button>
                            )}
                          </div>
                        </div>
                        <span className={`badge ${BADGE[b.status] || "badge--neutral"}`} style={{ flexShrink: 0 }}>{b.status?.replace(/_/g, " ")}</span>
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 8, background: st.bg, borderRadius: 12, padding: 12 }}>
                        {[
                          { k: "When", v: whenLabel(b.date, b.time), sub: "", tone: "solid" },
                          { k: "Hospital", v: b.hospital, sub: [b.hospital_city, b.hospital_state].filter(Boolean).join(", "), tone: "plain" },
                          { k: "Room", v: b.room_name || "Assigned at check-in", sub: b.room_name && b.floor ? `Floor ${b.floor}` : "", tone: "plain" },
                          { k: "Queue token", v: b.token_number != null ? `#${b.token_number}` : "—", sub: "", tone: "outline" },
                        ].map(r => (
                          <div key={r.k} style={{
                            display: "grid", gridTemplateColumns: "130px minmax(0, 1fr)", alignItems: "center", gap: 12, minHeight: 56, padding: "8px 14px", borderRadius: 10,
                            background: r.tone === "solid" ? "var(--color-primary)" : "rgba(255,255,255,0.7)",
                            border: r.tone === "outline" ? "2px solid var(--color-primary)" : "1px solid transparent",
                            color: r.tone === "solid" ? "#fff" : "var(--color-text)",
                          }}>
                            <div style={{ fontSize: "var(--font-size-sm)", textTransform: "uppercase", letterSpacing: "0.06em", fontWeight: 700, color: r.tone === "solid" ? "#fff" : "var(--color-primary)", opacity: r.tone === "solid" ? 0.9 : 1 }}>{r.k}</div>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontFamily: "var(--font-display)", fontSize: r.k === "Queue token" ? "var(--font-size-xl)" : "var(--font-size-lg)", fontWeight: 700, lineHeight: 1.25 }}>{r.v}</div>
                              {r.sub && <div style={{ fontSize: "var(--font-size-base)", opacity: 0.85 }}>{r.sub}</div>}
                            </div>
                          </div>
                        ))}
                      </div>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button className="btn-primary" style={{ fontSize: "var(--font-size-sm)", padding: "7px 14px" }} onClick={() => navigate(`${ROUTES.PATIENT.APPOINTMENTS}?booking=${b.patient_booking_id}`)}>View details</button>
                        <button className="btn-outline" style={{ fontSize: "var(--font-size-sm)", padding: "7px 14px" }} onClick={() => navigate(`${ROUTES.PATIENT.APPOINTMENTS}?booking=${b.patient_booking_id}&action=reschedule`)}>Reschedule</button>
                        <button className="btn-outline" style={{ fontSize: "var(--font-size-sm)", padding: "7px 14px", color: "var(--color-error)", borderColor: "var(--color-error)" }} onClick={() => navigate(`${ROUTES.PATIENT.APPOINTMENTS}?booking=${b.patient_booking_id}&action=cancel`)}>Cancel</button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

          </>
      </PageShell>
    </AppShell>
  );
}
