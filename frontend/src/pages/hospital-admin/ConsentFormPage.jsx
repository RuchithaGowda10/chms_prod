/** pages/hospital-admin/ConsentFormPage.jsx — the hospital's consent form: the notice, the questions, the rights text and the rules for taking it.
 *  Saving makes a new version; every answered form keeps the wording it was given under.
 *  One section is shown at a time (tabs), and the questions are a list that opens one question at a time, so the page stays calm. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Eye, ListChecks, Lock, Plus, Save, ScrollText, Smartphone, Tablet, Tags, Trash2, UserRound, X } from "lucide-react";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import apiClient     from "../../services/api.client";
import { useToast }  from "../../hooks/useToast";
import API_ENDPOINTS from "../../config/api.config";
import DpdpRef from "../../components/common/DpdpRef";

const NEW_QUESTION = () => ({ code: "", text: "", data: "", purpose: "", service: "", ground: "consent", required: false, enabled: true });

const WAYS = [
  { key: "phone",    Icon: Smartphone, name: "The patient's own phone",      text: "Front desk shows a QR code or sends a link. The patient answers on their phone and confirms with a one-time code." },
  { key: "tablet",   Icon: Tablet,     name: "A tablet at the front desk",   text: "The patient answers on a tablet and confirms by drawing their signature. No phone or code is needed." },
  { key: "assisted", Icon: UserRound,  name: "Front desk enters the answers", text: "Staff enter what the patient says aloud and the patient confirms with a code. Keep this off unless you need it, because staff type the answers." },
];

const TABS = [["wording", "Notice and rights", ScrollText], ["questions", "Questions", ListChecks], ["labels", "Labels and messages", Tags], ["ways", "How consent is taken", Smartphone], ["grievance", "Grievance officer", UserRound]];

// The labels are grouped on their tab; a label not listed here falls under "Messages".
const LABEL_GROUPS = [
  ["Headings", (k) => k.endsWith("_heading")],
  ["Field names", (k) => ["data_label", "purpose_label", "service_label", "grievance_label", "patient_label", "dob_label", "answered_by_label", "date_label", "guardian_name_label", "guardian_relation_label"].includes(k)],
  ["Answers and tags", (k) => ["yes", "no", "info_answer", "tag_required", "tag_optional", "tag_info", "info_hint"].includes(k)],
  ["Buttons", (k) => k.endsWith("_button")],
  ["Messages", () => true],
];

// ── small building blocks ──────────────────────────────────────────────────────────────────────
const S = {
  label: { display: "block", fontSize: 12.5, fontWeight: 600, color: "var(--color-text-secondary)", marginBottom: 6 },
  help:  { fontSize: 12.5, color: "var(--color-text-muted)", lineHeight: 1.6, margin: "6px 0 0" },
  panel: { background: "var(--color-surface, #fff)", border: "1px solid var(--color-border)", borderRadius: 14, padding: "26px 28px" },
  title: { margin: "0 0 4px", fontSize: 16, fontWeight: 650 },
  lead:  { margin: "0 0 22px", fontSize: 13.5, color: "var(--color-text-muted)", lineHeight: 1.6, maxWidth: 680 },
};

function Restore({ value, original, onRestore }) {
  if (original === undefined || value === original) return null;
  return <button type="button" onClick={onRestore} style={{ border: "none", background: "none", padding: 0, cursor: "pointer", fontSize: 12, fontWeight: 600, color: "var(--color-primary-text, var(--color-primary))" }}>Restore default</button>;
}

function Field({ name, help, children, style, restore }) {
  return (
    <div style={{ marginBottom: 22, ...style }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
        <label style={S.label}>{name}</label>
        {restore && <Restore {...restore} />}
      </div>
      {children}{help && <p style={S.help}>{help}</p>}
    </div>
  );
}

function Chip({ tone = "muted", children }) {
  const tones = {
    muted: ["var(--color-surface-2, #eef2f1)", "var(--color-text-secondary)"], green: ["#dcfce7", "#166534"],
    amber: ["#fef3c7", "#92400e"], blue: ["#e0e7ff", "#3730a3"],
  };
  const [bg, fg] = tones[tone];
  return <span style={{ background: bg, color: fg, fontSize: 11.5, fontWeight: 600, padding: "2px 9px", borderRadius: 999, whiteSpace: "nowrap" }}>{children}</span>;
}

function Toggle({ checked, onChange, disabled, label }) {
  return (
    <label style={{ display: "inline-flex", alignItems: "center", gap: 9, cursor: disabled ? "not-allowed" : "pointer", fontSize: 13.5, opacity: disabled ? 0.5 : 1 }}>
      <span role="switch" aria-checked={checked} aria-label={label} tabIndex={0}
        onClick={() => !disabled && onChange(!checked)} onKeyDown={(e) => { if (!disabled && (e.key === " " || e.key === "Enter")) { e.preventDefault(); onChange(!checked); } }}
        style={{ width: 38, height: 22, borderRadius: 999, background: checked ? "var(--color-primary)" : "var(--color-border-strong, #c3cfcc)", position: "relative", transition: "background .15s", flexShrink: 0 }}>
        <span style={{ position: "absolute", top: 3, left: checked ? 19 : 3, width: 16, height: 16, borderRadius: "50%", background: "#fff", transition: "left .15s" }} />
      </span>
      {label}
    </label>
  );
}

function Preview({ url, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 700, background: "rgba(15,23,20,0.55)", display: "grid", placeItems: "center", padding: 16 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Consent form preview" style={{ width: "100%", maxWidth: 860, height: "calc(100vh - 40px)", background: "var(--color-surface)", borderRadius: 16, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 20px", borderBottom: "1px solid var(--color-border)" }}>
          <div><div style={{ fontWeight: 650, fontSize: 15 }}>Consent form preview</div><div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>Printed with sample answers, not a real patient.</div></div>
          <button onClick={onClose} aria-label="Close" style={{ border: "none", background: "transparent", cursor: "pointer" }}><X size={20} /></button>
        </div>
        <iframe title="Consent form preview" src={url} style={{ flex: 1, border: "none", width: "100%" }} />
      </div>
    </div>
  );
}

// ── the questions ──────────────────────────────────────────────────────────────────────────────
function LockedQuestion({ q, index }) {
  const kind = q.ground !== "consent" ? ["blue", "For information"] : q.required ? ["amber", "Needed for care"] : ["green", "Optional"];
  const app = { reminders: "Also a switch in the patient app", report_reading: "Also a switch in the patient app", emergency_qr: "Also a switch in the patient app" }[q.code];
  return (
    <div style={{ border: "1px solid var(--color-border)", borderRadius: 12, marginBottom: 10, background: "var(--color-bg)", padding: "13px 16px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <Lock size={16} color="var(--color-text-muted)" aria-hidden="true" />
        <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--color-text-muted)", width: 22 }}>{index + 1}</span>
        <span style={{ flex: 1, fontSize: 14, lineHeight: 1.45 }}>{q.text}</span>
        <Chip tone={kind[0]}>{kind[1]}</Chip>
      </div>
      <div style={{ margin: "8px 0 0 50px", fontSize: 12.5, color: "var(--color-text-secondary)", lineHeight: 1.6 }}>
        <div><b>Data:</b> {q.data}</div>
        <div><b>Purpose:</b> {q.purpose}</div>
        <div><b>Makes possible:</b> {q.service}{app ? <span style={{ marginLeft: 8, color: "var(--color-primary)", fontWeight: 600 }}>{app}</span> : null}</div>
      </div>
    </div>
  );
}

function QuestionRow({ q, index, first, last, open, onToggle, onChange, onMove, onRemove }) {
  const kind = q.ground !== "consent" ? ["blue", "For information"] : q.required ? ["amber", "Needed for care"] : ["green", "Optional"];
  return (
    <div style={{ border: `1px solid ${open ? "var(--color-primary)" : "var(--color-border)"}`, borderRadius: 12, marginBottom: 10, background: "var(--color-surface, #fff)", overflow: "hidden", opacity: q.enabled ? 1 : 0.7 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "13px 16px", cursor: "pointer" }} onClick={onToggle}>
        {open ? <ChevronDown size={17} color="var(--color-text-muted)" /> : <ChevronRight size={17} color="var(--color-text-muted)" />}
        <span style={{ fontSize: 12.5, fontWeight: 700, color: "var(--color-text-muted)", width: 22 }}>{index + 1}</span>
        <span style={{ flex: 1, fontSize: 14, lineHeight: 1.45, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: q.text ? "inherit" : "var(--color-text-muted)" }}>
          {q.text || "New question: write what the patient agrees to"}
        </span>
        <Chip tone={kind[0]}>{kind[1]}</Chip>
        {!q.enabled && <Chip>Hidden</Chip>}
      </div>

      {open && (
        <div style={{ padding: "6px 20px 20px 51px", borderTop: "1px solid var(--color-border)" }}>
          <div style={{ height: 14 }} />
          <Field name="What the patient agrees to"><textarea aria-label="I agree that" className="form-input" rows={2} value={q.text} onChange={(e) => onChange({ text: e.target.value })} placeholder="I agree that…" /></Field>
          <Field name="Personal data it covers"><textarea className="form-input" rows={2} value={q.data} onChange={(e) => onChange({ data: e.target.value })} /></Field>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 20 }}>
            <Field name="Purpose"><textarea className="form-input" rows={2} value={q.purpose} onChange={(e) => onChange({ purpose: e.target.value })} /></Field>
            <Field name="What it makes possible"><textarea className="form-input" rows={2} value={q.service} onChange={(e) => onChange({ service: e.target.value })} /></Field>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 20 }}>
            <Field name="Kind" style={{ marginBottom: 14 }}>
              <select className="form-input" value={q.ground} onChange={(e) => onChange({ ground: e.target.value, required: e.target.value === "consent" ? q.required : false })}>
                <option value="consent">Asks for consent (Yes or No)</option>
                <option value="legitimate_use">Shown for information only</option>
              </select>
            </Field>
            <Field name="Short name" help="Letters, digits and _ only. It names this question in records." style={{ marginBottom: 14 }}>
              <input className="form-input" value={q.code} onChange={(e) => onChange({ code: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "") })} placeholder="e.g. reminders" />
            </Field>
          </div>
          <div style={{ display: "flex", gap: 28, flexWrap: "wrap", alignItems: "center", margin: "4px 0 16px" }}>
            <Toggle checked={q.required} disabled={q.ground !== "consent"} onChange={(v) => onChange({ required: v })} label="Needed to give care" />
            <Toggle checked={q.enabled} onChange={(v) => onChange({ enabled: v })} label="Shown to patients" />
          </div>
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", borderTop: "1px solid var(--color-border)", paddingTop: 14 }}>
            <button className="btn-outline" onClick={() => onMove(-1)} disabled={first ?? index === 0} style={{ padding: "6px 10px", display: "inline-flex", gap: 5, alignItems: "center", fontSize: 12.5 }}><ArrowUp size={14} /> Up</button>
            <button className="btn-outline" onClick={() => onMove(1)} disabled={last} style={{ padding: "6px 10px", display: "inline-flex", gap: 5, alignItems: "center", fontSize: 12.5 }}><ArrowDown size={14} /> Down</button>
            <button className="btn-outline" onClick={onRemove} style={{ padding: "6px 10px", display: "inline-flex", gap: 5, alignItems: "center", fontSize: 12.5, color: "var(--color-error)" }}><Trash2 size={14} /> Remove</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** The tab (and question) a server complaint is about, so a failed save takes the admin to what must be fixed. */
