/** pages/public/ConsentPadPage.jsx — the consent form a patient answers, opened from the link or QR code front desk gives them (no sign-in: the link is the credential).
 *  On the patient's own phone they confirm with a one-time code; on the desk tablet they confirm by signing. */
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { CheckCircle2, ShieldCheck, TriangleAlert } from "lucide-react";
import { publicClient } from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";

const page   = { minHeight: "100vh", background: "var(--color-bg, #f4f7f6)", padding: "16px 14px 40px" };
const wrap   = { maxWidth: 640, margin: "0 auto" };
const card   = { background: "var(--color-surface, #fff)", border: "1px solid var(--color-border, #dde5e2)", borderRadius: 14, padding: 18, marginBottom: 14 };
const h2     = { fontSize: 13, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--color-primary-text, #0f766e)", margin: "0 0 10px" };
const small  = { fontSize: 13, color: "var(--color-text-muted, #5b6b66)", lineHeight: 1.55 };
const input  = { width: "100%", padding: "11px 12px", fontSize: 16, border: "1px solid var(--color-border, #cfd8d6)", borderRadius: 10, background: "var(--color-surface, #fff)", boxSizing: "border-box" };

function Message({ icon: Icon, tone, title, children }) {
  return (
    <div style={page}><div style={wrap}><div style={{ ...card, textAlign: "center", padding: 28, marginTop: 40 }}>
      <Icon size={38} color={tone} style={{ marginBottom: 10 }} />
      <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>{title}</h1>
      <p style={{ ...small, margin: 0 }}>{children}</p>
    </div></div></div>
  );
}

/** A box to draw in with a finger or a pen; reports the drawing as a PNG (or "" while it is empty). */
function SignatureBox({ onChange }) {
  const canvas = useRef(null);
  const drawing = useRef(false);
  const [inked, setInked] = useState(false);

  useEffect(() => {
    const c = canvas.current;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.clientWidth * ratio; c.height = c.clientHeight * ratio;
    const ctx = c.getContext("2d");
    ctx.scale(ratio, ratio); ctx.lineWidth = 2.2; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#111";
  }, []);

  const at = (e) => { const r = canvas.current.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  function down(e) { e.preventDefault(); canvas.current.setPointerCapture(e.pointerId); drawing.current = true; const ctx = canvas.current.getContext("2d"); ctx.beginPath(); ctx.moveTo(...at(e)); }
  function move(e) { if (!drawing.current) return; const ctx = canvas.current.getContext("2d"); ctx.lineTo(...at(e)); ctx.stroke(); }
  function up() {
    if (!drawing.current) return;
    drawing.current = false; setInked(true); onChange(canvas.current.toDataURL("image/png"));
  }
  function clear() {
    const c = canvas.current; c.getContext("2d").clearRect(0, 0, c.width, c.height); setInked(false); onChange("");
  }
  return (
    <div>
      <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        style={{ width: "100%", height: 160, border: "1.5px dashed var(--color-border, #aab8b4)", borderRadius: 10, background: "#fff", touchAction: "none", display: "block" }} aria-label="Signature box" />
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 6 }}>
        <span style={small}>{inked ? "Signed." : "Sign here with your finger."}</span>
        <button type="button" onClick={clear} style={{ border: "none", background: "none", color: "var(--color-primary-text, #0f766e)", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>Clear</button>
      </div>
    </div>
  );
}

export default function ConsentPadPage() {
  const { token } = useParams();
  const [state, setState] = useState({ loading: true, data: null, problem: null });
  const [answers, setAnswers] = useState({});
  const [guardian, setGuardian] = useState({ name: "", relation: "" });
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [wait, setWait] = useState(0);
  const [signature, setSignature] = useState("");
  const [busy, setBusy] = useState("");
  const [errors, setErrors] = useState([]);
  const [done, setDone] = useState(false);

  useEffect(() => {
    publicClient.get(API_ENDPOINTS.CONSENT_PAD.FORM(token))
      .then((res) => setState({ loading: false, data: (res.data?.data ?? res.data), problem: null }))
      .catch((err) => setState({ loading: false, data: null, problem: { code: err?.errors?.code, message: err?.message } }));
  }, [token]);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const fail = useCallback((err, fallback) => setErrors(err?.errors?.problems || [err?.message || fallback]), []);

  async function sendCode() {
    setBusy("code"); setErrors([]);
    try {
      const res = await publicClient.post(API_ENDPOINTS.CONSENT_PAD.CODE(token), {});
      setSentTo((res.data?.data ?? res.data)?.sent_to || ""); setWait(60);
    } catch (err) { fail(err, "We could not send the code."); } finally { setBusy(""); }
  }

  async function submit() {
    setBusy("submit"); setErrors([]);
    try {
      await publicClient.post(API_ENDPOINTS.CONSENT_PAD.SUBMIT(token), {
        answers, code, signature, given_by_name: guardian.name, given_by_relation: guardian.relation, form_version: state.data.form_version,
      });
      setDone(true);
    } catch (err) {
      fail(err, "We could not save your answers.");
      if (err?.errors?.code === "done") setDone(true);
      if (err?.errors?.code === "form_changed") window.location.reload();
    } finally { setBusy(""); }
  }

  if (state.loading) return <Message icon={ShieldCheck} tone="var(--color-primary, #0f766e)" title="One moment…">Opening your consent form.</Message>;
  if (state.problem) {
    const expired = state.problem.code === "expired";
    const finished = state.problem.code === "done";
    return <Message icon={finished ? CheckCircle2 : TriangleAlert} tone={finished ? "#166534" : "#b45309"} title={finished ? "Already completed" : expired ? "This link has expired" : "This link cannot be used"}>
      {state.problem.message}
    </Message>;
  }
  if (done) {
    const wording = state.data.form.labels || {};
    return <Message icon={CheckCircle2} tone="#166534" title={wording.done_title}>
      {wording.done_text}{state.data.channel === "tablet" ? " Please hand the tablet back." : ""}
    </Message>;
  }

  const { form, hospital_name: hospital, patient_first_name: first, needs_guardian: needsGuardian, signature_required: needsSignature, needs_code: needsCode } = state.data;
  const L = form.labels || {};              // the hospital's own wording for every heading, label and button
  const asking = form.questions.filter((q) => q.ground === "consent");
  const unanswered = asking.some((q) => typeof answers[q.code] !== "boolean");
  const guardianMissing = needsGuardian && !(guardian.name.trim() && guardian.relation.trim());
  const confirmMissing = needsCode ? code.trim().length < 6 : needsSignature && !signature;
  const ready = !unanswered && !guardianMissing && !confirmMissing;

  return (
    <div style={page}>
      <div style={wrap}>
        <div style={{ margin: "6px 2px 14px" }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--color-primary-text, #0f766e)" }}>{hospital}</div>
          <h1 style={{ fontSize: 22, margin: "2px 0 0" }}>{form.title}</h1>
          {first && <div style={{ ...small, marginTop: 4 }}>{needsGuardian ? `This form is for ${first}. A parent or guardian answers it.` : `Hello ${first}, please read this and answer each question.`}</div>}
        </div>

        <section style={card}>
          <h2 style={h2}>{L.notice_heading}</h2>
          {form.notice_paragraphs.map((p, i) => <p key={i} style={{ margin: "0 0 10px", fontSize: 15, lineHeight: 1.6 }}>{p}</p>)}
        </section>

        <section style={card}>
          <h2 style={h2}>{L.answers_heading}</h2>
          {form.questions.map((q) => (
            <div key={q.code} style={{ padding: "12px 0", borderTop: "1px solid var(--color-border, #e3eae8)" }}>
              <div style={{ fontSize: 15.5, fontWeight: 600, lineHeight: 1.5 }}>{q.text}</div>
              <dl style={{ margin: "8px 0 10px", fontSize: 13, color: "var(--color-text-secondary, #44524e)", lineHeight: 1.5 }}>
                <div><b>{L.data_label}: </b>{q.data}</div>
                <div><b>{L.purpose_label}: </b>{q.purpose}</div>
                <div><b>{L.service_label}: </b>{q.service}</div>
              </dl>
              {q.ground === "consent" ? (
                <div role="group" aria-label={q.text} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                  {[[L.yes, true], [L.no, false]].map(([text, value]) => {
                    const on = answers[q.code] === value;
                    return (
                      <button key={text} type="button" aria-pressed={on} onClick={() => setAnswers((a) => ({ ...a, [q.code]: value }))}
                        style={{ minWidth: 92, padding: "11px 18px", fontSize: 16, fontWeight: 700, borderRadius: 10, cursor: "pointer",
                          border: `2px solid ${on ? (value ? "#166534" : "#991b1b") : "var(--color-border, #cfd8d6)"}`,
                          background: on ? (value ? "#dcfce7" : "#fee2e2") : "var(--color-surface, #fff)", color: on ? (value ? "#166534" : "#991b1b") : "inherit" }}>{text}</button>
                    );
                  })}
                  <span style={{ ...small, fontSize: 12.5 }}>{q.required ? L.tag_required : L.tag_optional}</span>
                  {q.locked && <span style={{ ...small, fontSize: 12, fontWeight: 700, color: "#166534" }}>Required by the Digital Personal Data Protection Act, 2023</span>}
                </div>
              ) : <div style={{ ...small, fontStyle: "italic" }}>{L.info_hint}</div>}
            </div>
          ))}
        </section>

        {needsGuardian && (
          <section style={card}>
            <h2 style={h2}>{L.guardian_heading}</h2>
            <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 5 }}>{L.guardian_name_label}</label>
            <input style={{ ...input, marginBottom: 12 }} value={guardian.name} onChange={(e) => setGuardian({ ...guardian, name: e.target.value })} autoComplete="name" />
            <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 5 }}>{L.guardian_relation_label}</label>
            <input aria-label="Mother, father, legal guardian" style={input} value={guardian.relation} onChange={(e) => setGuardian({ ...guardian, relation: e.target.value })} placeholder="Mother, father, legal guardian…" />
          </section>
        )}

        <section style={card}>
          <h2 style={h2}>{L.rights_heading}</h2>
          {form.rights_paragraphs.map((p, i) => <p key={i} style={{ margin: "0 0 10px", fontSize: 14, lineHeight: 1.6 }}>{p}</p>)}
          {(form.grievance.name || form.grievance.email || form.grievance.phone) && (
            <p style={{ ...small, margin: 0 }}><b>{L.grievance_label}: </b>{[form.grievance.name, form.grievance.email, form.grievance.phone].filter(Boolean).join(" · ")}</p>
          )}
        </section>

        <section style={card}>
          <h2 style={h2}>{needsCode ? L.confirm_code_heading : L.confirm_signature_heading}</h2>
          {needsCode ? (
            <>
              <p style={{ ...small, margin: "0 0 10px" }}>
                {state.data.has_contact ? "We will send a 6-digit code to the email address on record (or the mobile number if there is no email) so we know it is you." : "There is no email address or mobile number on record. Please ask the front desk."}
              </p>
              <button type="button" className="btn-outline" disabled={busy !== "" || wait > 0 || !state.data.has_contact} onClick={sendCode} style={{ padding: "10px 16px", fontSize: 15 }}>
                {busy === "code" ? "Sending…" : wait > 0 ? `Send again in ${wait}s` : sentTo ? "Send a new code" : L.send_code_button}
              </button>
              {sentTo && <p style={{ ...small, margin: "10px 0 0" }}>A code was sent to {sentTo}.</p>}
              <input style={{ ...input, marginTop: 12, letterSpacing: "0.3em", textAlign: "center", fontSize: 20 }} inputMode="numeric" maxLength={6} placeholder="••••••"
                value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} aria-label="The 6-digit code" autoComplete="one-time-code" />
            </>
          ) : needsSignature ? <SignatureBox onChange={setSignature} />
            : <p style={{ ...small, margin: 0 }}>Press the button below to confirm your answers.</p>}
        </section>

        {errors.length > 0 && (
          <div role="alert" style={{ ...card, borderColor: "#fca5a5", background: "#fef2f2" }}>
            {errors.map((e, i) => <div key={i} style={{ fontSize: 14, color: "#991b1b", lineHeight: 1.5 }}>{e}</div>)}
          </div>
        )}

        <button type="button" onClick={submit} disabled={!ready || busy !== ""}
          style={{ width: "100%", padding: "15px 18px", fontSize: 17, fontWeight: 700, color: "#fff", border: "none", borderRadius: 12, cursor: ready ? "pointer" : "not-allowed",
            background: ready ? "var(--color-primary, #0f766e)" : "#9db3ae" }}>
          {busy === "submit" ? "Saving…" : L.submit_button}
        </button>
        {!ready && <p style={{ ...small, textAlign: "center", margin: "10px 0 0" }}>
          {unanswered ? "Please answer every question with Yes or No." : guardianMissing ? "Please enter the parent or guardian's name and relation." : needsCode ? "Please enter the 6-digit code." : "Please sign above."}
        </p>}
      </div>
    </div>
  );
}
