/** pages/hospital-admin/SettingsPage.jsx — the hospital at a glance (name, code, plan, who is signed in), then its logo, how consultation fees are owned, and appointment types. */
import { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import { useAuth }   from "../../hooks/useAuth";
import { usePermissions } from "../../hooks/usePermissions";
import { orgApi } from "../../api";
import HospitalLogoUpload from "../../components/common/HospitalLogoUpload";
import PublicProfileCard from "../../components/hospital-admin/PublicProfileCard";
import DatabaseAccessCard from "../../components/hospital-admin/DatabaseAccessCard";
import { Building2, Database, ImageIcon, BadgeCheck, LogOut, Mail, ShieldCheck } from "lucide-react";
import "../../styles/settings.css";

function Fact({ icon: Icon, label, value, mono }) {
  return (
    <div className="st-fact">
      <span className="st-fact-icon"><Icon size={16} aria-hidden="true" /></span>
      <div><small>{label}</small><b className={mono ? "st-mono" : undefined}>{value || "—"}</b></div>
    </div>
  );
}


const TABS = [
  { key: "logo",     label: "Hospital logo",    icon: ImageIcon },
  { key: "profile",  label: "Public profile",   icon: Building2 },
  { key: "database", label: "Database access",  icon: Database },
];

export default function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.key === params.get("tab")) ? params.get("tab") : "logo";
  const { user, logout, refreshUser } = useAuth();
  const { permissions } = usePermissions();
  const [settings, setSettings] = useState(null);

  useEffect(() => {
    orgApi.getSettings().then((r) => setSettings(r.data?.data ?? r.data)).catch(() => {});   // not fatal: the cards that need it stay hidden
  }, []);

  const hospitalName = user?.hospital_name || "Your hospital";
  const monogram = hospitalName.trim()[0]?.toUpperCase() || "H";

  return (
    <AppShell>
      <PageShell title="Hospital settings" description="Your hospital's name, logo and contact details, as shown to staff and printed on documents.">
        <div className="st-page">
          <section className="st-hero" aria-label="Hospital">
            <div className="st-hero-top">
              <span className="st-logo">{settings?.logo ? <img src={settings.logo} alt="" /> : monogram}</span>
              <div className="st-hero-name">
                <h2>{hospitalName}</h2>
                <div className="st-hero-chips">
                  {permissions && <span className="st-chip st-chip--green"><ShieldCheck size={13} aria-hidden="true" /> {permissions.ipd_enabled ? "IPD + OPD" : "OPD only"} · {permissions.max_users} users</span>}
                  <span className="st-chip">Hospital admin</span>
                </div>
              </div>
              <button type="button" className="btn-outline st-signout" onClick={logout}><LogOut size={15} aria-hidden="true" /> Sign out</button>
            </div>
            <div className="st-facts">
              <Fact icon={Mail} label="Signed in as" value={user?.email} />
              <Fact icon={BadgeCheck} label="Hospital code" value={settings?.hospital_code} mono />
            </div>
          </section>

          <div className="app-tabs" role="tablist" aria-label="Settings sections">
            {TABS.map((t) => {
              const Icon = t.icon;
              return (
                <button key={t.key} type="button" role="tab" id={`st-tab-${t.key}`} className="app-tab" aria-selected={tab === t.key} aria-controls={`st-panel-${t.key}`}
                  tabIndex={tab === t.key ? 0 : -1} onClick={() => setParams({ tab: t.key }, { replace: true })}>
                  <Icon size={15} aria-hidden="true" />{t.label}
                </button>
              );
            })}
          </div>

          <div className="st-grid" role="tabpanel" id={`st-panel-${tab}`} aria-labelledby={`st-tab-${tab}`}>
            {tab === "logo" && settings && (
              <section className="st-card">
                <header><span className="st-card-icon"><ImageIcon size={18} aria-hidden="true" /></span><div><h3>Hospital logo</h3><p>Shown in the sidebar for every staff member and on the patient portal where people browse and book.</p></div></header>
                <HospitalLogoUpload logo={settings.logo} onUploaded={(logo) => { setSettings((s) => ({ ...s, logo })); refreshUser(); }} />
              </section>
            )}
            {tab === "profile" && settings && <PublicProfileCard settings={settings} onSaved={(d) => setSettings((x) => ({ ...x, ...d }))} />}
            {tab === "database" && <DatabaseAccessCard />}
          </div>
        </div>
      </PageShell>
    </AppShell>
  );
}
