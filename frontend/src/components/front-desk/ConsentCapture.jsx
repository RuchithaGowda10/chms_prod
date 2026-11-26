/** components/front-desk/ConsentCapture.jsx — front desk takes a patient's consent without any paper.
 *  The desk screen shows a QR code (or sends a link) and waits while the patient answers on their own phone or on a tablet; if the hospital allows it,
 *  staff can instead enter the answers the patient gives aloud, and the patient confirms with a one-time code.
 *  `onDone` runs once consent is recorded (or already on file); `onSkip` only appears when the hospital lets front desk go on without it. */
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Check, CheckCircle2, Copy, ExternalLink, FileText, MessageSquare, Lock, RefreshCw, ShieldCheck, Smartphone, Tablet, UserRound } from "lucide-react";
import { Dialog } from "../common/Dialog";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import { useToast } from "../../hooks/useToast";
import DpdpRef from "../common/DpdpRef";
import "../../styles/consent-capture.css";

// the clause each fixed question rests on
const FIXED_REF = { care_records: ["5(1)", "6(1)"], emergency_qr: ["6(1)", "7(f)"], reminders: ["6(1)", "7(a)"], report_reading: "6(1)", network_link: "6(1)", medical_emergency: "7(f)" };

const unwrap = (res) => res?.data?.data ?? res?.data;

