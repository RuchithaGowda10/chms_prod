/** pages/front-desk/HistoryPage.jsx */
import FrontDeskHeader from "../../components/front-desk/FrontDeskHeader";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import VisitHistoryView from "../../components/history/VisitHistoryView";

export default function FrontDeskHistoryPage() {
  return (
    <AppShell>
      <PageShell title="">
        <FrontDeskHeader title="Past visits" subtitle="Look up earlier visits across the hospital: the doctor seen, the consultation and the bill." />
        <VisitHistoryView role="front-desk" />
      </PageShell>
    </AppShell>
  );
}
