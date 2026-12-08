/** pages/front-desk/QueuePage.jsx */
import { useState, useCallback, useEffect, useMemo } from "react";
import { askConfirm } from "../../components/common/ConfirmHost";
import { useNavigate } from "react-router-dom";
import FrontDeskHeader from "../../components/front-desk/FrontDeskHeader";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import DependentBadge from "../../components/common/DependentBadge";
import PaginationControls from "../../components/common/PaginationControls";
import { useApi }    from "../../hooks/useApi";
import { useAuth }   from "../../hooks/useAuth";
import { useToast }  from "../../hooks/useToast";
import apiClient     from "../../services/api.client";
import { patientApi } from "../../api/patient";
import API_ENDPOINTS from "../../config/api.config";
import { ROUTES }    from "../../config/routes.config";
import { Search, Filter, X, CalendarDays, Users, Clock, Stethoscope, CheckCircle2 } from "lucide-react";
import { APPOINTMENT_STATUS_BADGE as BADGE } from "../../constants/badges";
import { appointmentStatusLabel, APPOINTMENT_STATUS_OPTIONS } from "../../constants/appointmentStatus";
import AppointmentTimingTag from "../../components/common/AppointmentTimingTag";
import { BroughtDeadDialog, TriageBadge, TriageSelect } from "../../components/front-desk/IntakeControls";
import ConfirmDialog from "../../components/common/ConfirmDialog";
import { appointmentTiming, formatMinutes, NO_SHOW_GRACE_MINUTES } from "../../utils/appointmentTiming";
import { useNow } from "../../hooks/useNow";
import { formatDateLabel, addDays } from "../../utils/dates";
import { todayLocal, toLocalISODate } from "../../utils/dates";

const TODAY = todayLocal();
const MAX_RESCHEDULE_DATE = (() => {
  const d = new Date();
  d.setDate(d.getDate() + 62);
  return toLocalISODate(d);
})();


const TOMORROW = addDays(TODAY, 1);