function Clock({ until }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = Math.max(0, Math.round((new Date(until).getTime() - now) / 1000));
  return <span>{left > 0 ? `Link open for ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "Link expired"}</span>;
}

/** The popup every state of this screen sits in. `footer` holds the buttons; the body scrolls and the buttons stay in view. */
function Frame({ patient, footer, onClose, children }) {
  return (
    <Dialog
      title="Patient consent" icon={ShieldCheck} size="md" onClose={onClose || (() => {})} footer={footer}
      subtitle={`${patient.full_name || "The patient"}${patient.uhid ? ` · ${patient.uhid}` : ""}. The patient reads and answers the form on a device; nothing is printed.`}
    >
      {children}
    </Dialog>
  );
}

export default function ConsentCapture({ patient, onDone, onSkip, onCancel }) {
  const { toastApiError, toastSuccess } = useToast();
  const patientId = patient.patient_id;
  const [info, setInfo] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [way, setWay] = useState("");                 // phone | tablet | assisted
  const [session, setSession] = useState(null);       // the link being waited on
  const [expired, setExpired] = useState(false);
  const [linkFailed, setLinkFailed] = useState(false);   // the link could not be made (for example the server was restarting): offer to try again
  const [recordId, setRecordId] = useState(null);
  const [busy, setBusy] = useState("");
  const [pdfUrl, setPdfUrl] = useState("");
  const poll = useRef(null);

  // assisted entry
  const [answers, setAnswers] = useState({});
  const [guardian, setGuardian] = useState({ name: "", relation: "" });
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [problems, setProblems] = useState([]);

  const load = useCallback(() => apiClient.get(API_ENDPOINTS.CONSENT.PATIENT(patientId)).then((res) => unwrap(res)), [patientId]);

  useEffect(() => {
    load().then((data) => {
      setInfo(data);
      const channels = data.rules.channels;
      setWay(channels.phone ? "phone" : channels.tablet ? "tablet" : channels.assisted ? "assisted" : "");
    }).catch((err) => { setLoadFailed(true); toastApiError(err, "Could not open the consent form."); });
  }, [load, toastApiError]);

  const stopPolling = () => { if (poll.current) { clearInterval(poll.current); poll.current = null; } };
  useEffect(() => stopPolling, []);

  // A link is made when the desk opens the phone or tablet tab, and watched until the patient finishes or it runs out.
  const makeLink = useCallback(async (channel, sendSms = false) => {
    stopPolling(); setSession(null); setExpired(false); setLinkFailed(false); setBusy("link");
    try {
      const data = unwrap(await apiClient.post(API_ENDPOINTS.CONSENT.SESSIONS(patientId), { channel, send_sms: sendSms }));
      setSession(data);
      if (sendSms) toastSuccess(data.sms_sent ? "The link was sent." : "The link could not be sent. Use the QR code instead.");
      poll.current = setInterval(async () => {
        try {
          const state = unwrap(await apiClient.get(API_ENDPOINTS.CONSENT.SESSION(data.session)));
          if (state.done) { stopPolling(); setRecordId(state.record_id); }
          else if (new Date(data.expires_at).getTime() < Date.now()) { stopPolling(); setExpired(true); }
        } catch { /* a missed poll is tried again on the next tick */ }
      }, 3000);
    } catch (err) { setLinkFailed(true); toastApiError(err, "Could not make the link."); } finally { setBusy(""); }
  }, [patientId, toastApiError, toastSuccess]);

  useEffect(() => {
    if (!info || recordId || (way !== "phone" && way !== "tablet")) return;
    if (info.complete && !info.outdated) return;
    makeLink(way);
  }, [way, info]);                 // eslint-disable-line react-hooks/exhaustive-deps

  async function openPdf(id) {
    try { setPdfUrl(unwrap(await apiClient.get(API_ENDPOINTS.CONSENT.RECORD_PDF(id)))?.file_data || ""); } catch (err) { toastApiError(err, "Could not open the form."); }
  }

  async function sendCode() {
    setBusy("code"); setProblems([]);
    try { setSentTo(unwrap(await apiClient.post(API_ENDPOINTS.CONSENT.ASSISTED_CODE(patientId), {}))?.sent_to || ""); }
    catch (err) { setProblems(err?.errors?.problems || [err?.message]); } finally { setBusy(""); }
  }

  async function submitAssisted() {
    setBusy("submit"); setProblems([]);
    try {
      const data = unwrap(await apiClient.post(API_ENDPOINTS.CONSENT.ASSISTED(patientId), {
        answers, code, given_by_name: guardian.name, given_by_relation: guardian.relation, form_version: info.form_version,
      }));
      setRecordId(data.record_id);
    } catch (err) { setProblems(err?.errors?.problems || [err?.message || "Could not save."]); } finally { setBusy(""); }
  }

  if (!info && loadFailed) {
    return (
      <Frame patient={patient} onClose={onCancel}
        footer={<><button type="button" className="btn-outline ad-btn" onClick={() => window.location.reload()}>Try again</button>{onSkip && <button type="button" className="btn-primary ad-btn" onClick={onSkip}>Continue</button>}</>}>
        <p className="cc-plain">The consent form could not be opened. The patient is registered, and consent will show as pending.</p>
      </Frame>
    );
  }
  if (!info) return <Frame patient={patient} onClose={onCancel}><p className="cc-plain">Opening the consent form…</p></Frame>;

  const rules = info.rules;
  const onFile = info.complete && !info.outdated;
  const noWay = !rules.channels.phone && !rules.channels.tablet && !rules.channels.assisted;

  // finished: just now, or already on file
  if (recordId || onFile) {
    const id = recordId || info.record?.id;
    return (
      <Frame patient={patient} onClose={() => onDone(true)}
        footer={<>
          {id && <button type="button" className="btn-outline ad-btn" onClick={() => openPdf(id)}><FileText size={15} aria-hidden="true" /> View signed form</button>}
          {!recordId && !noWay && <button type="button" className="btn-outline ad-btn" onClick={() => { setSession(null); setRecordId(null); setInfo({ ...info, complete: false }); }}>Take it again</button>}
          <button type="button" className="btn-primary ad-btn" onClick={() => onDone(true)}>Continue</button>
        </>}>
        <div className="cc-done">
          <CheckCircle2 size={46} aria-hidden="true" />
          <h3>{recordId ? "Consent recorded" : "Consent is already on file"}</h3>
          <p>{recordId ? "The signed form is saved in the patient's record." : `Answered on ${new Date(info.record.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} (form version ${info.record.form_version}).`}</p>
        </div>
        {pdfUrl && <iframe title="Signed consent form" src={pdfUrl} className="cc-pdf" />}
      </Frame>
    );
  }

  const consentQuestions = info.form.questions.filter((q) => q.ground === "consent");
  const infoQuestions = info.form.questions.filter((q) => q.ground !== "consent");
  const answered = consentQuestions.filter((q) => typeof answers[q.code] === "boolean").length;
  const guardianReady = !rules.needs_guardian || (guardian.name.trim() && guardian.relation.trim());
  const assistedReady = answered === consentQuestions.length && code.trim().length >= 6 && guardianReady;
  const labels = info.form.labels || {};

  const footer = (
    <>
      {rules.require_before_continue && <span className="ad-foot-note">Consent must be recorded before you go on.</span>}
      {!rules.require_before_continue && onSkip && <button type="button" className="btn-outline ad-btn" onClick={onSkip}>Take it later</button>}
      {onCancel && <button type="button" className="btn-outline ad-btn" onClick={onCancel}>Back to search</button>}
      {way === "assisted" && <button type="button" className="btn-primary ad-btn" disabled={!assistedReady || busy !== ""} onClick={submitAssisted}><Check size={15} aria-hidden="true" /> {busy === "submit" ? "Saving…" : "Record consent"}</button>}
    </>
  );

  const ways = [
    ["phone", Smartphone, "Patient's phone", "Scan a QR code"],
    ["tablet", Tablet, "Tablet", "Hand it over"],
    ["assisted", UserRound, "Enter for them", "Read it aloud"],
  ].filter(([key]) => rules.channels[key]);

  return (
    <Frame patient={patient} onClose={onCancel} footer={footer}>
      {info.outdated && <div className="cc-warn">The consent form has changed since this patient last answered. Please take it again.</div>}
      {noWay ? <p className="cc-plain">No way of taking consent is switched on. Ask your hospital admin to turn one on under Consent Form.</p> : (
        <>
          <div className="cc-ways" role="radiogroup" aria-label="How the patient answers">
            {ways.map(([key, Icon, name, caption]) => (
              <button key={key} type="button" role="radio" aria-checked={way === key} onClick={() => setWay(key)}>
                <Icon size={20} aria-hidden="true" /><b>{name}</b><small>{caption}</small>
              </button>
            ))}
          </div>

          {(way === "phone" || way === "tablet") && (
            <div className="cc-link">
              {busy === "link" ? <p className="cc-plain">Making the link…</p> : !session ? (
                <div>
                  <p className="cc-plain">{linkFailed ? "The link could not be made. This is usually a short break in the connection." : "Making the link…"}</p>
                  {linkFailed && <button type="button" className="btn-primary ad-btn" onClick={() => makeLink(way)}>Try again</button>}
                </div>
              ) : (
                <>
                  {!expired && <img src={session.qr_image} alt="QR code for the consent form" width={200} height={200} />}
                  <h3>{expired ? "The link has expired" : way === "phone" ? "Ask the patient to scan this with their phone camera" : "Open this on the tablet and hand it to the patient"}</h3>
                  <p>
                    {rules.needs_guardian ? "The patient is a child: a parent or guardian answers, and the code goes to their mobile. " : ""}
                    {!expired && <span className="cc-wait"><i aria-hidden="true" /> <Clock until={session.expires_at} /> · Waiting for the patient to finish</span>}
                  </p>
                  <div className="cc-link-actions">
                    <button type="button" className="btn-outline" onClick={() => { navigator.clipboard?.writeText(session.url); toastSuccess("Link copied."); }}><Copy size={14} aria-hidden="true" /> Copy link</button>
                    {way === "tablet" && <button type="button" className="btn-outline" onClick={() => window.open(session.url, "_blank", "noopener")}><ExternalLink size={14} aria-hidden="true" /> Open here</button>}
                    {way === "phone" && <button type="button" className="btn-outline" disabled={!rules.has_contact || busy !== ""} onClick={() => makeLink("phone", true)}><MessageSquare size={14} aria-hidden="true" /> Send the link</button>}
                    <button type="button" className="btn-outline" onClick={() => makeLink(way)}><RefreshCw size={14} aria-hidden="true" /> New link</button>
                  </div>
                </>
              )}
            </div>
          )}

          {way === "assisted" && (
            <div className="cc-assisted">
              <p className="cc-lead">Read each question to the patient and enter exactly what they say. They then confirm with a code sent to their mobile.</p>

              <div className="cc-progress" role="status" aria-live="polite">
                <span>{answered} of {consentQuestions.length} answered</span>
                <div><i style={{ width: `${consentQuestions.length ? (answered / consentQuestions.length) * 100 : 0}%` }} /></div>
              </div>

              <ol className="cc-questions">
                {consentQuestions.map((q, i) => (
                  <Fragment key={q.code}>
                  {(i === 0 || !!consentQuestions[i - 1].locked !== !!q.locked) && (
                    <li className="cc-group" aria-hidden="true" style={{ listStyle: "none", margin: "14px 0 6px", fontWeight: 700, fontSize: 13, color: q.locked ? "var(--color-primary)" : "var(--color-text-secondary)", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      {q.locked ? <><Lock size={14} /> Required by the DPDP Act: the same at every hospital <DpdpRef s={["5(1)", "6(1)"]} /></> : "This hospital's own questions"}
                    </li>
                  )}
                  <li className="cc-q" data-done={typeof answers[q.code] === "boolean" ? "true" : undefined}>
                    <span className="cc-q-num" aria-hidden="true">{typeof answers[q.code] === "boolean" ? <Check size={14} /> : i + 1}</span>
                    <div className="cc-q-body">
                      <p className="cc-q-text">{q.text}</p>
                      <div className="cc-q-row">
                        <div className="cc-yn" role="radiogroup" aria-label={q.text}>
                          {[[labels.yes || "Yes", true], [labels.no || "No", false]].map(([text, value]) => (
                            <button key={text} type="button" role="radio" aria-checked={answers[q.code] === value} onClick={() => setAnswers((a) => ({ ...a, [q.code]: value }))}>{text}</button>
                          ))}
                        </div>
                        <span className={`cc-tag${q.required ? " cc-tag--req" : ""}`}>{q.required ? (labels.tag_required || "Needed for care") : (labels.tag_optional || "Optional")}</span>
                        {q.locked && FIXED_REF[q.code] && <DpdpRef s={FIXED_REF[q.code]} />}
                      </div>
                      <details className="cc-more" open>
                        <summary>What this covers</summary>
                        <p><b>Information used:</b> {q.data}</p>
                        <p><b>Why:</b> {q.purpose}</p>
                        {q.service && <p><b>What it makes possible:</b> {q.service}</p>}
                      </details>
                    </div>
                  </li>
                  </Fragment>
                ))}
              </ol>

              {infoQuestions.length > 0 && (
                <details className="cc-info">
                  <summary>Also for information ({infoQuestions.length}): nothing to answer <DpdpRef s="7(f)" /></summary>
                  {infoQuestions.map((q) => <p key={q.code}>{q.text}</p>)}
                </details>
              )}

              {rules.needs_guardian && (
                <section className="cc-card">
                  <h4>Parent or guardian</h4>
                  <div className="cc-two">
                    <input className="form-input" aria-label="Guardian's full name" placeholder="Full name" value={guardian.name} onChange={(e) => setGuardian({ ...guardian, name: e.target.value })} />
                    <input className="form-input" aria-label="Relation to the patient" placeholder="Relation to the patient" value={guardian.relation} onChange={(e) => setGuardian({ ...guardian, relation: e.target.value })} />
                  </div>
                </section>
              )}

              <section className="cc-card">
                <h4>Confirm with a code</h4>
                <p>We send a 6-digit code to the patient's email, or to their mobile if there is no email on record. They read it out and you type it here.</p>
                <div className="cc-code">
                  <button type="button" className="btn-outline" disabled={busy !== "" || !rules.has_contact} onClick={sendCode}>{busy === "code" ? "Sending…" : sentTo ? "Send a new code" : "Send code"}</button>
                  <input className="form-input" inputMode="numeric" maxLength={6} placeholder="6-digit code" aria-label="The code the patient reads out" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
                  {sentTo && <span>Sent to {sentTo}</span>}
                </div>
              </section>

              {problems.length > 0 && <div role="alert" className="cc-error">{problems.map((p, i) => <div key={i}>{p}</div>)}</div>}
            </div>
          )}
        </>
      )}
    </Frame>
  );
}
