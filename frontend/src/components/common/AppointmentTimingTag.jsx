/** components/common/AppointmentTimingTag.jsx — a small tag showing how far an appointment that has not started is from, or past, its time ("In 40 min", "Due now", "15 min late", "Grace period over"). Advisory only: it never changes the status. */
import { useNow } from "../../hooks/useNow";
import { appointmentTiming } from "../../utils/appointmentTiming";

const TONE_CLASS = { neutral: "badge--neutral", info: "badge--info", warning: "badge--warning", error: "badge--error" };

export default function AppointmentTimingTag({ appt, hideUpcoming = false, style }) {
  const now = useNow();
  const t = appointmentTiming(appt, now);
  if (!t || (hideUpcoming && t.kind === "upcoming")) return null;
  return (
    <span className={`badge ${TONE_CLASS[t.tone] || "badge--neutral"}`} title={t.hint} style={{ fontSize: "var(--font-size-xs)", whiteSpace: "nowrap", ...style }}>
      {t.label}
    </span>
  );
}
