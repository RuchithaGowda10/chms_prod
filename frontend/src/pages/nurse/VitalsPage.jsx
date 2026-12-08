/** pages/nurse/VitalsPage.jsx */

import { useState, useEffect } from "react";
import { useListPager } from "../../components/common/PaginationControls";
import { AppShell }   from "../../components/layout/AppShell";
import { PageShell }  from "../../components/common/PageShell";
import DependentBadge from "../../components/common/DependentBadge";
import VitalsEntryForm from "../../components/vitals/VitalsEntryForm";
import { useToast }   from "../../hooks/useToast";
import { useApi }     from "../../hooks/useApi";
import apiClient      from "../../services/api.client";
import API_ENDPOINTS  from "../../config/api.config";
import { CheckCircle2, Stethoscope, Baby, ChevronDown, ChevronRight } from "lucide-react";
import { todayLocal } from "../../utils/dates";

// Read-only Birth History (nurses can view, per IsHospitalStaff on
function PediatricPanel({ patientPk }) {
  const [open, setOpen] = useState(false);
  const { toastSuccess, toastApiError } = useToast();
  const { data: bh, isLoading: bhLoading } = useApi(
    patientPk ? API_ENDPOINTS.PATIENTS.BIRTH_HISTORY(patientPk) : null, { skip: !patientPk }
  );
  return (
    <div className="card" style={{ padding: 20, marginBottom: 16 }}>
      <button
        type="button" onClick={() => setOpen(o => !o)}
        style={{
          width: "100%", display: "flex", alignItems: "center", gap: 6, background: "none", border: "none",
          padding: 0, cursor: "pointer", fontWeight: 700, fontSize: 14, color: "var(--color-text)",
          marginBottom: open ? 12 : 0,
        }}
      >
        {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
        <Baby size={15} /> Pediatric
      </button>

      {open && (<>
      <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4, color: "var(--color-text-muted)", marginBottom: 6 }}>
        Birth History
      </div>
      {bhLoading ? (
        <div style={{ fontSize: 11, color: "var(--color-text-muted)", marginBottom: 16 }}>Loading…</div>
      ) : !bh ? (
        <div style={{ fontSize: 11, color: "var(--color-text-muted)", marginBottom: 16 }}>No birth history recorded yet — the doctor or front desk can add it.</div>
      ) : (
        <div style={{ display: "grid", gap: 4, fontSize: 11, marginBottom: 16 }}>
          {bh.gestational_age_weeks != null && <div>Gestational age: <strong>{bh.gestational_age_weeks} weeks</strong></div>}
          {bh.birth_weight_kg != null && <div>Birth weight: <strong>{bh.birth_weight_kg} kg</strong></div>}
          {bh.delivery_mode_display && <div>Delivery: <strong>{bh.delivery_mode_display}</strong></div>}
          {bh.multiple_birth && <div>Multiple birth: <strong>{bh.multiple_birth}</strong></div>}
          {bh.nicu_admission && <div>NICU: <strong>Yes{bh.nicu_days ? ` — ${bh.nicu_days} days` : ""}</strong></div>}
          {(bh.apgar_score_1min != null || bh.apgar_score_5min != null) && (
            <div>APGAR: <strong>{bh.apgar_score_1min ?? "—"} / {bh.apgar_score_5min ?? "—"}</strong></div>
          )}
          {bh.birth_complications && <div>Complications: {bh.birth_complications}</div>}
          {bh.congenital_conditions && <div>Congenital conditions: {bh.congenital_conditions}</div>}
        </div>
      )}

      </>)}
    </div>
  );
}


const TODAY = todayLocal();

