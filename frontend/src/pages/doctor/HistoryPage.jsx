/** pages/doctor/HistoryPage.jsx */
import { useLocation } from "react-router-dom";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import VisitHistoryView from "../../components/history/VisitHistoryView";

export default function DoctorHistoryPage() {
  // Arriving here from the Patients page's "View" button carries the
  const location = useLocation();
  return (
    <AppShell>
      <PageShell title="Past visits" description="Look up a patient's earlier visits: what was found, what was prescribed and what was billed.">
        <VisitHistoryView role="doctor" initialPatient={location.state?.patient || ""} />
      </PageShell>
    </AppShell>
  );
}
