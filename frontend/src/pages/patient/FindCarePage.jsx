/** pages/patient/FindCarePage.jsx
 *  The full "find a doctor or hospital" page. It is not in the sidebar: it opens from the dashboard's search,
 *  quick actions and stat cards, and from the top-bar search. Search text, specialization and tab live in the
 *  URL (?q=, ?spec=, ?tab=hospitals) so links and the back button keep working.
 */
import { useSearchParams } from "react-router-dom";
import { AppShell } from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import DiscoverCare from "../../components/patient/DiscoverCare";

export default function FindCarePage() {
  const [params, setParams] = useSearchParams();
  const set = (key, value, keep = false) => setParams(prev => {
    const next = new URLSearchParams(prev);
    if (value || keep) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: true });

  return (
    <AppShell>
      <PageShell title="Find Doctors & Hospitals">
        <DiscoverCare
          q={params.get("q") || ""} setQ={v => set("q", v)}
          spec={params.get("spec") || ""} setSpec={v => set("spec", v)}
          tab={params.get("tab") === "hospitals" ? "hospitals" : "doctors"} setTab={t => set("tab", t === "hospitals" ? "hospitals" : "")} />
      </PageShell>
    </AppShell>
  );
}
