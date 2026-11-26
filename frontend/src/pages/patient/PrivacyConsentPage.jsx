/** pages/patient/PrivacyConsentPage.jsx — what the patient app may do with their data, who has looked at it, a copy of it, and who to write to. */
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Building2, Download, Eye, FileText, Flag, HelpCircle, History, Inbox, Mail, Pencil, Phone, QrCode, Send, ShieldCheck, SlidersHorizontal, Stethoscope, Trash2, User, UserPlus } from "lucide-react";
import { AppShell } from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import Modal from "../../components/common/Modal";
import DpdpRef from "../../components/common/DpdpRef";
import CorrectionRequestsPanel from "../../components/patient/CorrectionRequestsPanel";
import { useToast } from "../../hooks/useToast";
import { usePatientContext } from "../../context/PatientContext";
import { patientApi } from "../../api/patient";
import { arrowKeys } from "../../utils/keyboard";
import ROUTES from "../../config/routes.config";

const TABS = [
  { key: "choices", label: "Your choices", icon: ShieldCheck },
  { key: "rights", label: "Your rights", icon: Mail },
];

const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");

const switchStyle = (on) => ({
  position: "relative", width: 46, height: 26, borderRadius: 999, border: "none", cursor: "pointer", flexShrink: 0, padding: 0,
  background: on ? "var(--color-primary)" : "var(--color-border-strong, #b8c2bd)", transition: "background .15s",
});
const knobStyle = (on) => ({
  position: "absolute", top: 3, left: on ? 23 : 3, width: 20, height: 20, borderRadius: "50%", background: "#fff", transition: "left .15s", boxShadow: "0 1px 3px rgba(0,0,0,.25)",
});

function Switch({ on, busy, label, onChange }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={busy} onClick={() => onChange(!on)} style={{ ...switchStyle(on), opacity: busy ? 0.6 : 1 }}>
      <span style={knobStyle(on)} />
    </button>
  );
}

const PURPOSE_ICON = { emergency_qr: QrCode, ai_reading: FileText, reminders: Stethoscope };
// the clause each optional use rests on (section 6(1) specific purpose; 7(a) a use you can say you do not consent to; 6(4) withdraw at any time)
const BASIS = { emergency_qr: "6(4)", ai_reading: "6(1)", reminders: "7(a)" };

