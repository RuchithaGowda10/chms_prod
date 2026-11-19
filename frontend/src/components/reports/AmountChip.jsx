/** components/reports/AmountChip.jsx — the amount range as a pill ("Amount: ₹500 – ₹900"). Click it to type the smallest and the largest amount; leave one empty for "no limit". */
import { useCallback, useRef, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import useDismiss from "./useDismiss";
import { rupees } from "./reportFormat";

export default function AmountChip({ min, max, autoOpen = false, onChange, onEmpty }) {
  const [open, setOpen] = useState(autoOpen);
  const [draft, setDraft] = useState({ min, max });
  const ref = useRef(null);
  const close = useCallback(() => { setOpen(false); onEmpty?.(); }, [onEmpty]);
  useDismiss(ref, open, close);

  const active = String(min).trim() !== "" || String(max).trim() !== "";
  const wrong = draft.min !== "" && draft.max !== "" && Number(draft.min) > Number(draft.max);
  const text = active
    ? (String(min).trim() !== "" && String(max).trim() !== "" ? `${rupees(min)} – ${rupees(max)}` : String(min).trim() !== "" ? `${rupees(min)} or more` : `up to ${rupees(max)}`)
    : "";
  const apply = () => { onChange({ amount_min: draft.min, amount_max: draft.max }); setOpen(false); };

  return (
    <div className="rp-anchor" ref={ref}>
      <div className={`rp-chip${active ? "" : " rp-chip--empty"}`}>
        <button type="button" className="rp-chip-main" aria-haspopup="dialog" aria-expanded={open} onClick={() => { setDraft({ min, max }); setOpen((o) => !o); }}>
          <b>Amount</b>{active && <span>{text}</span>}<ChevronDown size={13} aria-hidden="true" />
        </button>
        <button type="button" className="rp-chip-x" aria-label="Remove the Amount filter" onClick={() => { onChange({ amount_min: "", amount_max: "" }); onEmpty?.(); setOpen(false); }}><X size={14} /></button>
      </div>
      {open && (
        <div className="rp-pop" role="dialog" aria-label="Amount range" style={{ minWidth: 260, padding: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div>
              <label htmlFor="rp-amt-min" className="rp-field-label">Smallest (₹)</label>
              <input id="rp-amt-min" className="form-input" type="number" min="0" step="0.01" placeholder="No limit" value={draft.min} onChange={(e) => setDraft((d) => ({ ...d, min: e.target.value }))} />
            </div>
            <div>
              <label htmlFor="rp-amt-max" className="rp-field-label">Largest (₹)</label>
              <input id="rp-amt-max" className="form-input" type="number" min="0" step="0.01" placeholder="No limit" value={draft.max} onChange={(e) => setDraft((d) => ({ ...d, max: e.target.value }))} />
            </div>
          </div>
          {wrong && <div role="alert" style={{ marginTop: 8, fontSize: 12.5, color: "var(--color-error)" }}>The smallest amount is more than the largest.</div>}
          <button type="button" className="rp-btn rp-btn--primary" disabled={wrong} onClick={apply} style={{ marginTop: 12, width: "100%", justifyContent: "center" }}>Apply</button>
        </div>
      )}
    </div>
  );
}
