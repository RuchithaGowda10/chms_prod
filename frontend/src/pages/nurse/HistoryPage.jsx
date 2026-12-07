/** pages/nurse/HistoryPage.jsx */
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import VisitHistoryView from "../../components/history/VisitHistoryView";

export default function NurseHistoryPage() {
  return (
    <AppShell>
      <PageShell title="Past visits" description="Look up a patient's earlier visits and the readings taken at each.">
        <VisitHistoryView role="nurse" />
      </PageShell>
    </AppShell>
  );
}
