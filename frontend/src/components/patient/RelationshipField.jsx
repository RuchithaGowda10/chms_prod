/** components/patient/RelationshipField.jsx
 *  A relationship picker: a dropdown of the usual choices, and "Other" opens a text box for anything not in the list.
 *  `value` is the final text to save (the chosen option, or what was typed). An empty `value` in "Other" mode means nothing typed yet.
 */
import { useState } from "react";
import { inputStyle } from "../../styles/formStyles";

export default function RelationshipField({ value, onChange, options, maxLength = 30, otherValue = "", placeholder = "Type the relationship" }) {
  const known = options.map(o => o.value);
  const isOtherValue = (v) => !!v && !known.includes(v);
  const [other, setOther] = useState(() => isOtherValue(value) || (!!otherValue && value === otherValue));
  const typed = value === otherValue ? "" : value;

  return (
    <div style={{ display: "grid", gap: 8 }}>
      <select className="profile-edit-input" style={inputStyle} value={other ? "__other" : (value || "")}
        onChange={e => {
          if (e.target.value === "__other") { setOther(true); onChange(otherValue); }
          else { setOther(false); onChange(e.target.value); }
        }}>
        <option value="">Select…</option>
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        <option value="__other">Other (type it)</option>
      </select>
      {other && (
        <input className="profile-edit-input" style={inputStyle} maxLength={maxLength} placeholder={placeholder} value={typed}
          onChange={e => onChange(e.target.value || otherValue)} aria-label="Relationship" />
      )}
    </div>
  );
}
