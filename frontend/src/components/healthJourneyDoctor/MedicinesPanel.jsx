// Medicines taken now and before, merged from every prescription into courses, plus allergies.
// Doctors see what was written, how many prescriptions mention it, unknown drugs, and can remove wrong entries.
import React, { useEffect, useMemo, useState } from 'react';
import { fmtDate } from './shared/format';

export function AllergyBanner({ allergies, doctor, onOpenDocument }) {
  if (!allergies) return null;
  const active = allergies.items.filter((a) => a.status === 'ACTIVE');
  if (active.length) {
    return (
      <div className="dhj-allergy" role="note" aria-label="Allergies">
        <strong>{doctor ? 'Allergies' : 'Allergies'}:</strong>{' '}
        {active.map((a, i) => (
          <span key={a.substance}>{i ? ', ' : ''}<b>{a.substance}</b>
            {a.reaction || a.severity ? <span className="dhj-muted"> ({[a.severity?.toLowerCase(), a.reaction].filter(Boolean).join(' – ')})</span> : null}
            {a.document_ids?.length > 0 && (
              <span className="dhj-muted">
                {' '}· in {a.document_ids.length} report{a.document_ids.length === 1 ? '' : 's'}{a.first_recorded ? `, first ${fmtDate(a.first_recorded)}` : ''}
                {onOpenDocument && <>{' '}<button type="button" className="dhj-link" onClick={() => onOpenDocument(a.document_ids[a.document_ids.length - 1])}>View report</button></>}
              </span>
            )}
          </span>
        ))}
      </div>
    );
  }
  return (
    <p className="dhj-muted dhj-allergy-none">
      {allergies.no_known_allergies ? `No known drug allergies (recorded ${fmtDate(allergies.checked_on)})` : 'No allergy information recorded yet.'}
    </p>
  );
}

function CourseRow({ c, doctor, onReject, busy }) {
  return (
    <tr className={c.known === false ? 'dhj-row-prov' : ''}>
      <td><strong>{c.generic}</strong>{doctor && <div className="dhj-mono">{c.drug_text}</div>}</td>
      <td>{[c.dose, c.frequency].filter(Boolean).join(' · ') || '–'}
        {c.dose_changes?.length > 0 && <div className="dhj-muted">changed {c.dose_changes.map((d) => `${fmtDate(d.date)} (${d.from} → ${d.to})`).join(', ')}</div>}</td>
      <td>{c.for_labels?.join(', ') || <span className="dhj-muted">{c.drug_class}</span>}</td>
      <td className="dhj-mono">{fmtDate(c.start)}{c.active ? '' : ` – ${fmtDate(c.end || c.last_seen)}`}</td>
      {doctor && <td className="dhj-mono">{c.mentions}</td>}
      {doctor && (
        <td className="dhj-actions">
          <button type="button" className="dhj-link dhj-link-danger" disabled={busy} onClick={() => onReject(c)}>Remove</button>
        </td>
      )}
    </tr>
  );
}

export default function MedicinesPanel({ api, patientId, payload, onChanged, standalone = false }) {
  const doctor = payload.audience === 'doctor';
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => api.medications(patientId).then(setData).catch(() => setError('Could not load medicines.'));
  useEffect(() => { load(); }, [patientId]); // eslint-disable-line react-hooks/exhaustive-deps

  const { now, past } = useMemo(() => {
    const cs = data?.courses || [];
    return { now: cs.filter((c) => c.active), past: cs.filter((c) => !c.active).sort((a, b) => (b.end || '').localeCompare(a.end || '')) };
  }, [data]);

  const reject = async (c) => {
    setBusy(true);
    try {
      await Promise.all((c.mention_ids || []).map((id) => api.patchRecord('medication', id, { action: 'reject' })));
      await load();
      onChanged?.();
    } catch (e) {
      setError(e.response?.status === 403 ? 'Only clinicians can change the record.' : 'Could not save.');
    } finally { setBusy(false); }
  };

  if (error) return <p className="dhj-callout dhj-tone-critical">{error}</p>;
  if (!data) return <div className="dhj-skeleton" style={{ height: 300 }} />;
  const head = (
    <thead><tr><th>Medicine</th><th>Dose</th><th>For</th><th>{doctor ? 'Course' : 'Since'}</th>
      {doctor && <th>Rx</th>}{doctor && <th />}</tr></thead>
  );
  return (
    <section className="dhj-card" aria-labelledby="meds-h">
      {/* the page shows the allergy banner above the tabs; repeat it here only when the panel is used on its own */}
      {standalone && <AllergyBanner allergies={data.allergies} doctor={doctor} />}
      <div className="dhj-row dhj-between">
        <h3 id="meds-h" className="dhj-h3">{doctor ? 'Active medication' : 'Medicines you take now'}</h3>
      </div>
      {now.length === 0 ? <p className="dhj-muted">No current medicines found in recent prescriptions.</p> : (
        <div className="dhj-scroll"><table className="dhj-table">{head}
          <tbody>{now.map((c) => <CourseRow key={`${c.generic}${c.start}`} c={c} doctor={doctor} onReject={reject} busy={busy} />)}</tbody>
        </table></div>
      )}
      {past.length > 0 && (
        <details className="dhj-details">
          <summary>{doctor ? 'Previous medication' : 'Medicines taken before'} ({past.length})</summary>
          <div className="dhj-scroll"><table className="dhj-table">{head}
            <tbody>{past.map((c) => <CourseRow key={`${c.generic}${c.start}`} c={c} doctor={doctor} onReject={reject} busy={busy} />)}</tbody>
          </table></div>
        </details>
      )}
      <p className="dhj-note">
        {doctor ? 'Courses merge prescriptions of the same generic; a written "stop" ends a course. Highlighted rows were not found in the drug dictionary.'
          : 'Built from your prescriptions. A medicine shows as current if it appeared on a prescription in the last year and was not stopped. Always follow your latest prescription.'}
      </p>
    </section>
  );
}
