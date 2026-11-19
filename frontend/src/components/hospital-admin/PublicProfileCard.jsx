/** components/hospital-admin/PublicProfileCard.jsx — what patients see about the hospital when they browse hospitals: a short description, accreditations, and the map location.
 *  The street address is each branch's own, under Branches. */
import { useEffect, useState } from "react";
import { Check, Globe2, LocateFixed } from "lucide-react";
import { orgApi } from "../../api";
import { useToast } from "../../hooks/useToast";
import "../../styles/admin-ui.css";

const text = (v) => (v === null || v === undefined ? "" : String(v));

export default function PublicProfileCard({ settings, onSaved }) {
  const { toastSuccess, toastApiError } = useToast();
  const initial = { about: text(settings.about), accreditations: text(settings.accreditations), latitude: text(settings.latitude), longitude: text(settings.longitude) };
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  useEffect(() => { setForm(initial); }, [settings.about, settings.accreditations, settings.latitude, settings.longitude]);   // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = Object.keys(initial).some((k) => form[k] !== initial[k]);
  const set = (k) => (e) => { setForm((f) => ({ ...f, [k]: e.target.value })); setErrors((x) => ({ ...x, [k]: undefined })); };
  const tags = form.accreditations.split(",").map((t) => t.trim()).filter(Boolean);

  function useMyLocation() {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => { setForm((f) => ({ ...f, latitude: pos.coords.latitude.toFixed(6), longitude: pos.coords.longitude.toFixed(6) })); setLocating(false); },
      () => setLocating(false), { enableHighAccuracy: true, timeout: 8000 });
  }

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const r = await orgApi.updateSettings({ about: form.about, accreditations: form.accreditations, latitude: form.latitude, longitude: form.longitude });
      onSaved(r.data?.data ?? r.data);
      toastSuccess("Public profile saved.");
    } catch (err) {
      if (err?.errors) setErrors(err.errors);
      toastApiError(err, "Could not save the public profile.");
    } finally { setSaving(false); }
  }

  return (
    <section className="st-card st-card--wide">
      <header>
        <span className="st-card-icon"><Globe2 size={18} aria-hidden="true" /></span>
        <div><h3>Public profile</h3><p>What patients see about your hospital when they browse hospitals and book. The street address and phone are set for each branch under Branches.</p></div>
      </header>
      <form onSubmit={save} className="pp-form">
        <div className={`ad-field ad-field--wide${errors.about ? " ad-field--error" : ""}`}>
          <label htmlFor="pp-about">About the hospital</label>
          <textarea id="pp-about" value={form.about} onChange={set("about")} maxLength={2000} placeholder="A few lines about your hospital, its services and what makes it different." />
          <small className="ad-hint">{form.about.length} of 2000 characters</small>
          {errors.about && <small role="alert" className="ad-error">{errors.about}</small>}
        </div>
        <div className={`ad-field ad-field--wide${errors.accreditations ? " ad-field--error" : ""}`}>
          <label htmlFor="pp-acc">Accreditations</label>
          <input id="pp-acc" value={form.accreditations} onChange={set("accreditations")} maxLength={300} placeholder="e.g. NABH, NABL, ISO 9001" />
          {tags.length > 0 ? <div className="pp-tags">{tags.map((t) => <span key={t} className="br-tag">{t}</span>)}</div> : <small className="ad-hint">Separate them with commas.</small>}
          {errors.accreditations && <small role="alert" className="ad-error">{errors.accreditations}</small>}
        </div>
        <div className="pp-geo">
          <div className={`ad-field${errors.latitude ? " ad-field--error" : ""}`}>
            <label htmlFor="pp-lat">Latitude</label>
            <input id="pp-lat" inputMode="decimal" value={form.latitude} onChange={set("latitude")} placeholder="e.g. 12.971599" />
            {errors.latitude && <small role="alert" className="ad-error">{errors.latitude}</small>}
          </div>
          <div className={`ad-field${errors.longitude ? " ad-field--error" : ""}`}>
            <label htmlFor="pp-lng">Longitude</label>
            <input id="pp-lng" inputMode="decimal" value={form.longitude} onChange={set("longitude")} placeholder="e.g. 77.594566" />
            {errors.longitude && <small role="alert" className="ad-error">{errors.longitude}</small>}
          </div>
          <button type="button" className="btn-outline pp-locate" onClick={useMyLocation} disabled={locating}><LocateFixed size={15} aria-hidden="true" /> {locating ? "Finding…" : "Use where I am now"}</button>
        </div>
        <div className="pp-actions">
          <button type="submit" className="btn-primary ad-btn" disabled={saving || !dirty}><Check size={15} aria-hidden="true" /> {saving ? "Saving…" : "Save public profile"}</button>
        </div>
      </form>
    </section>
  );
}