function Choices({ who, name, isSelf }) {
  const { toastSuccess, toastApiError } = useToast();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState("");

  useEffect(() => {
    let live = true;
    setData(null);
    patientApi.getConsents(who).then((d) => { if (live) setData(d); }).catch((e) => { if (live) { toastApiError(e, "Could not load your choices."); setData({ choices: [], history: [] }); } });
    return () => { live = false; };
  }, [who, toastApiError]);

  async function change(code, granted) {
    setBusy(code);
    try {
      setData(await patientApi.saveConsent(who, code, granted));
      toastSuccess(granted ? "Switched on." : "Switched off.");
    } catch (e) { toastApiError(e, "Could not save that choice."); }
    finally { setBusy(""); }
  }

  if (!data) return <div className="card" style={{ padding: 24, color: "var(--color-text-muted)" }}>Loading…</div>;

  return (
    <>
      {!isSelf && <p style={{ margin: "0 0 12px", color: "var(--color-text-secondary)" }}>These are the choices for <b>{name}</b>. You can change them because you are their guardian.</p>}
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", margin: "0 0 12px", color: "var(--color-text-secondary)" }}>
        <span>You can change or withdraw any choice at any time. It takes effect straight away.</span><DpdpRef s={["6(4)", "6(6)"]} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(420px, 1fr))", gap: 14 }}>
        {data.choices.map((c) => {
          const Icon = PURPOSE_ICON[c.code] || ShieldCheck;
          return (
            <div key={c.code} className="card" style={{ padding: "16px 18px", display: "flex", gap: 14, alignItems: "flex-start" }}>
              <span style={{ width: 40, height: 40, borderRadius: 12, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", background: "var(--color-primary-light, #e9f1ec)", color: "var(--color-primary)" }}><Icon size={20} /></span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 650, fontSize: "var(--font-size-md)", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>{c.title} <DpdpRef s={BASIS[c.code]} /></div>
                <div style={{ color: "var(--color-text-secondary)", marginTop: 2 }}>{c.summary}</div>
                <dl style={{ display: "grid", gridTemplateColumns: "140px 1fr", gap: "4px 12px", margin: "10px 0 0", fontSize: "var(--font-size-sm)", lineHeight: 1.5 }}>
                  {c.data && <><dt style={{ fontWeight: 650 }}>Data it covers</dt><dd style={{ margin: 0, color: "var(--color-text-secondary)" }}>{c.data}</dd></>}
                  {c.purpose && <><dt style={{ fontWeight: 650 }}>Why</dt><dd style={{ margin: 0, color: "var(--color-text-secondary)" }}>{c.purpose}</dd></>}
                  {c.makes_possible && <><dt style={{ fontWeight: 650 }}>Makes possible</dt><dd style={{ margin: 0, color: "var(--color-text-secondary)" }}>{c.makes_possible}</dd></>}
                  {c.who_sees && <><dt style={{ fontWeight: 650 }}>Who can see it</dt><dd style={{ margin: 0, color: "var(--color-text-secondary)" }}>{c.who_sees}</dd></>}
                </dl>
                {!c.granted && <div style={{ marginTop: 8, fontSize: "var(--font-size-sm)", color: "var(--color-warning, #b45309)" }}>{c.if_off}</div>}
                <div style={{ marginTop: 6, fontSize: "var(--font-size-xs)", color: "var(--color-text-muted)" }}>{c.chosen ? `Last changed ${day(c.changed_at)}` : "You haven't changed this yet"}</div>
              </div>
              <Switch on={c.granted} busy={busy === c.code} label={c.title} onChange={(v) => change(c.code, v)} />
            </div>
          );
        })}
      </div>

      <div className="card" style={{ padding: "16px 18px", marginTop: 16 }}>
        <div style={{ fontWeight: 650, marginBottom: 4, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>What you cannot switch off <DpdpRef s={["8(7)", "12(3)"]} /></div>
        <div style={{ color: "var(--color-text-secondary)" }}>
          Your account and bookings are needed to run the app. Records a hospital makes when it treats you belong to that hospital's file and are kept for the
          period the law requires. To fix a mistake in them, <Link to={`${ROUTES.PATIENT.PRIVACY_CONSENT}?tab=rights&open=correct`} style={{ color: "var(--color-primary-text, var(--color-primary))", fontWeight: 600 }}>ask for a correction</Link>.
          To choose which reports a doctor can see, use <Link to={ROUTES.PATIENT.SHARED_RECORDS_PRIVACY} style={{ color: "var(--color-primary-text, var(--color-primary))", fontWeight: 600 }}>Shared Records Privacy</Link>.
          To close your account, go to <Link to={`${ROUTES.PATIENT.MY_PROFILE}?tab=security`} style={{ color: "var(--color-primary-text, var(--color-primary))", fontWeight: 600 }}>My Profile</Link>.
        </div>
      </div>

      {data.history?.length > 0 && (
        <div className="card" style={{ padding: "16px 18px", marginTop: 16 }}>
          <div style={{ fontWeight: 650, marginBottom: 8 }}>Your changes</div>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
            {data.history.map((h, i) => (
              <li key={i} style={{ display: "flex", gap: 10, fontSize: "var(--font-size-sm)" }}>
                <span style={{ color: "var(--color-text-muted)", minWidth: 170 }}>{when(h.at)}</span>
                <span>{h.title}: <b>{h.granted ? "switched on" : "switched off"}</b>{h.by_guardian ? " by a guardian" : ""}{h.at_hospital ? " when you answered the hospital's consent form" : ""}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

const KIND_ICON = { hospital: Building2, emergency: QrCode, shared: User };
const FILTERS = [["all", "Everyone"], ["hospital", "Hospital team"], ["shared", "Doctors I approved"], ["emergency", "Emergency QR"]];

const initials = (name) => (name || "?").replace(/^dr\.?\s+/i, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
const timeOf = (iso) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
function dayLabel(iso) {
  const d = new Date(iso); const t = new Date();
  const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const y = new Date(); y.setDate(t.getDate() - 1);
  if (same(d, t)) return "Today";
  if (same(d, y)) return "Yesterday";
  return d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "short", year: "numeric" });
}

function Views({ who }) {
  const { toastApiError } = useToast();
  const [data, setData] = useState(null);
  const [filter, setFilter] = useState("all");

  useEffect(() => {
    let live = true;
    setData(null);
    patientApi.getAccessHistory(who).then((d) => { if (live) setData(d); }).catch((e) => { if (live) { toastApiError(e, "Could not load the list."); setData({ events: [], summary: {} }); } });
    return () => { live = false; };
  }, [who, toastApiError]);

  if (!data) return <div className="card" style={{ padding: 24, color: "var(--color-text-muted)" }}>Loading…</div>;
  const events = data.events || [];
  if (!events.length) {
    return (
      <div className="card" style={{ padding: "32px 24px", textAlign: "center", color: "var(--color-text-secondary)" }}>
        <Eye size={30} color="var(--color-primary)" aria-hidden="true" />
        <div style={{ fontWeight: 650, margin: "10px 0 4px", color: "var(--color-text)" }}>Nobody has opened these records yet</div>
        <div>When a doctor, a hospital or someone with your emergency QR opens them, it will be listed here with their name and the time.</div>
        <div style={{ marginTop: 10, fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)" }}>{data.note}</div>
      </div>
    );
  }

  const shown = filter === "all" ? events : events.filter((e) => e.kind === filter);
  const groups = [];
  for (const e of shown) {
    const label = dayLabel(e.when);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(e); else groups.push({ label, items: [e] });
  }
  const s = data.summary || {};
  const stat = (n, label) => (
    <div className="card" style={{ padding: "14px 18px", flex: "1 1 160px" }}>
      <div style={{ fontSize: 26, fontWeight: 700, color: "var(--color-primary)", lineHeight: 1.1 }}>{n}</div>
      <div style={{ color: "var(--color-text-secondary)", fontSize: "var(--font-size-sm)" }}>{label}</div>
    </div>
  );

  return (
    <>
      <div style={{ margin: "0 0 12px" }}><DpdpRef s="11(1)(a)" /></div>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
        {stat(s.last_30_days ?? 0, "times opened in the last 30 days")}
        {stat(s.people ?? 0, s.people === 1 ? "person or place" : "people and places")}
        {stat(s.total ?? events.length, "in the list below")}
      </div>

      <div role="group" aria-label="Filter by who" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
        {FILTERS.map(([id, label]) => {
          const n = id === "all" ? events.length : events.filter((e) => e.kind === id).length;
          if (id !== "all" && !n) return null;
          const on = filter === id;
          return (
            <button key={id} type="button" aria-pressed={on} onClick={() => setFilter(id)}
              style={{ padding: "6px 14px", borderRadius: 999, cursor: "pointer", font: "inherit", fontSize: "var(--font-size-sm)", fontWeight: 600,
                       border: `1.5px solid ${on ? "var(--color-primary)" : "var(--color-border)"}`, background: on ? "var(--color-primary)" : "var(--color-surface, #fff)", color: on ? "#fff" : "var(--color-text-secondary)" }}>
              {label} <span style={{ opacity: 0.75 }}>{n}</span>
            </button>
          );
        })}
      </div>

      {groups.map((g) => (
        <section key={g.label} style={{ marginBottom: 18 }} aria-label={g.label}>
          <h4 style={{ margin: "0 0 8px", fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)", textTransform: "uppercase", letterSpacing: ".05em" }}>{g.label}</h4>
          <div style={{ display: "grid", gap: 8 }}>
            {g.items.map((e, i) => {
              const Icon = KIND_ICON[e.kind] || User;
              const who2 = e.who || {};
              const meta = [who2.role, who2.specialisation, who2.department].filter(Boolean).filter((v, idx, a) => a.indexOf(v) === idx).join(" · ");
              return (
                <div key={`${e.when}-${i}`} className="card" style={{ padding: "14px 16px", display: "flex", gap: 14, alignItems: "flex-start" }}>
                  <span aria-hidden="true" style={{ width: 42, height: 42, borderRadius: "50%", flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", fontWeight: 700,
                                background: e.kind === "hospital" ? "var(--color-primary-light, #e9f1ec)" : "#fdf1dc", color: e.kind === "hospital" ? "var(--color-primary)" : "#b45309" }}>
                    {e.kind === "hospital" ? initials(who2.name) : <Icon size={19} />}
                  </span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 650 }}>{who2.name}</div>
                    {meta && <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-secondary)" }}>{meta}</div>}
                    <div style={{ marginTop: 6 }}>{e.what}{e.detail ? <>: <span style={{ color: "var(--color-text-secondary)" }}>{e.detail}</span></> : null}</div>
                    {e.where && <div style={{ marginTop: 4, display: "flex", gap: 6, alignItems: "center", fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)" }}><Building2 size={13} aria-hidden="true" /> {e.where}</div>}
                    {e.kind === "hospital" && (e.visit ? (
                      <div style={{ marginTop: 8, padding: "8px 10px", borderRadius: 10, background: "var(--color-primary-light, #e9f1ec)", fontSize: "var(--font-size-sm)", lineHeight: 1.5 }}>
                        <b style={{ color: "var(--color-primary-text, var(--color-primary))" }}>During your visit</b> on {e.visit.date}
                        {e.visit.doctor ? ` with ${/^dr\.?\s/i.test(e.visit.doctor) ? "" : "Dr. "}${e.visit.doctor}` : ""}{e.visit.department ? ` · ${e.visit.department}` : ""}
                        {e.visit.reason ? <div style={{ color: "var(--color-text-secondary)" }}>Reason for visit: {e.visit.reason}</div> : null}
                      </div>
                    ) : (
                      <div style={{ marginTop: 8, padding: "8px 10px", borderRadius: 10, background: "#fdf1dc", fontSize: "var(--font-size-sm)", color: "#92400e" }}>
                        No visit of yours is recorded with this person on that day. If you were not expecting this, write to us from the Your rights tab.
                      </div>
                    ))}
                  </div>
                  <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>{timeOf(e.when)}</div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
      <p style={{ marginTop: 4, fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)" }}>Showing the latest {events.length}. {data.note}</p>
    </>
  );
}

function SharedWith({ who }) {
  const [d, setD] = useState(null);
  useEffect(() => { patientApi.getSharedWith(who).then(setD).catch(() => setD({})); }, [who]);
  if (!d) return <div style={{ color: "var(--color-text-muted)" }}>Loading…</div>;
  const block = (title, items, empty) => (
    <div style={{ marginTop: 12 }}>
      <div style={{ fontWeight: 650, fontSize: "var(--font-size-sm)" }}>{title}</div>
      {items.length ? <ul style={{ margin: "4px 0 0", paddingLeft: 18, color: "var(--color-text-secondary)", fontSize: "var(--font-size-sm)", lineHeight: 1.6 }}>{items}</ul>
        : <div style={{ color: "var(--color-text-muted)", fontSize: "var(--font-size-sm)" }}>{empty}</div>}
    </div>
  );
  return (
    <div style={{ marginTop: 18, paddingTop: 14, borderTop: "1px solid var(--color-border)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontWeight: 650 }}>Who your information was shared with <DpdpRef s="11(1)(b)" /></div>
      {block("Hospitals that hold your records", (d.hospitals || []).map((h) => <li key={h}>{h}</li>), "No hospital yet.")}
      {block("Doctors you approved", (d.doctors || []).map((x) => <li key={x.name}>{x.name}: {x.times} time{x.times === 1 ? "" : "s"}, last {day(x.last)}</li>), "You have not approved any doctor.")}
      {block("Services that handle your information for us", (d.processors || []).map((x) => <li key={x.name}><b>{x.name}</b>: {x.for}</li>), "None.")}
      <div style={{ marginTop: 12, color: "var(--color-text-secondary)", fontSize: "var(--font-size-sm)" }}>Your emergency QR code was scanned {d.emergency_qr_scans ?? 0} time{d.emergency_qr_scans === 1 ? "" : "s"}.</div>
    </div>
  );
}

function MyData({ who, bare = false }) {
  const { toastSuccess, toastApiError } = useToast();
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const { blob, filename } = await patientApi.downloadMyData(who);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      toastSuccess("Your data file has been downloaded.");
    } catch (e) { toastApiError(e, "Could not prepare your data."); }
    finally { setBusy(false); }
  }

  return (
    <div className={bare ? undefined : "card"} style={bare ? undefined : { padding: "18px 20px", maxWidth: 680 }}>
      {!bare && <div style={{ fontWeight: 650, fontSize: "var(--font-size-md)" }}>A copy of your data</div>}
      <p style={{ color: "var(--color-text-secondary)", margin: "6px 0 14px" }}>
        One file with your profile, your family list, the reports you and your hospitals added, your bookings and the privacy choices above. It is a plain
        text file you can keep or share with another service.
      </p>
      <p style={{ color: "var(--color-text-muted)", fontSize: "var(--font-size-sm)", margin: "0 0 14px" }}>
        Medical records made at a hospital are kept by that hospital. To get a copy of those, ask the hospital's front desk.
      </p>
      <div style={{ margin: "0 0 12px" }}><DpdpRef s={["11(1)(a)", "11(1)(b)"]} /></div>
      <button type="button" className="btn-primary" onClick={download} disabled={busy}><Download size={16} /> {busy ? "Preparing…" : "Download my data"}</button>
      <SharedWith who={who} />
    </div>
  );
}

const RIGHTS = [
  { id: "copy", ref: ["11(1)(a)", "11(1)(b)"], icon: Download, title: "Get a copy of my information", text: "Download everything the app holds about you.", modal: "copy", label: "Get my copy" },
  { id: "views", ref: "11(1)(a)", icon: History, title: "See who has opened my records", text: "Every doctor, hospital or QR scan, with their name and the time.", modal: "views", label: "Open the list" },
  { id: "correct", ref: "12(2)", icon: Pencil, title: "Correct something that is wrong", text: "Ask the hospital to fix a detail in your record.", modal: "correct", label: "Ask for a correction" },
  { id: "choices", ref: "6(4)", icon: SlidersHorizontal, title: "Change or withdraw my choices", text: "Switch the emergency QR, report reading or reminders off.", tab: "choices", label: "Open my choices" },
  { id: "close", ref: ["12(3)", "8(7)"], icon: Trash2, title: "Close my account and erase my data", text: "Records a hospital must keep by law are kept; the rest is erased.", to: `${ROUTES.PATIENT.MY_PROFILE}?tab=security`, label: "Go to Password & Account" },
  { id: "complaint", ref: "13(1)", icon: Flag, title: "Make a complaint", text: "Tell us your data was used in a way you did not agree to.", modal: "write:complaint", label: "Write to us" },
  { id: "nominee", ref: "14(1)", icon: UserPlus, title: "Name someone to act for me", text: "Someone who can use these rights for you if you cannot.", modal: "write:nominee", label: "Write to us" },
  { id: "other", ref: "8(9)", icon: HelpCircle, title: "Ask another question", text: "Anything else about how your data is handled.", modal: "write:other", label: "Write to us" },
];
const PLACEHOLDER = {
  complaint: "What happened? Include the hospital and the date if you know them.",
  nominee: "Who should we name? Give their full name, how they are related to you, and their mobile number or email.",
  other: "What would you like to know?",
};
const WRITE_TITLE = { complaint: "Make a complaint", nominee: "Name someone to act for me", other: "Ask another question" };

function WriteForm({ kind, who, onSent, onCancel }) {
  const { toastSuccess, toastApiError } = useToast();
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);

  async function send(e) {
    e.preventDefault();
    setSending(true);
    try {
      await patientApi.sendRightsRequest(who, kind, message.trim());
      toastSuccess("Sent. We will reply under \"My requests and replies\".");
      onSent();
    } catch (err) { toastApiError(err, "Could not send your request."); }
    finally { setSending(false); }
  }

  return (
    <form onSubmit={send}>
      <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={7} maxLength={2000} required autoFocus placeholder={PLACEHOLDER[kind]}
        style={{ width: "100%", boxSizing: "border-box", padding: "12px 14px", border: "1.5px solid var(--color-border-strong, #b8c2bd)", borderRadius: 12, font: "inherit", resize: "vertical" }} />
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 12, flexWrap: "wrap" }}>
        <span style={{ color: "var(--color-text-muted)", fontSize: "var(--font-size-sm)", flex: 1 }}>{message.length}/2000. Please do not put passwords or card numbers here.</span>
        <button type="button" className="btn-outline" onClick={onCancel} disabled={sending}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={sending || message.trim().length < 10} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><Send size={15} /> {sending ? "Sending…" : "Send"}</button>
      </div>
    </form>
  );
}

function RequestsList({ requests }) {
  if (!requests) return <div style={{ color: "var(--color-text-muted)" }}>Loading…</div>;
  if (!requests.length) return <div style={{ color: "var(--color-text-muted)" }}>You have not sent any requests yet.</div>;
  return (
    <div style={{ display: "grid", gap: 10 }}>
      {requests.map((r) => (
        <div key={r.id} style={{ border: "1px solid var(--color-border)", borderRadius: 12, padding: "12px 16px" }}>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <b>{r.kind_label}</b>
            <span style={{ fontSize: "var(--font-size-xs)", fontWeight: 700, padding: "2px 10px", borderRadius: 999, background: r.status === "CL" ? "var(--color-primary-light, #e9f1ec)" : "#fdf1dc", color: r.status === "CL" ? "var(--color-primary)" : "#92400e" }}>
              {r.status === "CL" ? "Answered" : "Waiting for a reply"}
            </span>
            <span style={{ marginLeft: "auto", color: "var(--color-text-muted)", fontSize: "var(--font-size-sm)" }}>Sent {day(r.created_at)}</span>
          </div>
          <div style={{ color: "var(--color-text-secondary)", margin: "6px 0", whiteSpace: "pre-wrap" }}>{r.message}</div>
          {r.response && (
            <div style={{ padding: "8px 10px", borderRadius: 10, background: "var(--color-primary-light, #e9f1ec)", whiteSpace: "pre-wrap" }}>
              <b style={{ color: "var(--color-primary-text, var(--color-primary))" }}>Reply{r.responded_at ? `, ${day(r.responded_at)}` : ""}:</b> {r.response}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Rights({ who, goTab, initialOpen }) {
  const [c, setC] = useState(null);
  const [requests, setRequests] = useState(null);
  const [modal, setModal] = useState(initialOpen || null);

  useEffect(() => { patientApi.getPrivacyContact().then(setC).catch(() => setC({})); }, []);
  useEffect(() => { patientApi.getRightsRequests(who).then(setRequests).catch(() => setRequests([])); }, [who]);

  const has = c && (c.name || c.email || c.phone);
  const close = () => setModal(null);
  const waiting = (requests || []).filter((r) => r.status !== "CL").length;
  const kind = modal && modal.startsWith("write:") ? modal.slice(6) : "";

  const card = (r, extra) => {
    const Icon = r.icon;
    const act = r.to
      ? <Link to={r.to} className="btn-outline" style={{ alignSelf: "flex-start", fontSize: "var(--font-size-sm)", padding: "6px 14px", textDecoration: "none" }}>{r.label}</Link>
      : <button type="button" className="btn-outline" onClick={() => (r.tab ? goTab(r.tab) : setModal(r.modal))} style={{ alignSelf: "flex-start", fontSize: "var(--font-size-sm)", padding: "6px 14px" }}>{r.label}</button>;
    return (
      <div key={r.id} className="card" style={{ padding: "16px 18px", display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <span style={{ width: 38, height: 38, borderRadius: 11, display: "inline-flex", alignItems: "center", justifyContent: "center", background: "var(--color-primary-light, #e9f1ec)", color: "var(--color-primary)", flexShrink: 0 }}><Icon size={19} /></span>
          <div style={{ fontWeight: 650, lineHeight: 1.3, flex: 1 }}>{r.title}</div>
          {extra}
        </div>
        <div style={{ color: "var(--color-text-secondary)", fontSize: "var(--font-size-sm)", flex: 1 }}>{r.text}</div>
        {r.ref && <div><DpdpRef s={r.ref} /></div>}
        {act}
      </div>
    );
  };

  const requestsCard = { id: "requests", ref: "8(10)", icon: Inbox, title: "My requests and replies", text: "The complaints and questions you sent, and what we answered.", modal: "requests", label: "Open" };

  return (
    <div style={{ display: "grid", gap: 20 }}>
      <div>
        <h2 style={{ margin: "0 0 4px", fontSize: "var(--font-size-lg, 18px)" }}>Your rights over your information</h2>
        <p style={{ margin: "0 0 16px", color: "var(--color-text-secondary)" }}>Under the Digital Personal Data Protection Act, 2023. Pick what you would like to do.</p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))", gap: 14 }}>
          {RIGHTS.map((r) => card(r))}
          {card(requestsCard, waiting > 0 ? <span style={{ fontSize: "var(--font-size-xs)", fontWeight: 700, padding: "2px 10px", borderRadius: 999, background: "#fdf1dc", color: "#92400e" }}>{waiting} waiting</span> : null)}
        </div>
      </div>

      <div className="card" style={{ padding: "16px 20px", display: "flex", gap: 24, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ fontWeight: 650, display: "flex", alignItems: "center", gap: 8 }}>Or write to us directly <DpdpRef s="8(9)" /></div>
        {!c ? <span style={{ color: "var(--color-text-muted)" }}>Loading…</span> : has ? (
          <>
            {c.name && <div style={{ display: "flex", gap: 8, alignItems: "center" }}><User size={16} /> {c.name}</div>}
            {c.email && <div style={{ display: "flex", gap: 8, alignItems: "center" }}><Mail size={16} /> <a href={`mailto:${c.email}`} style={{ color: "var(--color-primary-text, var(--color-primary))" }}>{c.email}</a></div>}
            {c.phone && <div style={{ display: "flex", gap: 8, alignItems: "center" }}><Phone size={16} /> {c.phone}</div>}
          </>
        ) : <span style={{ color: "var(--color-text-muted)" }}>A direct contact has not been published yet. Use the cards above, or ask the hospital&apos;s front desk.</span>}
      </div>

      {modal === "copy" && <Modal title="Get a copy of my information" subtitle="Your rights" icon={Download} width={560} onClose={close}><MyData who={who} bare /></Modal>}
      {modal === "views" && <Modal title="Who has opened my records" subtitle="Doctors, hospital team members and QR scans, newest first" icon={History} width={980} onClose={close}><Views who={who} /></Modal>}
      {modal === "correct" && <Modal title="Correct something that is wrong" subtitle="Ask a hospital to fix your record" icon={Pencil} width={900} onClose={close} closeOnBackdrop={false}><CorrectionRequestsPanel /></Modal>}
      {modal === "requests" && <Modal title="My requests and replies" subtitle="Complaints and questions you have sent" icon={Inbox} width={760} onClose={close}><RequestsList requests={requests} /></Modal>}
      {kind && (
        <Modal title={WRITE_TITLE[kind]} subtitle="Your message goes to the privacy team. We reply in &ldquo;My requests and replies&rdquo;." icon={Mail} width={640} onClose={close} closeOnBackdrop={false}>
          <WriteForm kind={kind} who={who} onCancel={close}
            onSent={() => { close(); patientApi.getRightsRequests(who).then(setRequests).catch(() => {}); }} />
        </Modal>
      )}
    </div>
  );
}

export default function PrivacyConsentPage() {
  const { selectedPatient } = usePatientContext();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.key === params.get("tab")) ? params.get("tab") : "choices";
  const setTab = (key) => setParams({ tab: key }, { replace: true });
  const who = selectedPatient?.isSelf ? undefined : selectedPatient?.awpid;
  const isSelf = !who;
  const name = selectedPatient?.name || "your family member";
  const open = params.get("open");
  const initialOpen = ["copy", "views", "correct", "requests"].includes(open) ? open : null;

  return (
    <AppShell>
      <PageShell title="Privacy & Consent">
        <div className="app-tabs" role="tablist" aria-label="Privacy sections" onKeyDown={arrowKeys(".app-tab", true)}>
          {TABS.map((t) => (
            <button key={t.key} type="button" role="tab" id={`pc-tab-${t.key}`} aria-selected={tab === t.key} aria-controls={`pc-panel-${t.key}`} tabIndex={tab === t.key ? 0 : -1}
              className="app-tab" onClick={() => setTab(t.key)}><t.icon size={15} aria-hidden="true" />{t.label}</button>
          ))}
        </div>
        <div role="tabpanel" id={`pc-panel-${tab}`} aria-labelledby={`pc-tab-${tab}`} key={`${tab}:${who || "me"}`}>
          {tab === "choices" ? <Choices who={who} name={name} isSelf={isSelf} /> : <Rights who={who} goTab={setTab} initialOpen={initialOpen} />}
        </div>
      </PageShell>
    </AppShell>
  );
}
