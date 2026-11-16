/** components/patient/PhotoDialog.jsx
 *  A dialog for the patient's profile photo: choose (or drop) a picture, see how it will look, then save it. Also removes the current
 *  photo. The picture is shrunk in the browser before it is sent.
 */
import { useEffect, useRef, useState } from "react";
import { Camera, ImagePlus, X, Trash2 } from "lucide-react";
import apiClient from "../../services/api.client";
import { useToast } from "../../hooks/useToast";
import { resizeToDataUrl } from "../common/ProfilePhotoUpload";

export function Avatar({ photo, initials, size = 56 }) {
  return (
    <div style={{ width: size, height: size, borderRadius: "50%", overflow: "hidden", flexShrink: 0, background: "var(--color-primary-light)", color: "var(--color-primary-text, var(--color-primary))",
      border: "2px solid var(--color-border-strong, #A3B8AE)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: size * 0.36, fontWeight: 700 }}>
      {photo ? <img src={photo} alt="Profile" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : initials}
    </div>
  );
}

export default function PhotoDialog({ photo, initials, endpoint, onClose, onSaved }) {
  const { toastSuccess, toastApiError } = useToast();
  const inputRef = useRef(null);
  const [preview, setPreview] = useState("");        // the picture chosen but not saved yet
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function choose(file) {
    if (!file) return;
    if (!file.type.startsWith("image/")) { toastApiError({ message: "Please choose an image file." }, "That isn’t an image."); return; }
    try { setPreview(await resizeToDataUrl(file)); } catch (err) { toastApiError(err, "Could not read that picture."); }
  }

  async function save() {
    setBusy(true);
    try {
      const { data: res } = await apiClient.patch(endpoint, { photo: preview });
      onSaved(res?.data?.photo ?? preview);
      toastSuccess("Photo updated.");
      onClose();
    } catch (err) { toastApiError(err, "Could not upload the photo."); } finally { setBusy(false); }
  }

  async function remove() {
    setBusy(true);
    try {
      await apiClient.patch(endpoint, { photo: "" });
      onSaved("");
      toastSuccess("Photo removed.");
      onClose();
    } catch (err) { toastApiError(err, "Could not remove the photo."); } finally { setBusy(false); }
  }

  const shown = preview || photo;
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.45)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
      onMouseDown={() => { if (!busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="photo-title" className="card" onMouseDown={e => e.stopPropagation()} style={{ width: "min(440px, 100%)", padding: 24 }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 16 }}>
          <span className="icon-chip icon-chip--green" style={{ width: 38, height: 38, flexShrink: 0 }}><Camera size={18} /></span>
          <div style={{ flex: 1 }}>
            <h3 id="photo-title" style={{ margin: 0, fontSize: "var(--font-size-lg)" }}>{photo || preview ? "Change profile photo" : "Add a profile photo"}</h3>
            <div style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)", marginTop: 2 }}>A clear photo of your face helps hospital staff recognise you.</div>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} disabled={busy} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--color-text-muted)", padding: 4 }}><X size={18} /></button>
        </div>

        <div role="button" tabIndex={0} aria-label="Choose a photo"
          onClick={() => inputRef.current?.click()}
          onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); inputRef.current?.click(); } }}
          onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={e => { e.preventDefault(); setOver(false); choose(e.dataTransfer.files?.[0]); }}
          style={{ display: "grid", justifyItems: "center", gap: 10, padding: "22px 16px", borderRadius: 14, cursor: "pointer", textAlign: "center",
            border: "2px dashed " + (over ? "var(--color-primary)" : "var(--color-border-strong, #A3B8AE)"), background: over ? "var(--color-primary-light)" : "var(--color-bg)" }}>
          {shown ? <Avatar photo={shown} initials={initials} size={120} /> : <Avatar photo="" initials={initials} size={96} />}
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8, fontWeight: 600, color: "var(--color-primary-text, var(--color-primary))" }}>
            <ImagePlus size={17} /> {shown ? "Choose a different photo" : "Choose a photo or drop it here"}
          </span>
          <span style={{ fontSize: "var(--font-size-sm)", color: "var(--color-text-muted)" }}>JPG or PNG</span>
          <input ref={inputRef} type="file" accept="image/*" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; choose(f); }} />
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 18, flexWrap: "wrap" }}>
          {photo && !preview && (
            <button type="button" onClick={remove} disabled={busy} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--color-error)", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 6, padding: 0 }}>
              <Trash2 size={15} /> Remove photo
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn-outline" style={{ padding: "9px 20px" }} onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn-primary" style={{ padding: "9px 22px" }} onClick={save} disabled={busy || !preview}>{busy ? "Saving…" : "Save photo"}</button>
        </div>
      </div>
    </div>
  );
}