// Same slot grid as the booking form on AppointmentsPage — reused here so a
function RescheduleModal({ appt, onClose, onDone }) {
  const { toastSuccess, toastApiError } = useToast();
  const { user } = useAuth();
  const [date, setDate] = useState(appt.scheduled_date >= TODAY ? appt.scheduled_date : TODAY);
  const [slots, setSlots] = useState([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slot, setSlot] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!date || !appt.doctor_id || !user?.hospital_id) return;
    setSlotsLoading(true);
    setSlot("");
    patientApi.listSlots(user.hospital_id, appt.doctor_id, date, { fresh: true })
      .then(rows => setSlots(rows.filter(s => !s.past)))
      .catch(() => setSlots([]))
      .finally(() => setSlotsLoading(false));
  }, [date, appt.doctor_id, user]);

  async function confirm() {
    setSaving(true);
    try {
      await apiClient.post(API_ENDPOINTS.OPD.APPT_RESCHEDULE(appt.appointment_id), {
        scheduled_date: date, ...(slot ? { scheduled_time: slot } : {}),
      });
      toastSuccess("Appointment rescheduled.");
      onDone();
      onClose();
    } catch (err) {
      toastApiError(err, "Could not reschedule this appointment.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <div style={{ background: "var(--color-surface)", borderRadius: 16, width: "100%", maxWidth: 440, padding: 26, boxShadow: "0 20px 60px rgba(0,0,0,0.3)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
          <h2 style={{ margin: 0, fontSize: 16 }}>Reschedule appointment</h2>
          <button type="button" onClick={onClose} style={{ background: "none", border: "none", fontSize: 20, cursor: "pointer" }}>✕</button>
        </div>
        <div style={{ fontSize: 12, color: "var(--color-text-muted)", marginBottom: 18 }}>
          {appt.patient_name || "Patient"} · {appt.doctor_name || "Doctor"} · Token {appt.token_number}
        </div>

        <label className="stat-label" style={{ display: "block", marginBottom: 6 }}>New date</label>
        <input aria-label="New date"
          type="date" className="form-input" value={date} min={TODAY} max={MAX_RESCHEDULE_DATE}
          onChange={e => setDate(e.target.value)}
          style={{ width: "100%", boxSizing: "border-box", marginBottom: 16 }}
        />

        <label className="stat-label" style={{ display: "block", marginBottom: 8 }}>
          Slot {slot && <span style={{ color: "var(--color-primary)" }}>— {slot}</span>}
          <span style={{ fontWeight: 400, textTransform: "none", letterSpacing: 0 }}> (optional for walk-ins)</span>
        </label>
        {slotsLoading ? (
          <div style={{ fontSize: 13, color: "var(--color-text-muted)", marginBottom: 16 }}>Checking availability…</div>
        ) : slots.length === 0 ? (
          <div style={{ fontSize: 13, color: "var(--color-text-muted)", marginBottom: 16 }}>No slots configured for this date.</div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(72px, 1fr))", gap: 8, marginBottom: 16 }}>
            {slots.map(s => (
              <button key={s.time} type="button" disabled={!s.available}
                onClick={() => setSlot(slot === s.time ? "" : s.time)}
                style={{
                  padding: "6px 0", borderRadius: 8, fontSize: 12, fontWeight: 700,
                  border: slot === s.time ? "2px solid var(--color-primary)" : "1px solid var(--color-border)",
                  background: !s.available ? "var(--color-border)"
                    : slot === s.time ? "var(--color-primary)" : "var(--color-surface)",
                  color: !s.available ? "var(--color-text-disabled)"
                    : slot === s.time ? "#fff" : "var(--color-text-secondary)",
                  cursor: s.available ? "pointer" : "not-allowed",
                  textDecoration: !s.available ? "line-through" : "none",
                }}>
                {s.time}
              </button>
            ))}
          </div>
        )}

        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button type="button" className="btn-outline" disabled={saving} onClick={onClose} style={{ padding: "9px 16px" }}>Back</button>
          <button type="button" className="btn-primary" disabled={saving} onClick={confirm} style={{ padding: "9px 16px" }}>
            {saving ? "Saving…" : "Confirm new date/time"}
          </button>
        </div>
      </div>
    </div>
  );
}

// What the desk is told after changing a visit's status.
const STATUS_DONE = { waiting: "Marked as arrived. The patient is now waiting.", cancelled: "Appointment cancelled.", no_show: "Marked as did not come.", left: "Visit closed: left without being seen." };

