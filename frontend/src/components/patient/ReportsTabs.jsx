/** components/patient/ReportsTabs.jsx
 *  Tab bar shared by the four pages that make up "My Reports": the reports list,
 *  the health timeline, prescriptions and the emergency QR. Each tab is its own
 *  route, so deep links and the browser back button keep working.
 */
import { NavLink } from "react-router-dom";
import ROUTES from "../../config/routes.config";

const TABS = [
  { label: "Reports",       to: ROUTES.PATIENT.MY_REPORTS },
  { label: "Health Journey", to: ROUTES.PATIENT.RECORDS },
  { label: "Emergency QR",  to: ROUTES.PATIENT.EMERGENCY_QR },
];

export default function ReportsTabs() {
  return (
    <nav aria-label="My Reports sections" role="tablist"
      style={{ display: "flex", gap: 4, overflowX: "auto", borderBottom: "1px solid var(--color-border)", marginBottom: 16 }}>
      {TABS.map(t => (
        <NavLink key={t.to} to={t.to} end role="tab"
          style={({ isActive }) => ({
            padding: "10px 14px", fontSize: "var(--font-size-base)", whiteSpace: "nowrap", textDecoration: "none",
            fontWeight: isActive ? 600 : 500,
            color: isActive ? "var(--color-primary)" : "var(--color-text-muted)",
            borderBottom: `2px solid ${isActive ? "var(--color-primary)" : "transparent"}`,
            marginBottom: -1,
          })}>
          {t.label}
        </NavLink>
      ))}
    </nav>
  );
}
