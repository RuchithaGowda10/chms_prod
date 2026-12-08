/** components/front-desk/PatientPicker.jsx — find a registered patient by name, UHID, mobile or date of birth (GET /patients/search/), or
 *  switch to "not registered": one picker for every dialog that starts from a patient. Shows searching, no-match and chosen states. */
import { useEffect, useState } from "react";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";

export function usePatientSearch(q) {
  const [state, setState] = useState({ rows: [], loading: false });
  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) { setState({ rows: [], loading: false }); return undefined; }
    let live = true;
    setState(s => ({ ...s, loading: true }));
    const t = setTimeout(() => apiClient.get(API_ENDPOINTS.PATIENTS.SEARCH, { params: { q: text } })
      .then(({ data }) => { if (live) setState({ rows: (data?.data || data)?.results || [], loading: false }); })
      .catch(() => { if (live) setState({ rows: [], loading: false }); }), 300);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  return state;
}

/** `value` is the chosen patient (or null); `onNotRegistered` adds the "enter what is known" choice. */
export default function PatientPicker({ value, onChange, onNotRegistered, notRegisteredLabel = "Unregistered patient: enter available details", autoFocus }) {
  const [q, setQ] = useState("");
  const { rows, loading } = usePatientSearch(q);
  if (value) {
    return (
      <div className="pp-chosen">
        <span><b>{value.full_name || value.name}</b> · {value.uhid}{value.mobile ? ` · ${value.mobile}` : ""}</span>
        <button type="button" className="btn-outline btn-sm" onClick={() => { onChange(null); setQ(""); }}>Change</button>
      </div>
    );
  }
  const searched = q.trim().length >= 2;
  return (
    <div className="pp">
      <input type="search" autoFocus={autoFocus} aria-label="Find a patient" placeholder="Name, UHID, mobile or date of birth" value={q} onChange={e => setQ(e.target.value)} />
      {searched && (
        <ul className="pp-results" aria-live="polite" aria-busy={loading || undefined}>
          {loading && <li className="pp-note">Searching…</li>}
          {!loading && rows.length === 0 && <li className="pp-note">No patient matches “{q.trim()}”.</li>}
          {!loading && rows.slice(0, 6).map(p => (
            <li key={p.patient_id}>
              <button type="button" className="pp-item" onClick={() => onChange(p)}>
                <b>{p.full_name}</b> · {p.uhid}{p.mobile ? ` · ${p.mobile}` : ""}{p.date_of_birth ? ` · born ${p.date_of_birth.split("-").reverse().join("-")}` : ""}
              </button>
            </li>
          ))}
        </ul>
      )}
      {onNotRegistered && <button type="button" className="btn-outline btn-sm pp-new" onClick={onNotRegistered}>{notRegisteredLabel}</button>}
    </div>
  );
}

/** A 10-digit mobile, or empty: the message to show, or "". */
export const phoneError = (v) => (v && String(v).replace(/\D/g, "").length !== 10 ? "Enter a valid 10-digit number or leave blank." : "");
