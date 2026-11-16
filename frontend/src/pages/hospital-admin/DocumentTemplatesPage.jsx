/** pages/hospital-admin/DocumentTemplatesPage.jsx — the HTML templates the hospital's documents are printed from. */
import { useState, useEffect, useCallback, useRef } from "react";
import { AppShell }  from "../../components/layout/AppShell";
import { PageShell } from "../../components/common/PageShell";
import apiClient     from "../../services/api.client";
import { useToast }  from "../../hooks/useToast";
import API_ENDPOINTS from "../../config/api.config";
import { downloadFile } from "../../utils/fileViewer";
import { FileText, Eye, Download, Upload, RotateCcw, X, ChevronDown, ChevronUp, Power } from "lucide-react";

const btn = { display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, padding: "7px 12px" };

function formatDate(value) {
  if (!value) return "";
  return new Date(value).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function PreviewModal({ title, url, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 700, background: "rgba(15,23,20,0.55)", display: "grid", placeItems: "center", padding: 16 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} style={{ width: "100%", maxWidth: 860, height: "calc(100vh - 40px)", background: "var(--color-surface)", borderRadius: 16, display: "flex", flexDirection: "column", overflow: "hidden", boxShadow: "0 24px 60px rgba(0,0,0,0.3)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "14px 20px", borderBottom: "1px solid var(--color-border)" }}>
          <div>
            <div style={{ fontWeight: 650, fontSize: 15 }}>{title}</div>
            <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>Printed with sample data, not a real patient.</div>
          </div>
          <button onClick={onClose} aria-label="Close" style={{ border: "none", background: "transparent", cursor: "pointer", color: "var(--color-text-muted)" }}><X size={20} /></button>
        </div>
        <iframe title={title} src={url} style={{ flex: 1, border: "none", width: "100%" }} />
      </div>
    </div>
  );
}

function ConfirmRevert({ label, busy, onCancel, onConfirm }) {
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 700, background: "rgba(15,23,20,0.5)", display: "grid", placeItems: "center", padding: 16 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div role="alertdialog" aria-modal="true" style={{ width: "100%", maxWidth: 420, background: "var(--color-surface)", borderRadius: 16, padding: 22, boxShadow: "0 24px 60px rgba(0,0,0,0.28)" }}>
        <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>Go back to the default {label.toLowerCase()}?</h3>
        <p style={{ margin: 0, fontSize: 13.5, color: "var(--color-text-secondary)", lineHeight: 1.55 }}>
          Your uploaded template is deleted. New documents use the built-in design. Documents already made are not changed.
        </p>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 20 }}>
          <button className="btn-outline" onClick={onCancel} style={{ fontSize: 13, padding: "8px 16px" }}>Keep my template</button>
          <button onClick={onConfirm} disabled={busy} style={{ fontSize: 13, padding: "8px 18px", borderRadius: 10, border: "none", cursor: "pointer", background: "var(--color-error)", color: "#fff", fontWeight: 600 }}>
            {busy ? "Working…" : "Use the default"}
          </button>
        </div>
      </div>
    </div>
  );
}

