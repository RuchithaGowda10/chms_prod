/** components/patient/ConsentGate.jsx
 *  Sits around every patient page. A patient who has not yet agreed to the privacy notice (or to wording that changed since they did) sees the consent
 *  flow instead of the page: read the notice, make their choices, sign. Once they sign, the page appears. If the check itself fails, the page is shown
 *  rather than locking the patient out.
 */
import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft, ArrowRight, Bell, Check, ChevronDown, Clock, Database, Download, Eye, FileText, Lock, LogOut, Mail, QrCode, Scale, ShieldCheck, Target, UserCheck, Users,
} from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { usePatientContext } from "../../context/PatientContext";
import { useToast } from "../../hooks/useToast";
import { patientApi } from "../../api/patient";
import DpdpRef from "../common/DpdpRef";

const SECTION_ICON = {
  "What we collect": Database, "Why we use it": Target, "Who can see it": Users, "How long we keep it": Clock, "Your rights": Scale,
  "If you are signing for someone else": UserCheck, "The law that protects you": ShieldCheck, "Services that handle your information for us": Database, "If something goes wrong": ShieldCheck,
};
// the clause each part of the notice comes from
const NOTICE_REF = {
  "The law that protects you": ["5(1)", "6(1)"], "What we collect": "5(1)", "Why we use it": "5(1)", "Who can see it": "5(1)", "How long we keep it": "8(7)",
  "Your rights": ["11", "12", "13(1)", "14(1)"], "If you are signing for someone else": "9(1)",
  "Services that handle your information for us": "11(1)(b)", "If something goes wrong": "8(6)",
};
const CHOICE_ICON = { emergency_qr: QrCode, ai_reading: FileText, reminders: Bell };

