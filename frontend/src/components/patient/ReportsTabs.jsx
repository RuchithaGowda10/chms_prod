/** components/patient/ReportsTabs.jsx
 *  Tab bar shared by the pages that make up "My Reports": the reports list,
 *  the health journey, the emergency QR and shared records privacy. Each tab is its own
 *  route, so deep links and the browser back button keep working.
 */
import { NavLink } from "react-router-dom";
import { FileText, HeartPulse, Lock, QrCode } from "lucide-react";
import ROUTES from "../../config/routes.config";

const TABS = [
  { label: "Reports",       to: ROUTES.PATIENT.MY_REPORTS, icon: FileText },
  { label: "Health Journey", to: ROUTES.PATIENT.RECORDS, icon: HeartPulse },
  { label: "Emergency QR",  to: ROUTES.PATIENT.EMERGENCY_QR, icon: QrCode },
  { label: "Shared Records Privacy", to: ROUTES.PATIENT.SHARED_RECORDS_PRIVACY, icon: Lock },
];

export default function ReportsTabs({ action }) {
  const tabs = (
    <nav className="app-tabs" aria-label="My Reports sections" role="tablist" style={action ? { flex: 1, minWidth: 0, marginBottom: 0 } : undefined}>
      {TABS.map(t => (
        <NavLink key={t.to} to={t.to} end role="tab" className="app-tab">
          <t.icon size={15} aria-hidden="true" />{t.label}
        </NavLink>
      ))}
    </nav>
  );
  if (!action) return tabs;
  // the page's main button sits at the right end of the tab row
  return <div style={{ display: "flex", alignItems: "flex-end", gap: 12, marginBottom: 20 }}>{tabs}<div style={{ flexShrink: 0, paddingBottom: 4 }}>{action}</div></div>;
}
