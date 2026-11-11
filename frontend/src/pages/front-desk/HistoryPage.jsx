/** pages/front-desk/HistoryPage.jsx */
import FrontDeskHeader from "../../components/front-desk/FrontDeskHeader";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import VisitHistoryView from "../../components/history/VisitHistoryView";

export default function FrontDeskHistoryPage() {
  return (
    <AppShell>
      <PageShell title="">
        <FrontDeskHeader title="Visit History" subtitle="View past visits, consultations, and treatments across the hospital." />
        <VisitHistoryView role="front-desk" />
      </PageShell>
    </AppShell>
  );
}
