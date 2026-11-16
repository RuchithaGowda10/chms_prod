/** My Health Journey: tabs for insights timeline, vaccine record, visits, medicines and growth, for the account owner or a linked family member. */
import { useState, useEffect, useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Syringe, Activity, Building2, TrendingUp, Pill, FileText, ChevronDown } from "lucide-react";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import ReportsTabs from "../../components/patient/ReportsTabs";
import { usePaginatedList } from "../../hooks/usePaginatedList";
import { usePortalQuery } from "../../hooks/usePortalQuery";
import { useHealthSummary, usePatientProfile, useTimeline } from "../../hooks/usePatientData";
import apiClient     from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import ROUTES from "../../config/routes.config";
import { usePatientContext } from "../../context/PatientContext";
import HealthSummaryCard from "./components/HealthSummaryCard";
import HealthJourney from "../../components/healthJourney/HealthJourney";
import { openPatientDocument } from "../../api/patient";
import { PORTAL_APPOINTMENT_BADGE as BADGE } from "../../constants/badges";
import { fmtDate } from "../../utils/reports";
// Tab definitions — id maps to the rendered panel below.
const ALL_TABS = [
  { id: "health-timeline", label: "Insights Timeline", icon: Activity,  pediatricOnly: false },
  { id: "vaccine-record",  label: "Vaccine Record",   icon: Syringe,   pediatricOnly: true },
  { id: "visits",          label: "Visits", icon: Building2, pediatricOnly: false },
  { id: "medicines",       label: "Medicines",        icon: Pill,      pediatricOnly: false },
  { id: "growth",          label: "Growth",           icon: TrendingUp, pediatricOnly: true  },
];