export function QueuePageContent({ embedded = false }) {
  const { toastSuccess, toastInfo, toastApiError } = useToast();
  const navigate = useNavigate();
  const now = useNow();
  const [busy, setBusy] = useState(null);
  const [noShowTarget, setNoShowTarget] = useState(null);   // the visit the desk is about to mark No Show
  const [paidNotice, setPaidNotice] = useState(null);       // money that was paid on a visit just marked No Show: it stays on the visit
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [rescheduleTarget, setRescheduleTarget] = useState(null);
  const [broughtDead, setBroughtDead] = useState(false);

  // ── Search + filters — shared across both Today and Upcoming, matching
  const [showFilters,  setShowFilters]  = useState(false);
  const [search,       setSearch]       = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [doctorFilter, setDoctorFilter] = useState("");
  const [roomFilter,   setRoomFilter]   = useState("");
  const hasActiveFilters = !!(search || statusFilter || doctorFilter || roomFilter);

  const { data: doctorsData } = useApi(API_ENDPOINTS.ORG.DOCTORS);
  const doctorOptions = doctorsData?.data || doctorsData || [];
  const { data: roomsData } = useApi(API_ENDPOINTS.ORG.ROOMS);
  const roomOptions = roomsData?.data || roomsData || [];

  const sharedFilterParams = {
    ...(search ? { patient: search } : {}),
    ...(statusFilter ? { status: statusFilter } : {}),
    ...(doctorFilter ? { doctor_id: doctorFilter } : {}),
    ...(roomFilter ? { room_id: roomFilter } : {}),
  };

  const { data: apptData, isLoading, refetch } = useApi(API_ENDPOINTS.OPD.APPOINTMENTS, {
    params: { date: TODAY, page, page_size: pageSize, ...sharedFilterParams },
    pollMs: 15000,
  });
  const appointments = apptData?.results || [];
  const pagination   = apptData?.pagination || null;

  // ── Upcoming bookings — everything after today, grouped by date/day ──
  const { data: upcomingData, isLoading: upcomingLoading, refetch: refetchUpcoming } = useApi(
    API_ENDPOINTS.OPD.APPOINTMENTS_UPCOMING,
    { params: { date_from: TOMORROW, page_size: 200, ...sharedFilterParams }, pollMs: 30000 }
  );
  const upcomingList = useMemo(() => upcomingData?.results || [], [upcomingData]);
  const upcomingByDate = useMemo(() => {
    const map = new Map();
    for (const a of upcomingList) {
      if (!map.has(a.scheduled_date)) map.set(a.scheduled_date, []);
      map.get(a.scheduled_date).push(a);
    }
    return [...map.entries()].sort(([d1], [d2]) => d1.localeCompare(d2));
  }, [upcomingList]);

  const moveStatus = useCallback(async (id, status) => {
    setBusy(id);
    try {
      await apiClient.post(API_ENDPOINTS.OPD.APPT_STATUS(id), { status });
      toastSuccess(STATUS_DONE[status] || "Status updated.");
      refetch();
      refetchUpcoming();
    } catch (err) {
      toastApiError(err, "Could not update status.");
    } finally {
      setBusy(null);
    }
  }, [refetch, refetchUpcoming, toastSuccess, toastApiError]);

  async function cancelAppointment(a) {
    const who = a.patient_name || "this patient";
    if (!(await askConfirm({ title: `Cancel ${who}'s appointment?`, message: `Token ${a.token_number} with ${a.doctor_name ? `Dr. ${a.doctor_name.replace(/^Dr\.?\s*/i, "")}` : "the doctor"} will be cancelled. This cannot be undone.`,
      confirmLabel: "Cancel appointment", cancelLabel: "Keep appointment", danger: true }))) return;
    moveStatus(a.appointment_id, "cancelled");
  }

  // A visit the patient never came to, closed by the desk. Only offered once the grace period is over (the button is not shown before), and checked again here.
  async function confirmNoShow() {
    const a = noShowTarget;
    if (!a) return;
    if (!appointmentTiming(a, new Date())?.canMarkNoShow) {
      toastInfo("This visit is still within its grace period.");
      setNoShowTarget(null);
      return;
    }
    setBusy(a.appointment_id);
    try {
      const { data } = await apiClient.post(API_ENDPOINTS.OPD.APPT_STATUS(a.appointment_id), { status: "no_show" });
      const kept = data?.bills_kept ?? data?.data?.bills_kept ?? [];
      toastSuccess(`${a.patient_name || "The patient"} marked No Show by the front desk.`);
      setPaidNotice(kept.length ? { appt: a, paid: kept.reduce((t, b) => t + Number(b.paid || 0), 0) } : null);
      setNoShowTarget(null);
      refetch();
      refetchUpcoming();
    } catch (err) {
      toastApiError(err, "Could not mark this visit as No Show.");
    } finally {
      setBusy(null);
    }
  }

  // Filters changing invalidates the current page — jump back to page 1
  useEffect(() => { setPage(1); }, [search, statusFilter, doctorFilter, roomFilter]);

  // Server-computed totals for the whole day (not just the current page),
  const serverCounts = apptData?.status_counts || {};
  const counts = {
    total: serverCounts.total ?? appointments.length,
    waiting: serverCounts.waiting ?? 0,
    inProgress: serverCounts.in_progress ?? 0,
    done: serverCounts.done ?? 0,
  };

  const frame = (content) => (embedded ? content : <AppShell><PageShell title="">{content}</PageShell></AppShell>);

  return frame(
    <>
        {!embedded && (
          <FrontDeskHeader
            title="OPD Queue"
            subtitle="Live queue showing patients for today's OPD consultations."
            actions={<button className="btn-primary" style={{ fontSize: 12 }} onClick={() => navigate(ROUTES.FRONT_DESK.ARRIVAL)}>+ Patient arrival</button>} />
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 10 }}>
          <button type="button" className="btn-outline btn-sm" onClick={() => setBroughtDead(true)}>Record brought in dead</button>
        </div>
        {broughtDead && <BroughtDeadDialog onClose={() => setBroughtDead(false)} onDone={() => { setBroughtDead(false); refetch(); }} />}

        {paidNotice && (
          <div className="callout" style={{ marginBottom: 14 }}>
            <div style={{ flex: 1 }}>
              <div className="callout-title">₹{paidNotice.paid.toLocaleString("en-IN", { maximumFractionDigits: 2 })} was already paid on this visit</div>
              <div className="callout-body">
                {paidNotice.appt.patient_name || "The patient"}'s payment stays on the visit. If they come, reschedule the same visit and the same payment counts for it.
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <button type="button" className="btn-primary btn-sm" onClick={() => { setRescheduleTarget(paidNotice.appt); setPaidNotice(null); }}>Reschedule</button>
              <button type="button" className="btn-outline btn-sm" onClick={() => setPaidNotice(null)}>Dismiss</button>
            </div>
          </div>
        )}

        {/* Stat strip */}
        <div className="fdc-stat-grid">
          {[
            { label: "Total Today", value: counts.total,      icon: <Users size={18} />,       tint: "green" },
            { label: "Waiting",     value: counts.waiting,    icon: <Clock size={18} />,        tint: "amber" },
            { label: "In Progress", value: counts.inProgress, icon: <Stethoscope size={18} />,  tint: "violet" },
            { label: "Completed",   value: counts.done,       icon: <CheckCircle2 size={18} />, tint: "green" },
          ].map(({ label, value, icon, tint }) => (
            <div key={label} className="fdc-stat-card">
              <div className={`fdc-stat-icon fdc-tint-${tint}`}>{icon}</div>
              <div className="fdc-stat-label">{label}</div>
              <div className="fdc-stat-value">{isLoading ? "—" : value}</div>
            </div>
          ))}
        </div>

        {/* Search + filter bar — shared by Today and Upcoming below */}
        <div className="fdc-panel" style={{ marginBottom: 18, padding: 16 }}>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            <div style={{ position: "relative", flex: "2 1 260px" }}>
              <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-muted)" }} />
              <input aria-label="Search patient, UHID, mobile, doctor, complaint, room, token" className="form-input" style={{ paddingLeft: 30 }}
                placeholder="Search patient, UHID, mobile, doctor, complaint, room, token…"
                value={search} onChange={e => setSearch(e.target.value)} />
            </div>
            <button
              className={hasActiveFilters ? "btn-primary" : "btn-outline"}
              style={{ fontSize: 12, padding: "9px 14px", display: "flex", alignItems: "center", gap: 6 }}
              onClick={() => setShowFilters(v => !v)}>
              <Filter size={13} /> Filters{hasActiveFilters ? " •" : ""}
            </button>
          </div>
          {showFilters && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10, marginTop: 12 }}>
              <div>
                <label className="stat-label" style={{ display: "block", marginBottom: 5 }}>Status</label>
                <select aria-label="Status" className="form-input" style={{ appearance: "auto" }} value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
                  <option value="">Any status</option>
                  {APPOINTMENT_STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
              <div>
                <label className="stat-label" style={{ display: "block", marginBottom: 5 }}>Doctor</label>
                <select aria-label="Doctor" className="form-input" style={{ appearance: "auto" }} value={doctorFilter} onChange={e => setDoctorFilter(e.target.value)}>
                  <option value="">Any doctor</option>
                  {doctorOptions.map(d => {
                    const name = `${d.first_name || ""} ${d.last_name || ""}`.trim() || d.full_name || d.email;
                    return <option key={d.staff_user_id} value={d.staff_user_id}>{name}</option>;
                  })}
                </select>
              </div>
              <div>
                <label className="stat-label" style={{ display: "block", marginBottom: 5 }}>Room</label>
                <select aria-label="Room" className="form-input" style={{ appearance: "auto" }} value={roomFilter} onChange={e => setRoomFilter(e.target.value)}>
                  <option value="">Any room</option>
                  {roomOptions.map(r => <option key={r.room_id} value={r.room_id}>{r.name}{r.floor ? ` (Fl ${r.floor})` : ""}</option>)}
                </select>
              </div>
              {hasActiveFilters && (
                <div style={{ display: "flex", alignItems: "flex-end" }}>
                  <button type="button" className="btn-outline" style={{ fontSize: 12, padding: "8px 12px", display: "flex", alignItems: "center", gap: 4 }}
                    onClick={() => { setSearch(""); setStatusFilter(""); setDoctorFilter(""); setRoomFilter(""); }}>
                    <X size={12} /> Clear
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="fdc-panel" style={{ padding: 0, overflow: "hidden" }}>
          <div style={{
            display: "flex", alignItems: "center", justifyContent: "space-between",
            padding: "14px 20px", borderBottom: "1px solid var(--color-border)",
          }}>
            <span className="dot-label dot-label--green">Today — {TODAY}</span>
            <button className="btn-outline btn-sm" onClick={refetch}>
              Refresh
            </button>
          </div>

          {isLoading ? (
            <div style={{ padding: 40, textAlign: "center", color: "var(--color-text-muted)" }}>Loading queue…</div>
          ) : appointments.length === 0 ? (
            <div style={{ padding: 48, textAlign: "center" }}>
              <div style={{ fontFamily: "var(--font-display)", fontSize: 18, fontWeight: 600, marginBottom: 6 }}>
                {hasActiveFilters ? "Nothing matches these filters" : "No patients in queue"}
              </div>
              <div style={{ fontSize: 13, color: "var(--color-text-muted)" }}>
                {hasActiveFilters ? "Try clearing search or filters." : "Booked appointments will appear here."}
              </div>
            </div>
          ) : (
            <table className="fdc-table">
              <thead>
                <tr>
                  <th style={{ width: 70 }}>Token</th>
                  <th>Patient</th>
                  <th>UHID</th>
                  <th>Doctor</th>
                  <th>Room</th>
                  <th>Time</th>
                  <th>Complaint</th>
                  <th>Status</th>
                  <th style={{ width: 170 }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {appointments.map(a => (
                  <tr key={a.appointment_id}>
                    <td>
                      <span style={{
                        display: "inline-flex", alignItems: "center", justifyContent: "center",
                        width: 32, height: 32, borderRadius: 8,
                        background: "var(--color-primary-light)", color: "var(--color-primary)",
                        fontWeight: 800, fontSize: 14,
                      }}>{a.token_number}</span>
                    </td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{a.patient_name || "—"}</div>
                        <DependentBadge patient={a} />
                      </div>
                      <div style={{ fontSize: 11, color: "var(--color-text-muted)" }}>{a.patient_awpid || ""}</div>
                    </td>
                    <td style={{ fontSize: 12, color: "var(--color-text-muted)" }}>{a.patient_uhid || "—"}</td>
                    <td style={{ fontSize: 12 }}>{a.doctor_name || "—"}</td>
                    <td style={{ fontSize: 12 }}>
                      {a.room_name
                        ? <>{a.room_name}{a.floor && <div style={{ fontSize: 10, color: "var(--color-text-muted)" }}>Floor {a.floor}</div>}</>
                        : <span style={{ color: "var(--color-text-muted)" }}>—</span>}
                    </td>
                    <td style={{ fontSize: 12, fontWeight: 700 }}>{a.scheduled_time ? a.scheduled_time.slice(0, 5) : "—"}</td>
                    <td style={{ fontSize: 12, maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {a.chief_complaint || "—"}
                    </td>
                    <td>
                      <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start" }}>
                        <span className={`badge ${BADGE[a.status] || "badge--neutral"}`}>
                          {appointmentStatusLabel(a.status)}
                        </span>
                        <AppointmentTimingTag appt={a} />
                        <TriageBadge level={a.intake?.triage} />
                        {a.intake?.mlc?.number && <span className="badge badge--error" style={{ fontSize: 10 }}>{a.intake.mlc.number}</span>}
                        {["scheduled", "waiting", "vitals_done"].includes(a.status) && <TriageSelect appt={a} onSaved={refetch} />}
                        {a.payment_preference === "pay_at_desk" && (
                          <span className="badge badge--warning" style={{ fontSize: 10 }}>Pay at desk</span>
                        )}
                      </div>
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {a.status === "scheduled" && (
                          <button className="btn-primary btn-sm"
                            disabled={busy === a.appointment_id}
                            onClick={() => moveStatus(a.appointment_id, "waiting")}
                            title="The patient has arrived and is waiting">
                            Mark arrived
                          </button>
                        )}
                        {["scheduled", "waiting"].includes(a.status) && (
                          <button className="btn-outline btn-sm"
                            disabled={busy === a.appointment_id}
                            onClick={() => setRescheduleTarget(a)}>
                            Reschedule
                          </button>
                        )}
                        {["scheduled", "waiting"].includes(a.status) && (
                          <button className="btn-danger-outline btn-sm"
                            disabled={busy === a.appointment_id}
                            onClick={() => cancelAppointment(a)}>
                            Cancel appointment
                          </button>
                        )}
                        {["scheduled", "waiting"].includes(a.status) && appointmentTiming(a, now)?.canMarkNoShow && (
                          <button className="btn-outline" style={{ fontSize: 11, padding: "5px 12px", color: "var(--color-warning)", borderColor: "var(--color-warning)", fontWeight: 700 }}
                            title="The grace period is over and the patient has not been seen"
                            disabled={busy === a.appointment_id}
                            onClick={() => setNoShowTarget(a)}>
                            Mark No Show
                          </button>
                        )}
                        {["waiting", "vitals_done"].includes(a.status) && (
                          <button className="btn-outline btn-sm" disabled={busy === a.appointment_id}
                            title="Patient left before consultation"
                            onClick={async () => { if (await askConfirm({ title: "Mark as left without being seen (LWBS)?", message: `${a.patient_name || "The patient"}'s visit will be closed with the status Left without being seen.`, confirmLabel: "Confirm", cancelLabel: "Cancel" })) moveStatus(a.appointment_id, "left"); }}>
                            Mark LWBS
                          </button>
                        )}
                        {a.status === "no_show" && (
                          <button className="btn-primary btn-sm"
                            title="Moves this visit to a new date. A payment already made on it counts for the new date."
                            onClick={() => setRescheduleTarget(a)}>
                            Reschedule appointment
                          </button>
                        )}
                        {a.payment_preference === "pay_at_desk" && a.status !== "cancelled" && (
                          <button className="btn-outline btn-sm"
                            onClick={() => navigate(ROUTES.FRONT_DESK.BILLING, { state: { appointment: a } })}>
                            Bill
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <PaginationControls
            pagination={pagination}
            page={page} pageSize={pageSize}
            onPageChange={setPage} onPageSizeChange={setPageSize}
          />
        </div>

        {/* ── Upcoming bookings — everything after today, by date/day/slot ── */}
        <div className="fdc-panel" style={{ padding: 0, overflow: "hidden", marginTop: 22 }}>
          <div style={{
            display: "flex", alignItems: "center", justifyContent: "space-between",
            padding: "14px 20px", borderBottom: "1px solid var(--color-border)",
          }}>
            <span style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, fontSize: 14 }}>
              <CalendarDays size={16} style={{ color: "var(--color-primary)" }} />
              Upcoming bookings
            </span>
            <button className="btn-outline btn-sm" onClick={refetchUpcoming}>Refresh</button>
          </div>

          {upcomingLoading ? (
            <div style={{ padding: 32, textAlign: "center", color: "var(--color-text-muted)" }}>Loading…</div>
          ) : upcomingByDate.length === 0 ? (
            <div style={{ padding: 40, textAlign: "center", color: "var(--color-text-muted)", fontSize: 13 }}>
              {hasActiveFilters ? "Nothing upcoming matches these filters." : "Nothing booked beyond today yet."}
            </div>
          ) : (
            upcomingByDate.map(([dateStr, items]) => (
              <div key={dateStr}>
                <div style={{
                  padding: "9px 20px", fontSize: 11, fontWeight: 700, letterSpacing: "0.05em",
                  textTransform: "uppercase", color: "var(--color-text-muted)", background: "var(--color-bg)",
                  borderBottom: "1px solid var(--color-border)",
                }}>
                  {formatDateLabel(dateStr)} · {dateStr === TOMORROW ? "Tomorrow" : ""} {items.length} booking{items.length !== 1 ? "s" : ""}
                </div>
                <table className="fdc-table">
                  <thead>
                    <tr>
                      <th style={{ width: 70 }}>Slot</th>
                      <th style={{ width: 60 }}>Token</th>
                      <th>Patient</th>
                      <th>Doctor</th>
                      <th>Room</th>
                      <th>Status</th>
                      <th style={{ width: 150 }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map(a => (
                      <tr key={a.appointment_id}>
                        <td style={{ fontSize: 12, fontWeight: 700 }}>{a.scheduled_time ? a.scheduled_time.slice(0, 5) : "—"}</td>
                        <td style={{ fontSize: 12, fontWeight: 700, color: "var(--color-primary)" }}>{a.token_number}</td>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            <span style={{ fontWeight: 600, fontSize: 13 }}>{a.patient_name || "—"}</span>
                            <DependentBadge patient={a} />
                          </div>
                          <div style={{ fontSize: 11, color: "var(--color-text-muted)" }}>{a.patient_uhid || a.patient_awpid || ""}</div>
                        </td>
                        <td style={{ fontSize: 12 }}>{a.doctor_name || "—"}</td>
                        <td style={{ fontSize: 12 }}>
                          {a.room_name ? `${a.room_name}${a.floor ? ` · Fl ${a.floor}` : ""}` : <span style={{ color: "var(--color-text-muted)" }}>—</span>}
                        </td>
                        <td><span className={`badge ${BADGE[a.status] || "badge--neutral"}`}>{appointmentStatusLabel(a.status)}</span></td>
                        <td>
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            {["scheduled", "waiting"].includes(a.status) && (
                              <button className="btn-outline btn-sm"
                                onClick={() => setRescheduleTarget(a)}>
                                Reschedule
                              </button>
                            )}
                            {["scheduled", "waiting"].includes(a.status) && (
                              <button className="btn-danger-outline btn-sm"
                                onClick={() => cancelAppointment(a)}>
                                Cancel appointment
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))
          )}
        </div>

        {noShowTarget && (
          <ConfirmDialog
            title="Mark this visit as No Show?"
            confirmLabel="Mark No Show" tone="danger"
            busy={busy === noShowTarget.appointment_id}
            onCancel={() => setNoShowTarget(null)} onConfirm={confirmNoShow}>
            <p style={{ margin: "0 0 10px" }}>
              <strong>{noShowTarget.patient_name || "This patient"}</strong> · {noShowTarget.doctor_name || "Doctor"} · booked for {formatDateLabel(noShowTarget.scheduled_date)}
              {noShowTarget.scheduled_time ? ` at ${noShowTarget.scheduled_time.slice(0, 5)}` : ""}.
              {" "}The {formatMinutes(NO_SHOW_GRACE_MINUTES)} grace period is over and the patient has not been seen.
            </p>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              <li>The visit is closed as No Show and leaves the active queue. This is recorded as a manual change by the front desk.</li>
              <li>Bills with no payment on them are cancelled. A bill that is already paid stays as it is, with its payment.</li>
              <li>To see the patient again, use <em>Reschedule appointment</em>. It moves this same visit to a new date, and any payment already made counts for it.</li>
            </ul>
          </ConfirmDialog>
        )}

        {rescheduleTarget && (
          <RescheduleModal
            appt={rescheduleTarget}
            onClose={() => setRescheduleTarget(null)}
            onDone={() => { refetch(); refetchUpcoming(); }}
          />
        )}
    </>
  );
}

export default function FrontDeskQueuePage() {
  return <QueuePageContent />;
}
