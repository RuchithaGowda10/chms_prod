/** pages/hospital-admin/DocumentTemplatesPage.jsx — the HTML templates the hospital's documents are printed from.
 *  Every document is one row on the left with its status; the one picked opens on the right with what to do with it, its variables and a preview. */
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import apiClient     from "../../services/api.client";
import { useToast }  from "../../hooks/useToast";
import API_ENDPOINTS from "../../config/api.config";
import { downloadFile } from "../../utils/fileViewer";
import { BarChart3, Check, Copy, Download, Eye, EyeOff, FileText, Pill, PenLine, Power, Receipt, RotateCcw, Search, ShieldCheck, Stethoscope, Upload } from "lucide-react";
import "../../styles/document-templates.css";

const ICONS = { prescription: Pill, consultation_note: Stethoscope, invoice: Receipt, consent_form: ShieldCheck, report: BarChart3, handwritten_pages: PenLine };

function formatDate(value) {
  if (!value) return "";
  return new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

const statusOf = (item) => (item.source === "custom" ? { key: "custom", label: "Your template" } : item.has_custom && item.is_active === false ? { key: "off", label: "Switched off" } : { key: "default", label: "Default" });

function ConfirmRevert({ label, busy, onCancel, onConfirm }) {
  return (
    <div className="dt-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div role="alertdialog" aria-modal="true" aria-label="Go back to the default" className="dt-dialog">
        <h3>Go back to the default {label.toLowerCase()}?</h3>
        <p>Your uploaded template is deleted. New documents use the built-in design. Documents already made are not changed.</p>
        <div className="dt-dialog-actions">
          <button className="btn-outline" onClick={onCancel}>Keep my template</button>
          <button className="dt-danger" onClick={onConfirm} disabled={busy}>{busy ? "Working…" : "Use the default"}</button>
        </div>
      </div>
    </div>
  );
}

function Variables({ item }) {
  const [q, setQ] = useState("");
  const [copied, setCopied] = useState("");
  const shown = useMemo(() => item.variables.filter((v) => `${v.name} ${v.description}`.toLowerCase().includes(q.trim().toLowerCase())), [item.variables, q]);
  async function copy(name) {
    try { await navigator.clipboard.writeText(`{{ ${name} }}`); setCopied(name); setTimeout(() => setCopied(""), 1400); } catch { /* the name is still shown to copy by hand */ }
  }
  return (
    <section className="dt-panel" aria-label="Variables">
      <div className="dt-panel-head">
        <div>
          <h3>Variables you can use <span className="dt-count">{item.variables.length}</span></h3>
          <p>Write one in your HTML like <code>{"{{ patient.name }}"}</code>. For a list, use <code>{"{% for item in items %} … {% endfor %}"}</code>. Only embedded images work: no outside links or files.</p>
        </div>
        {item.variables.length > 8 && (
          <label className="dt-search"><Search size={14} aria-hidden="true" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a variable" aria-label="Find a variable" /></label>
        )}
      </div>
      <div className="dt-vars">
        {shown.length === 0 && <div className="dt-none">No variable matches “{q}”.</div>}
        {shown.map((v) => (
          <div key={v.name} className="dt-var">
            <button type="button" className="dt-var-name" onClick={() => copy(v.name)} title="Copy it, ready to paste into your template">
              <code>{v.name}</code>{copied === v.name ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
            </button>
            <span>{v.description}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function Detail({ item, onChanged }) {
  const { toastSuccess, toastApiError, toastError } = useToast();
  const fileRef = useRef(null);
  const [busy, setBusy] = useState("");
  const [confirmRevert, setConfirmRevert] = useState(false);
  const [preview, setPreview] = useState("");
  const status = statusOf(item);
  const off = status.key === "off";
  const Icon = ICONS[item.document_type] || FileText;

  useEffect(() => { setPreview(""); }, [item.document_type]);

  async function run(key, fn) {
    setBusy(key);
    try { await fn(); } catch (err) { toastApiError(err, "That did not work."); } finally { setBusy(""); }
  }
  const showPreview = () => run("preview", async () => {
    const { data } = await apiClient.post(API_ENDPOINTS.ORG.DOCUMENT_TEMPLATE_PREVIEW(item.document_type), {});
    setPreview(data.data.file_data);
  });
  const download = () => run("download", async () => {
    const { data } = await apiClient.get(API_ENDPOINTS.ORG.DOCUMENT_TEMPLATE(item.document_type));
    downloadFile(data.data.download_url, `${item.document_type}.html`);
  });
  const downloadDefault = () => run("default", async () => {
    const { data } = await apiClient.get(API_ENDPOINTS.ORG.DOCUMENT_TEMPLATE_DEFAULT(item.document_type));
    downloadFile(data.data.download_url, data.data.file_name);
  });
  function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!/\.html?$/i.test(file.name)) { toastError("Choose an .html file."); return; }
    if (file.size > item.max_size_kb * 1024) { toastError(`The file is larger than ${item.max_size_kb} KB.`); return; }
    run("upload", async () => {
      const form = new FormData();
      form.append("file", file);
      // apiClient defaults to JSON; multipart makes axios send the file with its boundary
      await apiClient.put(API_ENDPOINTS.ORG.DOCUMENT_TEMPLATE(item.document_type), form, { headers: { "Content-Type": "multipart/form-data" } });
      toastSuccess("Template saved. New documents use it.");
      setPreview("");
      onChanged();
    });
  }
  const toggle = () => run("toggle", async () => {
    await apiClient.patch(API_ENDPOINTS.ORG.DOCUMENT_TEMPLATE(item.document_type), { is_active: off });
    toastSuccess(off ? "Your template is on again." : "Switched to the default template.");
    onChanged();
  });
  const revert = () => run("revert", async () => {
    await apiClient.delete(API_ENDPOINTS.ORG.DOCUMENT_TEMPLATE(item.document_type));
    toastSuccess("Back to the default template.");
    setConfirmRevert(false);
    setPreview("");
    onChanged();
  });

  return (
    <div className="dt-detail">
      <section className="dt-panel dt-hero">
        <span className="dt-icon dt-icon--lg"><Icon size={24} aria-hidden="true" /></span>
        <div className="dt-hero-text">
          <div className="dt-hero-top">
            <h2>{item.label}</h2>
            <span className={`dt-badge dt-badge--${status.key}`}>{status.label}</span>
          </div>
          <p>{item.help}</p>
          <div className={`dt-status dt-status--${status.key}`}>
            {status.key === "custom" && <>Using <strong>{item.name}</strong>, updated {formatDate(item.updated_at)}.</>}
            {status.key === "off" && <>Your template <strong>{item.name}</strong> is saved but switched off, so the default design is in use.</>}
            {status.key === "default" && <>Using the built-in design. Want your own letterhead and layout? Follow the three steps below.</>}
          </div>
        </div>
      </section>

      {!item.has_custom && (
        <ol className="dt-steps" aria-label="How to use your own template">
          <li><span>1</span><div><b>Download</b><small>Get the built-in design as an HTML file.</small></div></li>
          <li><span>2</span><div><b>Change it</b><small>Add your letterhead and layout in any editor.</small></div></li>
          <li><span>3</span><div><b>Upload</b><small>New documents use it straight away.</small></div></li>
        </ol>
      )}

      <section className="dt-panel" aria-label="Actions">
        <div className="dt-actions">
          <div className="dt-actions-group">
            <button className="btn-primary dt-btn" disabled={!!busy} onClick={() => fileRef.current?.click()}><Upload size={15} aria-hidden="true" /> {item.has_custom ? "Upload a new file" : "Upload HTML"}</button>
            <input ref={fileRef} type="file" accept=".html,.htm,text/html" onChange={upload} className="dt-file" aria-label={`Upload a ${item.label} template`} />
            <button className="btn-outline dt-btn" disabled={!!busy} onClick={preview ? () => setPreview("") : showPreview}>
              {preview ? <><EyeOff size={15} aria-hidden="true" /> Hide preview</> : <><Eye size={15} aria-hidden="true" /> {busy === "preview" ? "Printing…" : "Preview"}</>}
            </button>
          </div>
          <div className="dt-actions-group">
            {item.has_custom && <button className="btn-outline dt-btn" disabled={!!busy} onClick={download}><Download size={15} aria-hidden="true" /> Download mine</button>}
            <button className="btn-outline dt-btn" disabled={!!busy} onClick={downloadDefault}><Download size={15} aria-hidden="true" /> Download default</button>
          </div>
          {item.has_custom && (
            <div className="dt-actions-group">
              <button className="btn-outline dt-btn" disabled={!!busy} onClick={toggle}><Power size={15} aria-hidden="true" /> {off ? "Switch mine on" : "Switch mine off"}</button>
              <button className="btn-outline dt-btn dt-btn--danger" disabled={!!busy} onClick={() => setConfirmRevert(true)}><RotateCcw size={15} aria-hidden="true" /> Use default</button>
            </div>
          )}
        </div>
      </section>

      {preview && (
        <section className="dt-panel dt-preview" aria-label="Preview">
          <div className="dt-panel-head"><div><h3>Preview</h3><p>Printed with sample data, not a real patient.</p></div></div>
          <iframe title={`${item.label} preview`} src={preview} />
        </section>
      )}

      <Variables item={item} />
      {confirmRevert && <ConfirmRevert label={item.label} busy={busy === "revert"} onCancel={() => setConfirmRevert(false)} onConfirm={revert} />}
    </div>
  );
}

export default function DocumentTemplatesPage() {
  const { toastApiError } = useToast();
  const [items, setItems] = useState(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState("");

  const load = useCallback(() => {
    apiClient.get(API_ENDPOINTS.ORG.DOCUMENT_TEMPLATES)
      .then(r => { setItems(r.data?.data || []); setFailed(false); })
      .catch(err => { setFailed(true); toastApiError(err, "Could not load the templates."); });
  }, [toastApiError]);
  useEffect(() => { load(); }, [load]);

  const current = items?.find((i) => i.document_type === selected) || items?.[0];
  const mine = items ? items.filter((i) => i.source === "custom").length : 0;

  return (
    <AppShell>
      <PageShell title="Print templates" description="The layout of every document your hospital prints or emails: prescriptions, bills, reports and discharge summaries.">
        <div className="dt-page">
          <div className="dt-intro">
            <p>Every document your hospital issues is printed from an HTML template. Use the built-in design, or download it, add your own letterhead and layout, and upload it. A template that cannot be printed never stops a document: the default is used instead.</p>
            {items && (
              <div className="dt-chips">
                <span className="dt-chip">{items.length} documents</span>
                <span className="dt-chip dt-chip--green">{mine} using your template</span>
                <span className="dt-chip">{items.length - mine} using the default</span>
              </div>
            )}
          </div>

          {!items && !failed && <div className="dt-loading">Loading…</div>}
          {failed && !items && <button className="btn-outline" onClick={load}>Try again</button>}

          {items && items.length > 0 && (
            <div className="dt-layout">
              <nav className="dt-list" aria-label="Documents">
                {items.map((i) => {
                  const Icon = ICONS[i.document_type] || FileText;
                  const st = statusOf(i);
                  return (
                    <button key={i.document_type} type="button" className="dt-row" aria-current={current.document_type === i.document_type ? "true" : undefined} onClick={() => setSelected(i.document_type)}>
                      <span className="dt-icon"><Icon size={18} aria-hidden="true" /></span>
                      <span className="dt-row-text"><b>{i.label}</b><small>{i.help}</small></span>
                      <span className={`dt-dot dt-dot--${st.key}`} title={st.label} aria-label={st.label} />
                    </button>
                  );
                })}
                <div className="dt-legend" aria-hidden="true">
                  <span><i className="dt-dot dt-dot--custom" /> Your template</span><span><i className="dt-dot dt-dot--default" /> Default</span><span><i className="dt-dot dt-dot--off" /> Switched off</span>
                </div>
              </nav>
              <Detail key={current.document_type} item={current} onChanged={load} />
            </div>
          )}
        </div>
      </PageShell>
    </AppShell>
  );
}