const CSS = `
.cg-page { min-height: 100vh; display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); background: var(--color-bg, #f4f7f5); }
.cg-side { position: sticky; top: 0; height: 100vh; box-sizing: border-box; padding: 44px 48px; color: #fff; display: flex; flex-direction: column; justify-content: space-between;
  background: linear-gradient(160deg, var(--color-primary) 0%, color-mix(in srgb, var(--color-primary) 70%, #000) 100%); }
.cg-side h2 { font-size: 30px; line-height: 1.2; margin: 0 0 14px; font-weight: 700; }
.cg-side p { margin: 0; opacity: .88; line-height: 1.55; }
.cg-points { display: grid; gap: 18px; margin-top: 34px; }
.cg-point { display: flex; gap: 14px; align-items: flex-start; }
.cg-point b { display: block; margin-bottom: 2px; }
.cg-point span.ic { width: 38px; height: 38px; border-radius: 12px; background: rgba(255,255,255,.16); display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
.cg-main { display: flex; flex-direction: column; min-width: 0; }
.cg-top { display: flex; align-items: center; justify-content: space-between; padding: 22px 40px 0; }
.cg-body { flex: 1; width: 100%; max-width: 640px; box-sizing: border-box; margin: 0 auto; padding: 26px 24px 24px; }
.cg-steps { display: flex; align-items: center; gap: 10px; margin-bottom: 26px; }
.cg-step { display: flex; align-items: center; gap: 8px; color: var(--color-text-muted); font-size: 13px; font-weight: 600; white-space: nowrap; }
.cg-dot { width: 26px; height: 26px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700;
  border: 1.5px solid var(--color-border-strong, #b8c2bd); color: var(--color-text-muted); background: var(--color-surface, #fff); }
.cg-step.on { color: var(--color-text); }
.cg-step.on .cg-dot { background: var(--color-primary); border-color: var(--color-primary); color: #fff; }
.cg-step.done .cg-dot { background: var(--color-primary-light, #e9f1ec); border-color: var(--color-primary); color: var(--color-primary); }
.cg-bar { flex: 1; height: 2px; background: var(--color-border); min-width: 16px; }
.cg-bar.done { background: var(--color-primary); }
.cg-h1 { font-size: 26px; margin: 0 0 6px; font-weight: 700; line-height: 1.25; }
.cg-lead { color: var(--color-text-secondary); margin: 0 0 22px; line-height: 1.55; }
.cg-acc { border: 1px solid var(--color-border); border-radius: 14px; background: var(--color-surface, #fff); overflow: hidden; }
.cg-acc + .cg-acc { margin-top: 10px; }
.cg-acc button { width: 100%; display: flex; align-items: center; gap: 12px; padding: 14px 16px; background: none; border: none; cursor: pointer; font: inherit; text-align: left; color: inherit; }
.cg-acc button:hover { background: color-mix(in srgb, var(--color-primary) 5%, transparent); }
.cg-ic { width: 36px; height: 36px; border-radius: 10px; background: var(--color-primary-light, #e9f1ec); color: var(--color-primary); display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
.cg-acc .txt { padding: 0 16px 16px 64px; color: var(--color-text-secondary); line-height: 1.6; }
.cg-card { border: 1.5px solid var(--color-border); border-radius: 14px; padding: 16px; background: var(--color-surface, #fff); display: flex; gap: 14px; align-items: flex-start; transition: border-color .15s; }
.cg-card + .cg-card { margin-top: 12px; }
.cg-card.picked { border-color: var(--color-primary); }
.cg-seg { display: inline-flex; border: 1.5px solid var(--color-border-strong, #b8c2bd); border-radius: 999px; overflow: hidden; margin-top: 10px; }
.cg-seg button { border: none; background: var(--color-surface, #fff); padding: 7px 22px; font: inherit; font-weight: 600; cursor: pointer; color: var(--color-text-secondary); }
.cg-seg button + button { border-left: 1.5px solid var(--color-border-strong, #b8c2bd); }
.cg-seg button[aria-checked="true"] { background: var(--color-primary); color: #fff; }
.cg-seg button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }
.cg-tbl { width: 100%; border-collapse: collapse; font-size: 13.5px; margin: 6px 0 10px; }
.cg-tbl th { text-align: left; background: color-mix(in srgb, var(--color-primary) 8%, var(--color-surface, #fff)); padding: 8px 10px; border: 1px solid var(--color-border); font-weight: 650; }
.cg-tbl td { padding: 8px 10px; border: 1px solid var(--color-border); vertical-align: top; line-height: 1.5; }
.cg-tbl td:first-child { font-weight: 600; white-space: nowrap; }
.cg-tblwrap { overflow-x: auto; }
.cg-ul { margin: 4px 0 10px; padding-left: 20px; line-height: 1.7; }
.cg-dl { display: grid; grid-template-columns: 150px 1fr; gap: 6px 14px; margin: 10px 0 0; font-size: 13.5px; line-height: 1.5; }
.cg-dl dt { font-weight: 650; color: var(--color-text); } .cg-dl dd { margin: 0; color: var(--color-text-secondary); }
.cg-chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 18px; }
.cg-chip { display: inline-flex; gap: 6px; align-items: center; padding: 5px 12px; border-radius: 999px; font-size: 13px; font-weight: 600; background: var(--color-primary-light, #e9f1ec); color: var(--color-primary-text, var(--color-primary)); }
.cg-chip.no { background: #f1f1f1; color: var(--color-text-secondary); }
.cg-label { display: block; font-size: 13px; font-weight: 600; margin: 14px 0 6px; }
.cg-input { width: 100%; box-sizing: border-box; padding: 12px 14px; border: 1.5px solid var(--color-border-strong, #b8c2bd); border-radius: 12px; font: inherit; background: var(--color-surface, #fff); }
.cg-input:focus { outline: none; border-color: var(--color-primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 18%, transparent); }
.cg-code { letter-spacing: .5em; font-size: 20px; font-weight: 700; text-align: center; max-width: 240px; }
.cg-check { display: flex; gap: 10px; align-items: flex-start; cursor: pointer; padding: 14px; border: 1.5px solid var(--color-border); border-radius: 12px; background: var(--color-surface, #fff); }
.cg-check input { margin-top: 3px; width: 17px; height: 17px; }
.cg-foot { position: sticky; bottom: 0; background: var(--color-bg, #f4f7f5); border-top: 1px solid var(--color-border); }
.cg-foot > div { max-width: 640px; margin: 0 auto; padding: 14px 24px; display: flex; align-items: center; gap: 12px; box-sizing: border-box; }
.cg-note { color: var(--color-text-muted); font-size: 12.5px; }
@media (max-width: 900px) {
  .cg-page { grid-template-columns: 1fr; }
  .cg-side { display: none; }
  .cg-top { padding: 16px 16px 0; }
  .cg-body { padding: 20px 16px; }
  .cg-foot > div { padding: 12px 16px; }
  .cg-step span.lbl { display: none; }
  .cg-dl { grid-template-columns: 1fr; }
  .cg-tbl td:first-child { white-space: normal; }
  .cg-step.on span.lbl { display: inline; }
}
`;