function TabBar({ active, onChange, isAdult }) {
  const tabs = ALL_TABS.filter(t => !(isAdult && t.pediatricOnly));
  return (
    <div style={{
      background: "var(--color-surface)",
      border: "1px solid var(--color-border)",
      borderRadius: 14,
      padding: "6px 8px",
      display: "flex", gap: 4,
      marginBottom: 20,
      overflowX: "auto",
    }}>
      {tabs.map(tab => {
        const isActive = tab.id === active;
        const Icon = tab.icon;
        return (
          <button
            key={tab.id}
            onClick={() => onChange(tab.id)}
            style={{
              padding: "8px 18px", fontSize: "var(--font-size-base)", fontWeight: isActive ? 700 : 500,
              cursor: "pointer", border: "none", borderRadius: 10,
              whiteSpace: "nowrap", transition: "all 0.15s ease",
              display: "inline-flex", alignItems: "center", gap: 7,
              background: isActive
                ? "linear-gradient(135deg, var(--color-hero) 0%, var(--color-hero-2) 100%)"
                : "transparent",
              color: isActive ? "var(--color-hero-text)" : "var(--color-text-muted)",
            }}
          >
            {Icon && <Icon size={15} />}
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

// Sir's health-journey views (insights timeline, growth, immunisation record) for the patient being viewed, one section per tab.
function InsightsPanel({ awpid, name, section }) {
  const navigate = useNavigate();
  // Carries the vaccine to the booking form, which fills the reason from it.
  const bookVaccine = (r) => {
    try { sessionStorage.setItem("bookingReason", `Vaccination: ${r.vaccine} dose ${r.dose}`); } catch { /* the form is just left empty */ }
    navigate(ROUTES.PATIENT.HOSPITALS);
  };
  const children = useMemo(() => [{ id: awpid, name: name || "Your" }], [awpid, name]);
  const openDocument = useMemo(
    () => (id) => openPatientDocument(id, { patient: awpid }),
    [awpid],
  );
  if (!awpid) return null;
  return (
    <HealthJourney key={`${awpid}-${section}`} http={apiClient} children={children} section={section} onOpenDocument={openDocument}
      onBookVaccine={bookVaccine}
      emptyAction={{ label: "Upload a report", onClick: () => navigate(ROUTES.PATIENT.MY_REPORTS) }} />
  );
}

export default function PatientRecordsPage() {
  const [searchParams] = useSearchParams();
  const { selectedPatient, selectPatient, familyMembers } = usePatientContext();
  const [activeTab, setActiveTab] = useState("health-timeline");
  const navigate = useNavigate();
  const [openVisits, setOpenVisits] = useState(() => new Set());   // visits whose details are expanded
  const [openRx, setOpenRx] = useState(() => new Set());           // prescriptions whose medicines are expanded

  useEffect(() => {
    const qAwpid = searchParams.get("patient_awpid") || "";
    const qName  = searchParams.get("patient_name") || "";
    if (qAwpid) selectPatient(qAwpid, qName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const patientAwpid = selectedPatient.awpid || "";
  const patientName  = selectedPatient.isSelf ? "" : selectedPatient.name;
  const params = patientAwpid ? { patient_awpid: patientAwpid } : {};

  const { data: summary, isLoading: summaryLoading, error: summaryError } =
    useHealthSummary(selectedPatient);
  const { data: growth } =
    usePortalQuery(API_ENDPOINTS.PORTAL.GROWTH, { params });

  const ageYears = growth?.age_years ?? null;
  const isAdult  = ageYears !== null && ageYears >= 18;

  const { data: profile } = usePatientProfile({ skip: !selectedPatient.isSelf });

  const familyMember = !selectedPatient.isSelf
    ? (familyMembers || []).find(m => m.awpid === patientAwpid)
    : null;
  const heroGender = selectedPatient.isSelf ? (profile?.gender || "") : (familyMember?.gender || "");
  const heroPhoto  = selectedPatient.isSelf ? (profile?.photo || "") : "";

  const { items: records, isLoading: recordsLoading, isLoadingMore, hasMore, loadMore } =
    usePaginatedList(API_ENDPOINTS.PORTAL.MY_RECORDS, { pageSize: 20, params });
  const { items: prescriptions, isLoading: medicinesLoading } =
    usePaginatedList(API_ENDPOINTS.PORTAL.PRESCRIPTIONS, { pageSize: 20, params });
  // Documents the hospital itself issued (consultation note, prescription); files the patient uploaded stay in My Reports.
  const { items: issuedDocs } = usePaginatedList(API_ENDPOINTS.PORTAL.DOCUMENTS, { pageSize: 50, params: { review: "all", ...params } });
  // The visit cards come from my-records; a growth check and the medicines prescribed that day go inside their visit.
  const { data: timeline } = useTimeline(patientAwpid, 100, { skip: activeTab !== "visits" });
  const feed = useMemo(() => {
    const day = (d) => String(d || "").slice(0, 10);
    const oldestLoaded = records.length ? records.map(r => day(r.date)).sort()[0] : "";
    const events = (timeline?.results || [])
      .filter(e => e.type === "growth")
      .filter(e => !hasMore || !oldestLoaded || day(e.date) >= oldestLoaded)       // nothing older than visits not loaded yet
      .map((e, i) => ({ kind: "event", date: day(e.date), key: "e" + i, e }));
    const visits = records.map((r, i) => ({ r, i })).filter(({ r }) => r.status === "done")
      .map(({ r, i }) => ({ kind: "visit", date: day(r.date), key: "v" + i, r, rx: [], growth: [], docs: [] }));
    const firstOn = new Map();
    visits.forEach(v => { if (!firstOn.has(v.date)) firstOn.set(v.date, v); });
    events.forEach(ev => {
      const v = firstOn.get(ev.date);
      if (v && ev.e.type === "growth") v.growth.push(ev.e);
    });
    issuedDocs.filter(d => d.uploaded_by === "staff" || d.source_hospital_id).forEach(d => {
      const v = firstOn.get(day(d.document_date || d.created_at));
      if (v) v.docs.push(d);
    });
    prescriptions.forEach(rx => {
      const v = visits.find(x => x.date === day(rx.created_at) && x.r.hospital === rx.hospital);
      if (v) v.rx.push(rx);
    });
    return visits.sort((a, b) => b.date.localeCompare(a.date));
  }, [records, timeline, prescriptions, issuedDocs, hasMore]);

  return (
    <AppShell>
      <PageShell title={patientName ? `${patientName}'s Health Journey` : "My Health Journey"}>
        <ReportsTabs />
        {/* Patient profile header — always visible across all tabs */}
        <HealthSummaryCard
          displayName={patientName || summary?.patient_name}
          photo={heroPhoto}
          gender={heroGender}
          summary={summary}
          summaryLoading={summaryLoading}
          summaryError={summaryError}
          growth={growth}
        />

        {/* Tab switcher */}
        <TabBar active={activeTab} onChange={setActiveTab} isAdult={isAdult} />

        {/* ── Health Timeline tab ────────────────────────────────── */}
        {activeTab === "health-timeline" && (
          <InsightsPanel awpid={patientAwpid || profile?.awpid || ""} name={patientName} section={isAdult ? undefined : "timeline"} />
        )}

        {/* ── Medicines tab: what each hospital prescribed, newest first ─────────── */}
        {activeTab === "medicines" && (
          medicinesLoading ? (
            <div className="card" style={{ padding: 40, textAlign: "center", color: "var(--color-text-muted)" }}>Loading medicines…</div>
          ) : prescriptions.length === 0 ? (
            <div className="card" style={{ padding: 44, textAlign: "center" }}>
              <div style={{ fontFamily: "var(--font-display)", fontSize: "var(--font-size-lg)", fontWeight: 600, marginBottom: 6 }}>No medicines yet</div>
              <div style={{ fontSize: "var(--font-size-base)", color: "var(--color-text-muted)" }}>Medicines a doctor prescribes will appear here after each visit.</div>
            </div>
          ) : (
            <div style={{ display: "grid", gap: 12 }}>
              {prescriptions.map((rx) => { const rxOpen = openRx.has(rx.opd_prescription_id); const toggleRx = () => setOpenRx(prev => { const n = new Set(prev); n.has(rx.opd_prescription_id) ? n.delete(rx.opd_prescription_id) : n.add(rx.opd_prescription_id); return n; }); return (
                <div key={rx.opd_prescription_id} style={{ background: "var(--color-surface)", border: "1px solid " + (rxOpen ? "var(--color-primary)" : "var(--color-border)"), borderRadius: 16, overflow: "hidden" }}>
                  <div role="button" tabIndex={0} aria-expanded={rxOpen} onClick={toggleRx}
                    onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleRx(); } }}
                    style={{ padding: "12px 18px", borderBottom: rxOpen ? "1px solid var(--color-border)" : "none", cursor: "pointer", display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
                    {(() => {
                      const d = new Date(rx.created_at);
                      return (
                        <div aria-label={"Prescribed on " + fmtDate(rx.created_at)} style={{ width: 56, flexShrink: 0, textAlign: "center", borderRadius: 12, padding: "6px 0", background: "var(--color-primary-light)", color: "var(--color-primary-text, var(--color-primary))" }}>
                          <div style={{ fontSize: "var(--font-size-xl)", fontWeight: 700, lineHeight: 1.1 }}>{String(d.getDate()).padStart(2, "0")}</div>
                          <div style={{ fontSize: "var(--font-size-xs)", fontWeight: 700, textTransform: "uppercase" }}>{d.toLocaleDateString("en-IN", { month: "short" })} {d.getFullYear()}</div>
                        </div>
                      );
                    })()}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: "var(--font-size-lg)" }}>{rx.hospital}</div>
                      <div style={{ fontSize: "var(--font-size-base)", color: "var(--color-text-secondary)", marginTop: 2 }}>
                        Dr. {rx.doctor_name}{rx.rx_number ? " · " + rx.rx_number : ""}
                      </div>
                      {!rxOpen && (rx.items || []).length > 0 && (
                        <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)", marginTop: 4 }}>
                          {(rx.items || []).length} medicine{(rx.items || []).length === 1 ? "" : "s"}: {(rx.items || []).map(it => it.drug_name).join(", ")}
                        </div>
                      )}
                    </div>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "6px 12px", borderRadius: 999, border: "1px solid var(--color-border)", fontSize: "var(--font-size-sm)", fontWeight: 600, color: "var(--color-primary-text, var(--color-primary))" }}>
                      {rxOpen ? "Hide medicines" : "Show medicines"}
                      <ChevronDown size={16} style={{ transform: rxOpen ? "rotate(180deg)" : "none", transition: "transform 0.15s ease" }} />
                    </span>
                  </div>
                  {rxOpen && <div style={{ padding: "8px 18px 14px", overflowX: "auto" }}>
                    <table style={{ width: "100%", fontSize: "var(--font-size-base)", borderCollapse: "collapse" }}>
                      <thead>
                        <tr style={{ textAlign: "left", color: "var(--color-text-muted)", fontSize: "var(--font-size-xs)" }}>
                          <th style={{ padding: "6px 8px 6px 0" }}>Medicine</th><th>Dose</th><th>Frequency</th><th>Quantity</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(rx.items || []).map((it, i) => (
                          <tr key={i} style={{ borderTop: "1px solid var(--color-border)" }}>
                            <td style={{ padding: "7px 8px 7px 0", fontWeight: 600 }}>{it.drug_name}</td>
                            <td>{it.dosage || "–"}</td><td>{it.frequency || "–"}</td><td>{it.quantity ?? "–"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>}
                </div>
              ); })}
            </div>
          )
        )}

        {/* ── Visits tab ────────────────────────────────────────── */}
        {activeTab === "visits" && (
          recordsLoading ? (
            <div className="card" style={{ padding: 40, textAlign: "center", color: "var(--color-text-muted)" }}>
              Loading visits…
            </div>
          ) : feed.length === 0 ? (
            <div className="card" style={{ padding: 44, textAlign: "center" }}>
              <div style={{ fontFamily: "var(--font-display)", fontSize: "var(--font-size-lg)", fontWeight: 600, marginBottom: 6 }}>
                No visits yet
              </div>
              <div style={{ fontSize: "var(--font-size-base)", color: "var(--color-text-muted)" }}>
                Your consultation history will appear here after each hospital visit.
              </div>
            </div>
          ) : (
            <div style={{ display: "grid", gap: 12 }}>
              <p style={{ margin: 0, fontSize: "var(--font-size-base)", color: "var(--color-text-secondary)" }}>
                Your completed hospital visits, newest first. Choose “Show details” on a visit to see the reason, vitals, diagnosis and medicines from that day.
              </p>
              {feed.map(item => (() => {
                const r = item.r;
                const v = r.vitals || {};
                const heightCm = item.growth.map(g => (g.subtitle || "").match(/Height ([\d.]+) cm/)).find(Boolean)?.[1];
                const vitalTiles = [
                  ["Blood pressure", v.bp], ["Pulse", v.pulse && v.pulse + " bpm"], ["SpO₂", v.spo2 && v.spo2 + "%"],
                  ["Temperature", v.temperature && v.temperature + " °F"], ["Weight", v.weight_kg && v.weight_kg + " kg"],
                  ["Height", heightCm && heightCm + " cm"],
                ].filter(([, val]) => val);
                const dx = r.diagnoses || [];
                const hasDetails = !!(r.chief_complaint || vitalTiles.length || dx.length || item.rx.length || item.docs.length);
                const open = hasDetails && openVisits.has(item.key);
                const toggle = () => setOpenVisits(prev => { const n = new Set(prev); n.has(item.key) ? n.delete(item.key) : n.add(item.key); return n; });
                const [yy, mm, dd] = item.date.split("-");
                const mon = new Date(Number(yy), Number(mm) - 1, 1).toLocaleDateString("en-IN", { month: "short" });
                const section = { display: "grid", gap: 6 };
                const sectionTitle = { fontSize: "var(--font-size-sm)", fontWeight: 700, color: "var(--color-text-secondary)" };
                return (
                <div key={item.key} style={{ background: "var(--color-surface)", border: "1px solid " + (open ? "var(--color-primary)" : "var(--color-border)"), borderRadius: 16, overflow: "hidden" }}>
                  <div
                    role={hasDetails ? "button" : undefined} tabIndex={hasDetails ? 0 : undefined}
                    aria-expanded={hasDetails ? open : undefined}
                    onClick={hasDetails ? toggle : undefined}
                    onKeyDown={hasDetails ? (e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } }) : undefined}
                    style={{ padding: "14px 18px", display: "flex", alignItems: "center", gap: 16, cursor: hasDetails ? "pointer" : "default", flexWrap: "wrap" }}>
                    <div aria-hidden="true" style={{ width: 56, flexShrink: 0, textAlign: "center", borderRadius: 12, padding: "6px 0", background: "var(--color-primary-light)", color: "var(--color-primary-text, var(--color-primary))" }}>
                      <div style={{ fontSize: "var(--font-size-xl)", fontWeight: 700, lineHeight: 1.1 }}>{dd}</div>
                      <div style={{ fontSize: "var(--font-size-xs)", fontWeight: 700, textTransform: "uppercase" }}>{mon} {yy}</div>
                    </div>
                    <div style={{ flex: 1, minWidth: 200 }}>
                      <div style={{ fontWeight: 700, fontSize: "var(--font-size-lg)" }}>{r.hospital}</div>
                      <div style={{ fontSize: "var(--font-size-base)", color: "var(--color-text-secondary)", marginTop: 2 }}>
                        Dr. {r.doctor}{r.time ? " · " + r.time : ""}
                      </div>
                      {!open && dx.length > 0 && (
                        <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)", marginTop: 4 }}>
                          Diagnosis: {dx.map(d => d.description).filter(Boolean).join(", ")}
                        </div>
                      )}
                    </div>
                    <span className={"badge " + (BADGE[r.status] || "badge--neutral")}>{r.status === "done" ? "Completed" : r.status?.replace("_", " ")}</span>
                    {hasDetails && (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "6px 12px", borderRadius: 999, border: "1px solid var(--color-border)", fontSize: "var(--font-size-sm)", fontWeight: 600, color: "var(--color-primary-text, var(--color-primary))" }}>
                        {open ? "Hide details" : "Show details"}
                        <ChevronDown size={16} style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 0.15s ease" }} />
                      </span>
                    )}
                  </div>

                  {open && (
                    <div style={{ padding: "16px 18px 18px", display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start", borderTop: "1px solid var(--color-border)" }}>
                      <div style={{ flex: "1 1 420px", minWidth: 0, display: "grid", gap: 16 }}>
                      {r.chief_complaint && (
                        <div style={section}>
                          <div style={sectionTitle}>Reason for visit</div>
                          <div style={{ fontSize: "var(--font-size-base)" }}>{r.chief_complaint}</div>
                        </div>
                      )}
                      {vitalTiles.length > 0 && (
                        <div style={section}>
                          <div style={sectionTitle}>Vitals</div>
                          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))", gap: 8 }}>
                            {vitalTiles.map(([name, val]) => (
                              <div key={name} style={{ padding: "8px 12px", borderRadius: 10, background: "var(--color-bg)", border: "1px solid var(--color-border)" }}>
                                <div style={{ fontSize: "var(--font-size-xs)", color: "var(--color-text-muted)" }}>{name}</div>
                                <div style={{ fontSize: "var(--font-size-md)", fontWeight: 700 }}>{val}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {dx.length > 0 && (
                        <div style={section}>
                          <div style={sectionTitle}>Diagnosis</div>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                            {dx.map((d, di) => <span key={di} className="badge badge--primary">{d.code} — {d.description}</span>)}
                          </div>
                        </div>
                      )}
                      {item.rx.length > 0 && (
                        <div style={section}>
                          <div style={sectionTitle}>Medicines prescribed</div>
                          <div style={{ border: "1px solid var(--color-border)", borderRadius: 10, overflow: "hidden" }}>
                            {item.rx.flatMap(rx => (rx.items || []).map((it, ii) => (
                              <div key={rx.opd_prescription_id + "-" + ii} style={{ display: "flex", gap: 12, flexWrap: "wrap", padding: "8px 12px", borderTop: ii || rx !== item.rx[0] ? "1px solid var(--color-border)" : "none", fontSize: "var(--font-size-base)" }}>
                                <span style={{ fontWeight: 600, flex: "1 1 140px" }}>{it.drug_name}</span>
                                <span style={{ color: "var(--color-text-secondary)", flex: "2 1 160px" }}>{[it.dosage, it.frequency, it.quantity ? "Qty " + it.quantity : ""].filter(Boolean).join(" · ") || "–"}</span>
                              </div>
                            )))}
                          </div>
                        </div>
                      )}
                      </div>
                      {item.docs.length > 0 && (
                        <aside aria-label="Attachments" style={{ flex: "0 1 300px", minWidth: 240, display: "grid", gap: 8, padding: 14, borderRadius: 12, background: "var(--color-bg)", border: "1px solid var(--color-border)" }}>
                          <div style={sectionTitle}>Attachments</div>
                          {item.docs.map(d => (
                            <div key={d.medical_document_id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", borderRadius: 10, background: "var(--color-surface)", border: "1px solid var(--color-border)", fontSize: "var(--font-size-base)" }}>
                              <FileText size={18} style={{ flexShrink: 0, color: "var(--color-primary-text, var(--color-primary))" }} />
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontWeight: 600 }}>{d.doc_type ? d.doc_type.replace(/_/g, " ").replace(/^./, c => c.toUpperCase()) : d.title}</div>
                                <div style={{ fontSize: "var(--font-size-xs)", color: "var(--color-text-muted)", wordBreak: "break-word" }}>{d.title}</div>
                              </div>
                              <button className="btn-outline" style={{ fontSize: "var(--font-size-sm)", padding: "3px 12px" }} onClick={() => openPatientDocument(d.medical_document_id, { patient: patientAwpid })}>Open</button>
                            </div>
                          ))}
                        </aside>
                      )}
                    </div>
                  )}
                </div>
              ); })())}
              {hasMore && (
                <button
                  onClick={loadMore}
                  disabled={isLoadingMore}
                  className="btn-outline"
                  style={{ justifySelf: "center", padding: "9px 24px", fontSize: "var(--font-size-base)" }}
                >
                  {isLoadingMore ? "Loading…" : "Load more"}
                </button>
              )}
            </div>
          )
        )}

        {/* ── Growth tab ────────────────────────────────────────── */}
        {/* Same upgraded chart as the Vaccinations tab (gridlines, hover */}
        {activeTab === "growth" && !isAdult && <InsightsPanel awpid={patientAwpid || profile?.awpid || ""} name={patientName} section="growth" />}
        {activeTab === "vaccine-record" && !isAdult && <InsightsPanel awpid={patientAwpid || profile?.awpid || ""} name={patientName} section="vaccines" />}
      </PageShell>
    </AppShell>
  );
}