function TemplateCard({ item, onChanged, onPreview }) {
  const { toastSuccess, toastApiError, toastError } = useToast();
  const fileRef = useRef(null);
  const [busy, setBusy] = useState("");
  const [showVars, setShowVars] = useState(false);
  const [confirmRevert, setConfirmRevert] = useState(false);
  const custom = item.source === "custom";
  const off = item.has_custom && item.is_active === false;

  async function run(key, fn) {
    setBusy(key);
    try { await fn(); } catch (err) { toastApiError(err, "That did not work."); } finally { setBusy(""); }
  }

  const preview = () => run("preview", async () => {
    const { data } = await apiClient.post(API_ENDPOINTS.ORG.DOCUMENT_TEMPLATE_PREVIEW(item.document_type), {});
    onPreview({ title: `${item.label} preview`, url: data.data.file_data });
  });

  const download = () => run("download", async () => {
    const { data } = await apiClient.get(API_ENDPOINTS.ORG.DOCUMENT_TEMPLATE(item.document_type));
    downloadFile(data.data.download_url, `${item.document_type}.html`);
  });

  const downloadDefault = () => run("default", async () => {
    const { data } = await apiClient.get(API_ENDPOINTS.ORG.DOCUMENT_TEMPLATE_DEFAULT(item.document_type));
    downloadFile(data.data.download_url, data.data.file_name);
  });

  async function upload(e) {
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
    onChanged();
  });

  return (
    <section className="card" style={{ padding: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
      <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14, flex: 1 }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
          <div style={{ display: "flex", gap: 12, minWidth: 0 }}>
            <span style={{ width: 36, height: 36, borderRadius: 10, background: "var(--color-primary-light)", color: "var(--color-primary)", display: "grid", placeItems: "center", flexShrink: 0 }}><FileText size={18} /></span>
            <div style={{ minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: 15.5, fontWeight: 650 }}>{item.label}</h2>
              <div style={{ fontSize: 12.5, color: "var(--color-text-muted)", marginTop: 2 }}>{item.help}</div>
            </div>
          </div>
          <span className={`badge ${custom ? "badge--success" : off ? "badge--warning" : "badge--neutral"}`} style={{ flexShrink: 0 }}>
            {custom ? "Your template" : off ? "Switched off" : "Default"}
          </span>
        </div>

        <div style={{ fontSize: 13, color: "var(--color-text-secondary)", lineHeight: 1.5 }}>
          {custom && <>Using <strong>{item.name}</strong>, updated {formatDate(item.updated_at)}.</>}
          {off && <>Your template <strong>{item.name}</strong> is saved but switched off. The default design is in use.</>}
          {!custom && !off && <>Using the built-in design. Download it, change it, and upload it to make it yours.</>}
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button className="btn-primary" style={btn} disabled={!!busy} onClick={() => fileRef.current?.click()}><Upload size={14} /> {item.has_custom ? "Upload a new file" : "Upload HTML"}</button>
          <input ref={fileRef} type="file" accept=".html,.htm,text/html" onChange={upload} style={{ display: "none" }} aria-label={`Upload a ${item.label} template`} />
          <button className="btn-outline" style={btn} disabled={!!busy} onClick={preview}><Eye size={14} /> {busy === "preview" ? "Printing…" : "Preview"}</button>
          <button className="btn-outline" style={btn} disabled={!!busy} onClick={item.has_custom ? download : downloadDefault}><Download size={14} /> {item.has_custom ? "Download mine" : "Download default"}</button>
          {item.has_custom && (
            <button className="btn-outline" style={btn} disabled={!!busy} onClick={downloadDefault}><Download size={14} /> Download default</button>
          )}
          {item.has_custom && (
            <button className="btn-outline" style={btn} disabled={!!busy} onClick={toggle}><Power size={14} /> {off ? "Switch mine on" : "Switch mine off"}</button>
          )}
          {item.has_custom && (
            <button className="btn-outline" style={{ ...btn, color: "var(--color-error)" }} disabled={!!busy} onClick={() => setConfirmRevert(true)}><RotateCcw size={14} /> Use default</button>
          )}
        </div>
      </div>

      <div style={{ borderTop: "1px solid var(--color-border)" }}>
        <button type="button" onClick={() => setShowVars(v => !v)} aria-expanded={showVars}
          style={{ all: "unset", cursor: "pointer", boxSizing: "border-box", width: "100%", padding: "12px 20px", display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 13, fontWeight: 600, color: "var(--color-text-secondary)" }}>
          <span>Variables your template can use ({item.variables.length})</span>
          {showVars ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </button>
        {showVars && (
          <div style={{ padding: "0 20px 16px", display: "grid", gap: 6 }}>
            <div style={{ fontSize: 12, color: "var(--color-text-muted)", marginBottom: 4 }}>
              Write them in your HTML like <code>{"{{ patient.name }}"}</code>. For a list, use <code>{"{% for item in items %} … {% endfor %}"}</code>. Only embedded images work: no outside links or files.
            </div>
            {item.variables.map(v => (
              <div key={v.name} style={{ display: "grid", gridTemplateColumns: "minmax(0, 11em) 1fr", gap: 10, fontSize: 12.5 }}>
                <code style={{ fontFamily: "ui-monospace, Consolas, monospace", overflowWrap: "anywhere" }}>{v.name}</code>
                <span style={{ color: "var(--color-text-muted)" }}>{v.description}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {confirmRevert && <ConfirmRevert label={item.label} busy={busy === "revert"} onCancel={() => setConfirmRevert(false)} onConfirm={revert} />}
    </section>
  );
}

export default function DocumentTemplatesPage() {
  const { toastApiError } = useToast();
  const [items, setItems] = useState(null);
  const [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState(null);
  const [selected, setSelected] = useState("");

  const load = useCallback(() => {
    apiClient.get(API_ENDPOINTS.ORG.DOCUMENT_TEMPLATES)
      .then(r => { setItems(r.data?.data || []); setFailed(false); })
      .catch(err => { setFailed(true); toastApiError(err, "Could not load the templates."); });
  }, [toastApiError]);
  useEffect(() => { load(); }, [load]);

  function closePreview() {
    setPreview(null);
  }

  return (
    <AppShell>
      <PageShell title="Document Templates">
        <p style={{ margin: "-8px 0 20px", fontSize: 13.5, color: "var(--color-text-muted)", maxWidth: 740, lineHeight: 1.55 }}>
          Every document your hospital issues is printed from an HTML template. Use the built-in design, or download it, change it with your own letterhead and layout, and upload it. A template that cannot be printed never stops a document: the default is used instead.
        </p>

        {!items && !failed && <div style={{ fontSize: 13, color: "var(--color-text-muted)" }}>Loading…</div>}
        {failed && !items && <button className="btn-outline" onClick={load} style={{ fontSize: 13, padding: "7px 16px" }}>Try again</button>}
        {items && items.length > 0 && (() => {
          const current = items.find(i => i.document_type === selected) || items[0];
          return (
            <div style={{ maxWidth: 640 }}>
              <label htmlFor="template-type" style={{ display: "block", fontSize: 12.5, fontWeight: 600, marginBottom: 6 }}>Document</label>
              <select id="template-type" className="form-input" value={current.document_type} onChange={e => setSelected(e.target.value)} style={{ width: "100%", marginBottom: 16 }}>
                {items.map(i => <option key={i.document_type} value={i.document_type}>{i.label}{i.source === "custom" ? " (your template)" : ""}</option>)}
              </select>
              <TemplateCard key={current.document_type} item={current} onChanged={load} onPreview={setPreview} />
            </div>
          );
        })()}
        {preview && <PreviewModal title={preview.title} url={preview.url} onClose={closePreview} />}
      </PageShell>
    </AppShell>
  );
}