export default function VitalsPage() {
  const [appointments, setAppointments] = useState([]);
  const [loading,      setLoading]      = useState(true);
  const [selected,     setSelected]     = useState(null);

  // Pediatric-only field — shown only for a minor patient (age < 18)
  const isMinorPatient = selected?.patient_age != null && selected.patient_age < 18;

  useEffect(() => {
    setLoading(true);
    // page_size=100 — this list must show every waiting patient today
    apiClient.get(`${API_ENDPOINTS.OPD.APPOINTMENTS}?date=${TODAY}&page_size=100`)
      .then(r => {
        const appts = r.data?.results || [];
        // Show only waiting appointments (haven't had vitals done yet)
        setAppointments(appts.filter(a => a.status === "waiting" || a.status === "scheduled"));
      })
      .catch(() => setAppointments([]))
      .finally(() => setLoading(false));
  }, []);

  const selectAppointment = (appt) => setSelected(appt);

  function onSaved() {
    // Remove from waiting list
    setAppointments(prev => prev.filter(a => a.appointment_id !== selected.appointment_id));
    setSelected(null);
  }
  const [pageAppts, apptsPager] = useListPager(appointments, 8, "patients waiting");

  return (
    <AppShell>
      <PageShell title="Record vitals" description="Choose a waiting patient on the left, then enter their readings before they see the doctor.">
        <div style={{ display: "grid", gridTemplateColumns: "320px 1fr", gap: 20, alignItems: "start" }}>

          {/* Left — Patient queue */}
          <div>
            <div style={{ fontWeight: 700, fontSize: 13, color: "var(--color-text-muted)", marginBottom: 10, textTransform: "uppercase", letterSpacing: 0.5 }}>
              Waiting for Vitals ({appointments.length})
            </div>
            {loading ? (
              <div className="card" style={{ padding: 30, textAlign: "center", color: "var(--color-text-muted)" }}>
                Loading…
              </div>
            ) : appointments.length === 0 ? (
              <div className="card" style={{ padding: 30, textAlign: "center", color: "var(--color-text-muted)" }}>
                <CheckCircle2 size={32} style={{ color: "var(--color-success)", marginBottom: 8 }} />
                No patients waiting for vitals.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {pageAppts.map(appt => (
                  <div key={appt.appointment_id}
                    onClick={() => selectAppointment(appt)}
                    className="card"
                    style={{
                      padding: "12px 16px", cursor: "pointer",
                      border: selected?.appointment_id === appt.appointment_id
                        ? "2px solid var(--color-primary)"
                        : "2px solid transparent",
                      background: selected?.appointment_id === appt.appointment_id
                        ? "var(--color-primary-light)"
                        : "var(--color-surface)",
                    }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <div style={{
                        width: 32, height: 32, borderRadius: "50%",
                        background: "var(--color-primary)", color: "#fff",
                        display: "flex", alignItems: "center", justifyContent: "center",
                        fontWeight: 700, fontSize: 13, flexShrink: 0,
                      }}>
                        {appt.token_number || "?"}
                      </div>
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <div style={{ fontWeight: 600, fontSize: 14 }}>{appt.patient_name}</div>
                          <DependentBadge patient={appt} />
                        </div>
                        <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
                          {appt.patient_uhid}
                          {appt.chief_complaint && ` · ${appt.chief_complaint}`}
                        </div>
                        <div style={{ fontSize: 11, color: "var(--color-text-muted)" }}>
                          Dr. {appt.doctor_name || "—"}
                          {appt.room_name && ` · ${appt.room_name}${appt.floor ? ` (Fl ${appt.floor})` : ""}`}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
                {apptsPager}
              </div>
            )}
          </div>

          {/* Right — Vitals form */}
          <div>
            {!selected ? (
              <div className="card" style={{ padding: 60, textAlign: "center", color: "var(--color-text-muted)" }}>
                <Stethoscope size={40} style={{ color: "var(--color-text-muted)", marginBottom: 12 }} />
                Select a patient from the queue to enter vitals.
              </div>
            ) : (
              <div>
                {/* Patient banner */}
                <div className="card" style={{ padding: "14px 20px", marginBottom: 16, background: "var(--color-primary-light)", border: "1.5px solid var(--color-primary)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <div style={{ fontWeight: 700, fontSize: 16 }}>{selected.patient_name}</div>
                        <DependentBadge patient={selected} />
                      </div>
                      <div style={{ fontSize: 13, color: "var(--color-text-muted)", marginTop: 2 }}>
                        {selected.patient_uhid} · Token #{selected.token_number} · Dr. {selected.doctor_name || "—"}
                        {selected.room_name && ` · Send to ${selected.room_name}${selected.floor ? ` (Floor ${selected.floor})` : ""}`}
                      </div>
                    </div>
                    <button type="button" onClick={() => setSelected(null)}
                      style={{ background: "none", border: "none", fontSize: 18, cursor: "pointer", color: "var(--color-text-muted)" }}>
                      ✕
                    </button>
                  </div>
                </div>

                <VitalsEntryForm
                  key={selected.appointment_id}
                  appointmentId={selected.appointment_id}
                  initial={{ chief_complaint: selected.chief_complaint || "" }}
                  isMinor={isMinorPatient}
                  extra={isMinorPatient ? <PediatricPanel patientPk={selected.patient_id} /> : null}
                  notesLabel="Nurse Notes"
                  notesPlaceholder="Any observations for the doctor (optional)…"
                  submitLabel="Save Vitals & Move to Doctor"
                  onSaved={onSaved}
                  onCancel={() => setSelected(null)}
                />
              </div>
            )}
          </div>
        </div>
      </PageShell>
    </AppShell>
  );
}
