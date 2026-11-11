/** pages/front-desk/OpdPage.jsx — the live OPD queue and appointment booking, one page with two tabs. */
import { useNavigate, useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import FrontDeskHeader from "../../components/front-desk/FrontDeskHeader";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import { QueuePageContent } from "./QueuePage";
import { AppointmentsPageContent } from "./AppointmentsPage";
import { ROUTES } from "../../config/routes.config";
import { arrowKeys } from "../../utils/keyboard";
import "../../styles/arrival.css";

const TABS = [
  { key: "book",  label: "Appointments & booking" },
  { key: "queue", label: "Today's queue" },
];

export default function OpdPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(t => t.key === params.get("tab")) ? params.get("tab") : "book";
  const setTab = (key) => setParams({ tab: key }, { replace: true });

  return (
    <AppShell>
      <PageShell title="">
        <FrontDeskHeader
          title="OPD"
          subtitle="Book and manage appointments, and watch today's live queue, in one place."
          actions={<button type="button" className="btn-primary" style={{ fontSize: 12.5, display: "inline-flex", alignItems: "center", gap: 6 }} onClick={() => navigate(ROUTES.FRONT_DESK.ARRIVAL)}>
            <Plus size={14} aria-hidden="true" /> Patient arrival
          </button>} />

        <div className="fdc-tabs" role="tablist" aria-label="OPD sections" style={{ marginBottom: 18, width: "fit-content", maxWidth: "100%" }} onKeyDown={arrowKeys(".fdc-tab", true)}>
          {TABS.map(t => (
            <button key={t.key} type="button" role="tab" id={`opd-tab-${t.key}`} aria-selected={tab === t.key} aria-controls={`opd-panel-${t.key}`} tabIndex={tab === t.key ? 0 : -1}
              className={`fdc-tab${tab === t.key ? " active" : ""}`} onClick={() => setTab(t.key)}>{t.label}</button>
          ))}
        </div>

        <div role="tabpanel" id={`opd-panel-${tab}`} aria-labelledby={`opd-tab-${tab}`}>
          {tab === "book" ? <AppointmentsPageContent embedded /> : <QueuePageContent embedded />}
        </div>
      </PageShell>
    </AppShell>
  );
}
