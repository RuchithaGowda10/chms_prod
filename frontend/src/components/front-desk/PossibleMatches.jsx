/** components/front-desk/PossibleMatches.jsx — before a new patient is saved: who at this hospital may already be the same person.
 *  Matched on the same date of birth and a shared name word, or the same full name when the date of birth is not known
 *  (GET /patients/lookup/?full_name=&date_of_birth=&gender=). Saving anyway stays allowed: two people can share a name and a birthday. */
import { useEffect, useState } from "react";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";

const SEX = { M: "Male", F: "Female", O: "Other" };
const shownDate = (iso) => (iso ? iso.split("-").reverse().join("-") : "");

export default function PossibleMatches({ fullName, dateOfBirth, gender, onUse, useLabel = "Use this patient" }) {
  const [matches, setMatches] = useState([]);
  const name = (fullName || "").trim();

  useEffect(() => {
    if (name.length < 3) { setMatches([]); return undefined; }
    let live = true;
    const t = setTimeout(() => {
      apiClient.get(API_ENDPOINTS.PATIENTS.LOOKUP, { params: { full_name: name, date_of_birth: dateOfBirth || "", gender: gender || "" } })
        .then(({ data: res }) => { if (live) setMatches(res?.data?.matches || []); })
        .catch(() => { if (live) setMatches([]); });
    }, 400);
    return () => { live = false; clearTimeout(t); };
  }, [name, dateOfBirth, gender]);

  if (!matches.length) return null;
  return (
    <div className="callout" role="status" style={{ background: "var(--color-warning-light)", borderColor: "color-mix(in srgb, var(--color-warning) 35%, transparent)", margin: "10px 0" }}>
      <div style={{ width: "100%" }}>
        <div className="callout-title">Possibly already registered</div>
        <div className="callout-body" style={{ marginBottom: 6 }}>Check these before saving, so the same person is not registered twice.</div>
        {matches.map(m => (
          <div key={m.patient_id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "4px 0", flexWrap: "wrap" }}>
            <span style={{ fontSize: 13 }}>
              <b>{m.full_name}</b> · {m.uhid}
              {m.date_of_birth && ` · born ${shownDate(m.date_of_birth)}`}
              {m.gender && ` · ${SEX[m.gender] || m.gender}`}
              {m.mobile_last4 && ` · mobile ending ${m.mobile_last4}`}
            </span>
            {onUse && <button type="button" className="btn-outline btn-sm" onClick={() => onUse(m)}>{useLabel}</button>}
          </div>
        ))}
      </div>
    </div>
  );
}