function Steps({ steps, index }) {
  return (
    <div className="cg-steps" aria-label="Progress">
      {steps.map((s, i) => (
        <div key={s.key} style={{ display: "contents" }}>
          <div className={`cg-step ${i === index ? "on" : i < index ? "done" : ""}`} aria-current={i === index ? "step" : undefined}>
            <span className="cg-dot">{i < index ? <Check size={14} /> : i + 1}</span><span className="lbl">{s.label}</span>
          </div>
          {i < steps.length - 1 && <span className={`cg-bar ${i < index ? "done" : ""}`} />}
        </div>
      ))}
    </div>
  );
}

function Blocks({ blocks }) {
  return (blocks || []).map((b, i) => {
    if (b.type === "p") return <p key={i} style={{ margin: "0 0 10px" }}>{b.text}</p>;
    if (b.type === "list") return <ul key={i} className="cg-ul">{b.items.map((x) => <li key={x}>{x}</li>)}</ul>;
    if (b.type === "table") {
      return (
        <div key={i} className="cg-tblwrap">
          <table className="cg-tbl">
            <thead><tr>{b.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
            <tbody>{b.rows.map((r, n) => <tr key={n}>{r.map((c, m) => <td key={m}>{c}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
    }
    return null;
  });
}

function NoticeStep({ notice }) {
  const all = notice.sections.map((_, i) => i);
  const [open, setOpen] = useState(() => new Set([0, 1]));
  const allOpen = open.size === all.length;
  const toggle = (i) => setOpen((o) => { const n = new Set(o); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  return (
    <>
      <h1 className="cg-h1">How we handle your information</h1>
      <p className="cg-lead">Here is what we collect, why, who can see it, how long we keep it and what control you have. Please read all of it before you agree. <DpdpRef s={["5(1)", "6(3)"]} /></p>
      <div style={{ display: "flex", justifyContent: "flex-end", margin: "-8px 0 10px" }}>
        <button type="button" className="btn-outline" style={{ fontSize: 13, padding: "4px 12px" }} onClick={() => setOpen(allOpen ? new Set() : new Set(all))}>{allOpen ? "Close all" : "Open all"}</button>
      </div>
      {notice.sections.map((s, i) => {
        const Icon = SECTION_ICON[s.heading] || ShieldCheck;
        const isOpen = open.has(i);
        return (
          <div key={s.heading} className="cg-acc">
            <button type="button" aria-expanded={isOpen} onClick={() => toggle(i)}>
              <span className="cg-ic"><Icon size={18} /></span>
              <span style={{ flex: 1, fontWeight: 650 }}>{s.heading} {NOTICE_REF[s.heading] && <DpdpRef s={NOTICE_REF[s.heading]} />}</span>
              <ChevronDown size={18} style={{ transition: "transform .2s", transform: isOpen ? "rotate(180deg)" : "none", color: "var(--color-text-muted)" }} />
            </button>
            {isOpen && <div className="txt" style={{ paddingLeft: 16 }}><Blocks blocks={s.blocks} /></div>}
          </div>
        );
      })}
    </>
  );
}

function ChoicesStep({ optional, answers, setAnswer }) {
  return (
    <>
      <h1 className="cg-h1">Your choices</h1>
      <p className="cg-lead">These are optional. Pick Yes or No for each one. You can change any of them later in <b>Privacy &amp; Consent</b>. <DpdpRef s={["6(1)", "6(4)"]} /></p>
      {optional.map((i) => {
        const Icon = CHOICE_ICON[i.code] || ShieldCheck;
        const picked = typeof answers[i.code] === "boolean";
        return (
          <div key={i.code} className={`cg-card ${picked ? "picked" : ""}`}>
            <span className="cg-ic"><Icon size={18} /></span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 650, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>{i.title} {i.basis && <DpdpRef s={i.basis} />}</div>
              <div style={{ color: "var(--color-text-secondary)", fontSize: 14, marginTop: 2, lineHeight: 1.5 }}>{i.summary}</div>
              <dl className="cg-dl">
                {i.data && <><dt>Data it covers</dt><dd>{i.data}</dd></>}
                {i.purpose && <><dt>Why</dt><dd>{i.purpose}</dd></>}
                {i.makes_possible && <><dt>What it makes possible</dt><dd>{i.makes_possible}</dd></>}
                {i.who_sees && <><dt>Who can see it</dt><dd>{i.who_sees}</dd></>}
                {i.if_off && <><dt>If you say no</dt><dd>{i.if_off}</dd></>}
                <dt>To change it later</dt><dd>Privacy &amp; Consent, Your choices. It takes effect straight away.</dd>
              </dl>
              <div className="cg-seg" role="radiogroup" aria-label={i.title}>
                {[[true, "Yes"], [false, "No"]].map(([v, label]) => (
                  <button key={label} type="button" role="radio" aria-checked={answers[i.code] === v} onClick={() => setAnswer(i.code, v)}>{label}</button>
                ))}
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}

function SignStep({ status, notice, optional, answers, agree, setAgree, name, setName, code, setCode, sentTo, sendCode, sending }) {
  return (
    <>
      <h1 className="cg-h1">Confirm and sign</h1>
      <p className="cg-lead">
        {status.signing_for_someone_else ? <>You are signing for <b>{status.patient_name}</b> as their guardian. </> : null}
        We will email you a code to confirm it is you. A signed copy goes into <b>My Reports</b>, so that your consent can be shown if it is ever questioned. <DpdpRef s="6(10)" />
      </p>

      {optional.length > 0 && (
        <div className="cg-chips">
          {optional.map((i) => (
            <span key={i.code} className={`cg-chip ${answers[i.code] ? "" : "no"}`}>{answers[i.code] ? <Check size={13} /> : null}{i.title}: {answers[i.code] ? "Yes" : "No"}</span>
          ))}
        </div>
      )}

      <div className="card" style={{ padding: "12px 16px", margin: "0 0 14px" }}>
        <div style={{ fontWeight: 650, marginBottom: 4 }}>What happens when you sign</div>
        <ul className="cg-ul" style={{ margin: 0, color: "var(--color-text-secondary)", fontSize: 13.5 }}>
          <li>Your answers are saved with today&apos;s date and the version of the notice you read.</li>
          <li>A signed record, with a reference number, is added to <b>My Reports</b>. It cannot be deleted, so it can show your consent if it is ever questioned.</li>
          <li>You can change any choice later, and it takes effect straight away. Withdrawing does not undo what was done before.</li>
          <li>If you are unsure about anything, go <b>Back</b> and read it again, or sign out and come back later.</li>
        </ul>
      </div>

      {notice && (
        <label className="cg-check">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>I have read the privacy notice and I agree to it{status.signing_for_someone_else ? `, and I am allowed to sign for ${status.patient_name}` : ""}.</span>
        </label>
      )}

      <label className="cg-label" htmlFor="cg-name">Type your full name to sign</label>
      <input id="cg-name" className="cg-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="name" placeholder="Your full name" />

      <label className="cg-label">Confirm it is you</label>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="btn-outline" onClick={sendCode} disabled={!status.has_contact || sending} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
          <Mail size={15} /> {sentTo ? "Send again" : "Send me a code"}
        </button>
        <span className="cg-note">
          {status.has_contact ? (sentTo ? `Code sent to ${sentTo}.` : `We will send it to ${status.send_code_to}.`) : "Your account has no email address. Add one in My Profile first."}
        </span>
      </div>
      {sentTo && (
        <input className="cg-input cg-code" style={{ marginTop: 12 }} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 8))}
          inputMode="numeric" autoComplete="one-time-code" placeholder="••••••" aria-label="One-time code" />
      )}
    </>
  );
}

function ConsentFlow({ who, status, onSigned }) {
  const { logout } = useAuth();
  const { toastApiError, toastSuccess } = useToast();
  const notice = status.items.find((i) => i.code === "privacy_notice");
  const optional = status.items.filter((i) => !i.required);

  const steps = [
    ...(notice ? [{ key: "notice", label: "Notice" }] : []),
    ...(optional.length ? [{ key: "choices", label: "Choices" }] : []),
    { key: "sign", label: "Sign" },
  ];
  const [index, setIndex] = useState(0);
  const step = steps[index].key;

  const [agree, setAgree] = useState(false);
  const [name, setName] = useState("");
  const [answers, setAnswers] = useState({});
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [busy, setBusy] = useState("");

  const answered = optional.every((i) => typeof answers[i.code] === "boolean");
  const canNext = step === "choices" ? answered : true;
  const canSign = (!notice || agree) && name.trim().length >= 2 && answered && !!sentTo && code.length >= 4;

  async function sendCode() {
    setBusy("code");
    try {
      const res = await patientApi.sendConsentCode();
      setSentTo(res?.sent_to || status.send_code_to);
      toastSuccess("We sent you a code.");
    } catch (e) { toastApiError(e, "Could not send the code."); }
    finally { setBusy(""); }
  }

  async function sign() {
    setBusy("sign");
    try {
      await patientApi.signConsent(who, { agree, typed_name: name.trim(), code: code.trim(), answers });
      onSigned();
    } catch (e) { toastApiError(e, "Could not save your consent."); }
    finally { setBusy(""); }
  }

  return (
    <div className="cg-page">
      <style>{CSS}</style>

      <aside className="cg-side">
        <div style={{ fontWeight: 700, fontSize: 18, letterSpacing: ".01em" }}>AW360™ Clinical HMS</div>
        <div>
          <h2>Your health information stays yours.</h2>
          <p>Before you start, we want you to know exactly how it is used, and to put you in charge of it.</p>
          <div className="cg-points">
            <div className="cg-point"><span className="ic"><Lock size={19} /></span><div><b>Only you and the people you choose</b><p>Doctors see only what you share with them.</p></div></div>
            <div className="cg-point"><span className="ic"><Eye size={19} /></span><div><b>See who has looked</b><p>Every time someone opens your records, you can check.</p></div></div>
            <div className="cg-point"><span className="ic"><Download size={19} /></span><div><b>Take it with you</b><p>Download a copy of your information whenever you want.</p></div></div>
          </div>
        </div>
        <div style={{ fontSize: 13, opacity: .75 }}>Digital Personal Data Protection Act, 2023</div>
      </aside>

      <div className="cg-main">
        <div className="cg-top">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8, color: "var(--color-primary)", fontWeight: 700 }}><ShieldCheck size={20} /> Privacy &amp; consent</span>
          <button type="button" className="btn-outline" onClick={logout} style={{ fontSize: 13, padding: "5px 12px", display: "inline-flex", gap: 6, alignItems: "center" }}><LogOut size={14} /> Sign out</button>
        </div>

        <div className="cg-body">
          <Steps steps={steps} index={index} />
          {!notice && index === 0 && <p className="cg-lead" style={{ marginTop: -8 }}>We have updated how we use your information. Please review what changed.</p>}
          {step === "notice" && <NoticeStep notice={notice} />}
          {step === "choices" && <ChoicesStep optional={optional} answers={answers} setAnswer={(c, v) => setAnswers((a) => ({ ...a, [c]: v }))} />}
          {step === "sign" && <SignStep status={status} notice={notice} optional={optional} answers={answers} agree={agree} setAgree={setAgree} name={name} setName={setName}
            code={code} setCode={setCode} sentTo={sentTo} sendCode={sendCode} sending={busy === "code"} />}
        </div>

        <div className="cg-foot">
          <div>
            {index > 0 && <button type="button" className="btn-outline" onClick={() => setIndex(index - 1)} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><ArrowLeft size={15} /> Back</button>}
            <span className="cg-note" style={{ flex: 1 }}>{step === "sign" ? "" : `Step ${index + 1} of ${steps.length}`}</span>
            {step === "sign" ? (
              <button type="button" className="btn-primary" onClick={sign} disabled={!canSign || busy === "sign"} style={{ marginLeft: "auto" }}>{busy === "sign" ? "Saving…" : "Sign and continue"}</button>
            ) : (
              <button type="button" className="btn-primary" onClick={() => setIndex(index + 1)} disabled={!canNext} style={{ display: "inline-flex", gap: 6, alignItems: "center", marginLeft: "auto" }}>Continue <ArrowRight size={15} /></button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const cleared = new Set();     // patients already checked this session: moving between pages does not ask the server again

export default function ConsentGate({ children }) {
  const { selectedPatient } = usePatientContext();
  const who = selectedPatient?.isSelf ? undefined : selectedPatient?.awpid;
  const key = who || "me";
  const [state, setState] = useState(() => (cleared.has(key) ? { key, status: { required: false } } : { key: null, status: null }));

  const check = useCallback(() => {
    let live = true;
    const settle = (status) => { if (status.required) cleared.delete(key); else cleared.add(key); if (live) setState({ key, status }); };
    patientApi.getConsentStatus(who).then(settle).catch(() => settle({ required: false }));         // a failed check must not lock the patient out
    return () => { live = false; };
  }, [who, key]);

  useEffect(() => (cleared.has(key) && state.key === key ? undefined : check()), [check, key, state.key]);

  if (state.key !== key || !state.status) return <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100vh", color: "var(--color-primary)", fontSize: 14 }}>Loading…</div>;
  if (state.status.required) return <ConsentFlow key={key} who={who} status={state.status} onSigned={check} />;
  return children;
}