function whereIs(problems) {
  const first = (problems && problems[0]) || "";
  const question = first.match(/^Question (\d+)/);
  if (question) return { tab: "questions", open: Number(question[1]) - 1 };
  if (/grievance/i.test(first)) return { tab: "grievance" };
  if (/age of majority|link must stay|way of taking|at least one question|switch on at least/i.test(first)) return { tab: /question/i.test(first) ? "questions" : "ways" };
  if (/^The wording for/i.test(first)) return { tab: "labels" };
  if (/title|notice|rights/i.test(first)) return { tab: "wording" };
  return null;
}

// ── the page ───────────────────────────────────────────────────────────────────────────────────
export default function ConsentFormPage() {
  const { toastApiError, toastSuccess } = useToast();
  const [form, setForm] = useState(null);          // the editable config
  const [saved, setSaved] = useState(null);        // the config as saved, to tell whether anything changed
  const [version, setVersion] = useState(null);
  const [versions, setVersions] = useState(0);
  const [defaults, setDefaults] = useState(null);  // the built-in wording, for "Restore default"
  const [labelHelp, setLabelHelp] = useState([]);  // what each label is, and its longest length
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [tab, setTab] = useState("wording");
  const [openQuestion, setOpenQuestion] = useState(null);

  const take = useCallback((body) => {
    setForm(body.config); setSaved(JSON.stringify(body.config)); setVersion(body.version); setVersions((body.versions || []).length);
    if (body.defaults) setDefaults(body.defaults);
    if (body.label_help) setLabelHelp(body.label_help);
  }, []);

  useEffect(() => {
    apiClient.get(API_ENDPOINTS.ORG.CONSENT_FORM)
      .then((res) => take(res.data?.data ?? res.data))
      .catch((err) => toastApiError(err, "Could not load the consent form."));
  }, [take, toastApiError]);

  const dirty = useMemo(() => form !== null && JSON.stringify(form) !== saved, [form, saved]);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setQuestion = (i, patch) => setForm((f) => ({ ...f, questions: f.questions.map((q, n) => (n === i ? { ...q, ...patch } : q)) }));
  const move = (i, by) => {
    setForm((f) => {
      const list = [...f.questions]; const j = i + by;
      if (j < 0 || j >= list.length) return f;
      [list[i], list[j]] = [list[j], list[i]];
      return { ...f, questions: list };
    });
    setOpenQuestion((o) => (o === i ? i + by : o));
  };
  const addQuestion = () => { setForm((f) => ({ ...f, questions: [...f.questions, NEW_QUESTION()] })); setOpenQuestion(form.questions.length); };
  const removeQuestion = (i) => { setForm((f) => ({ ...f, questions: f.questions.filter((_, n) => n !== i) })); setOpenQuestion(null); };

  const showProblems = (list) => {
    setProblems(list);
    const where = whereIs(list);
    if (where) { setTab(where.tab); if (where.open !== undefined) setOpenQuestion(where.open); }
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  async function save() {
    setBusy("save"); setProblems([]);
    try {
      const res = await apiClient.put(API_ENDPOINTS.ORG.CONSENT_FORM, form);
      take(res.data?.data ?? res.data);
      toastSuccess(res.data?.message || "Saved.");
    } catch (err) {
      showProblems(err?.errors?.problems || [err?.message || "Could not save the form."]);
    } finally { setBusy(""); }
  }

  async function preview() {
    setBusy("preview"); setProblems([]);
    try {
      const res = await apiClient.post(API_ENDPOINTS.ORG.CONSENT_FORM_PREVIEW, { config: form });
      setPreviewUrl((res.data?.data ?? res.data)?.file_data || "");
    } catch (err) {
      showProblems(err?.errors?.problems || [err?.message || "Could not make the preview."]);
    } finally { setBusy(""); }
  }

  if (!form) {
    return <AppShell><PageShell title="Patient consent form"><div className="card" style={{ padding: 30, textAlign: "center", color: "var(--color-text-muted)" }}>Loading…</div></PageShell></AppShell>;
  }

  const shown = form.questions.filter((q) => q.enabled).length;
  const count = (key) => (key === "questions" ? ` (${form.questions.length})` : "");

  return (
    <AppShell>
      <PageShell
        title="Patient consent form"
        description="The questions a patient answers to give consent when they register: which are shown, and which are needed to give care."
        action={(
          <div style={{ display: "flex", gap: 10 }}>
            <button className="btn-outline" onClick={preview} disabled={busy !== ""} style={{ display: "inline-flex", alignItems: "center", gap: 7 }}><Eye size={15} /> {busy === "preview" ? "Printing…" : "Preview"}</button>
            <button className="btn-primary" onClick={save} disabled={busy !== "" || !dirty} style={{ display: "inline-flex", alignItems: "center", gap: 7 }}><Save size={15} /> {busy === "save" ? "Saving…" : "Save"}</button>
          </div>
        )}
      >
        <div style={{ width: "100%" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", margin: "0 0 6px" }}>
            <Chip tone="green">Version {version}</Chip>
            <Chip>{shown} of {form.questions.length} questions shown</Chip>
            {versions > 1 && <Chip>{versions} versions saved</Chip>}
            {dirty && <Chip tone="amber">Unsaved changes</Chip>}
          </div>
          <p style={{ ...S.lead, margin: "8px 0 20px" }}>
            Every new patient answers this form at registration, as the Digital Personal Data Protection Act, 2023 requires (notice: section 5(1); consent: section 6(1); proof that it was given: section 6(10)). Saving a change makes a new version; forms already answered keep the wording they were given under.
          </p>

          {problems.length > 0 && (
            <div role="alert" style={{ padding: "14px 18px", marginBottom: 20, borderRadius: 12, border: "1px solid var(--color-error)", background: "var(--color-error-light, #fdecea)" }}>
              <strong style={{ fontSize: 13.5 }}>The form was not saved. Please fix:</strong>
              <ul style={{ margin: "8px 0 0", paddingLeft: 20, fontSize: 13.5, lineHeight: 1.7 }}>{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
            </div>
          )}

          <div className="app-tabs" role="tablist" aria-label="Consent form sections">
            {TABS.map(([key, name, Icon]) => (
              <button key={key} type="button" role="tab" className="app-tab" aria-selected={tab === key} onClick={() => setTab(key)}>
                <Icon size={15} aria-hidden="true" />{name}{count(key)}
              </button>
            ))}
          </div>

          {tab === "wording" && (
            <section style={S.panel}>
              <h3 style={S.title}>Notice and rights</h3>
              <p style={S.lead}>Write in plain language. Use <code>{"{hospital_name}"}</code> where the hospital's name should appear. Leave a blank line between paragraphs.</p>
              <Field name="Title" restore={{ value: form.title, original: defaults?.title, onRestore: () => set({ title: defaults.title }) }}><input className="form-input" value={form.title} onChange={(e) => set({ title: e.target.value })} /></Field>
              <Field name="Notice" restore={{ value: form.notice, original: defaults?.notice, onRestore: () => set({ notice: defaults.notice }) }} help="Read before the questions. Say what data you collect and why, and that some records must be kept by law.">
                <textarea className="form-input" rows={9} value={form.notice} onChange={(e) => set({ notice: e.target.value })} style={{ lineHeight: 1.6 }} />
              </Field>
              <Field name="Your rights" restore={{ value: form.rights, original: defaults?.rights, onRestore: () => set({ rights: defaults.rights }) }} help="How to withdraw consent, how to ask to see, correct or erase data, and how to complain. Withdrawing must be as easy as giving consent." style={{ marginBottom: 0 }}>
                <textarea className="form-input" rows={9} value={form.rights} onChange={(e) => set({ rights: e.target.value })} style={{ lineHeight: 1.6 }} />
              </Field>
            </section>
          )}

          {tab === "questions" && (
            <section>
              <p style={S.lead}>
                Every consent form carries the questions the Digital Personal Data Protection Act, 2023 asks for. Those are fixed, so every hospital asks them the same way.
                You can add questions of your own below them. Nothing is ticked in advance, and an optional question never stops a patient from being treated.
              </p>
              <h3 style={{ ...S.title, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", margin: "4px 0 10px" }}>Fixed questions <DpdpRef s={["5(1)", "6(1)"]} /></h3>
              {form.questions.map((q, i) => (q.locked ? <LockedQuestion key={q.code} q={q} index={i} /> : null))}
              <h3 style={{ ...S.title, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", margin: "22px 0 10px" }}>Your own questions <Chip>{form.questions.filter((q) => !q.locked).length}</Chip></h3>
              {form.questions.every((q) => q.locked) && <p style={{ ...S.lead, marginTop: 0 }}>You have not added any questions of your own.</p>}
              {form.questions.map((q, i) => (q.locked ? null : (
                <QuestionRow key={i} q={q} index={i} first={i === form.questions.findIndex((x) => !x.locked)} last={i === form.questions.length - 1} open={openQuestion === i}
                  onToggle={() => setOpenQuestion(openQuestion === i ? null : i)} onChange={(patch) => setQuestion(i, patch)}
                  onMove={(by) => move(i, by)} onRemove={() => removeQuestion(i)} />
              )))}
              <button className="btn-outline" onClick={addQuestion} style={{ display: "inline-flex", alignItems: "center", gap: 7, marginTop: 6 }}><Plus size={15} /> Add a question</button>
            </section>
          )}

          {tab === "labels" && (
            <section style={S.panel}>
              <h3 style={S.title}>Labels and messages</h3>
              <p style={S.lead}>
                Every fixed phrase patients see: the headings, buttons, field names, the printed form's rows and the sentences that say how a form was confirmed. Change
                any of them. Where the wording shows <code>{"{mobile}"}</code>, <code>{"{staff}"}</code>, <code>{"{hospital_name}"}</code> or <code>{"{link}"}</code>, keep it:
                it is filled in when the form is used.
              </p>
              {(() => {
                const taken = new Set();
                return LABEL_GROUPS.map(([group, test]) => {
                  const items = labelHelp.filter((h) => !taken.has(h.key) && test(h.key));
                  items.forEach((h) => taken.add(h.key));
                  if (!items.length) return null;
                  return (
                    <div key={group} style={{ marginBottom: 14 }}>
                      <h4 style={{ margin: "0 0 14px", fontSize: 13, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--color-text-muted)" }}>{group}</h4>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: "4px 24px" }}>
                        {items.map((h) => {
                          const value = form.labels?.[h.key] ?? "";
                          const long = h.max > 120;
                          return (
                            <Field key={h.key} name={h.what} style={{ marginBottom: 18, gridColumn: long ? "1 / -1" : undefined }}
                              restore={{ value, original: defaults?.labels?.[h.key], onRestore: () => set({ labels: { ...form.labels, [h.key]: defaults.labels[h.key] } }) }}>
                              {long
                                ? <textarea className="form-input" rows={2} maxLength={h.max} value={value} onChange={(e) => set({ labels: { ...form.labels, [h.key]: e.target.value } })} />
                                : <input className="form-input" maxLength={h.max} value={value} onChange={(e) => set({ labels: { ...form.labels, [h.key]: e.target.value } })} />}
                            </Field>
                          );
                        })}
                      </div>
                    </div>
                  );
                });
              })()}
            </section>
          )}

          {tab === "ways" && (
            <section style={S.panel}>
              <h3 style={S.title}>How consent is taken</h3>
              <p style={S.lead}>Choose the ways front desk may take consent. At least one must be on.</p>
              <div style={{ display: "grid", gap: 12, marginBottom: 28 }}>
                {WAYS.map(({ key, Icon, name, text }) => {
                  const on = !!form.channels[key];
                  return (
                    <div key={key} style={{ display: "flex", gap: 16, alignItems: "center", padding: "16px 18px", borderRadius: 12, border: `1px solid ${on ? "var(--color-primary)" : "var(--color-border)"}`,
                      background: on ? "var(--color-primary-light, #eef8f5)" : "transparent" }}>
                      <Icon size={22} color={on ? "var(--color-primary)" : "var(--color-text-muted)"} style={{ flexShrink: 0 }} />
                      <div style={{ flex: 1 }}>
                        <div style={{ fontWeight: 650, fontSize: 14 }}>{name}</div>
                        <div style={{ ...S.help, margin: "3px 0 0" }}>{text}</div>
                      </div>
                      <Toggle checked={on} onChange={(v) => set({ channels: { ...form.channels, [key]: v } })} label={on ? "On" : "Off"} />
                    </div>
                  );
                })}
              </div>

              <h3 style={{ ...S.title, fontSize: 14.5 }}>Rules</h3>
              <div style={{ display: "grid", gap: 4, margin: "12px 0 22px" }}>
                <div style={{ padding: "10px 0" }}><Toggle checked={form.signature_required} onChange={(v) => set({ signature_required: v })} label="The tablet needs a drawn signature" /></div>
                <div style={{ padding: "10px 0" }}><Toggle checked={form.require_before_continue} onChange={(v) => set({ require_before_continue: v })} label="Front desk must record consent before going on" />
                  <p style={{ ...S.help, margin: "6px 0 0 47px" }}>If off, front desk may take it later and the patient shows as "consent pending".</p></div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 24 }}>
                <Field name="Age of majority" help="A patient younger than this is answered for by a parent or guardian." style={{ marginBottom: 0 }}>
                  <input className="form-input" type="number" min={1} max={25} value={form.age_of_majority} onChange={(e) => set({ age_of_majority: e.target.value })} />
                </Field>
                <Field name="Link stays open (minutes)" help="A consent link stops working after this long." style={{ marginBottom: 0 }}>
                  <input className="form-input" type="number" min={5} max={60} value={form.session_minutes} onChange={(e) => set({ session_minutes: e.target.value })} />
                </Field>
              </div>
            </section>
          )}

          {tab === "grievance" && (
            <section style={S.panel}>
              <h3 style={S.title}>Grievance officer</h3>
              <p style={S.lead}>The person patients complain to. Give an email, a phone number, or both. It is printed on every signed form.</p>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 24 }}>
                {[["name", "Name"], ["email", "Email"], ["phone", "Phone"]].map(([k, name]) => (
                  <Field key={k} name={name} style={{ marginBottom: 0 }}>
                    <input className="form-input" value={form.grievance[k]} onChange={(e) => set({ grievance: { ...form.grievance, [k]: e.target.value } })} />
                  </Field>
                ))}
              </div>
            </section>
          )}

          <p style={{ ...S.help, margin: "24px 2px 32px", maxWidth: 680 }}>
            The wording here is yours. The starting text is only a draft, so have your own legal adviser check it. The printed copy of each answered form uses the
            Consent form template (see Document Templates).
          </p>
        </div>
      </PageShell>
      {previewUrl && <Preview url={previewUrl} onClose={() => setPreviewUrl("")} />}
    </AppShell>
  );
}
