/** components/front-desk/SlotPicker.jsx — a doctor's time slots as buttons, grouped by part of the day. */
import { arrowKeys } from "../../utils/keyboard";
import "../../styles/arrival.css";

export default function SlotPicker({ slots, value, onChange, error }) {
  const hourOf = (t) => Number(String(t).slice(0, 2));
  const groups = [
    ["Morning", slots.filter(s => hourOf(s.time) < 12)],
    ["Afternoon", slots.filter(s => hourOf(s.time) >= 12 && hourOf(s.time) < 17)],
    ["Evening", slots.filter(s => hourOf(s.time) >= 17)],
  ].filter(([, list]) => list.length);
  const free = slots.filter(s => s.available).length;
  return (
    <div style={{ marginTop: 16 }} role="group" aria-labelledby="arv-slot-h" onKeyDown={arrowKeys(".arv-slot")}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <span className="arv-label" id="arv-slot-h" style={{ marginBottom: 8 }}>Time slot *</span>
        <span className="arv-hint" style={{ marginTop: 0 }}>{free} of {slots.length} free{value ? ` · selected ${value}` : ""}</span>
      </div>
      {groups.map(([name, list]) => (
        <div key={name} style={{ marginBottom: 12 }}>
          <div className="arv-slot-group">{name}</div>
          <div className="arv-slots">
            {list.map(s => (
              <button key={s.time} type="button" className="arv-slot" aria-pressed={value === s.time} disabled={!s.available}
                title={s.available ? undefined : "Already taken"} onClick={() => onChange(value === s.time ? "" : s.time)}>{s.time}</button>
            ))}
          </div>
        </div>
      ))}
      {error && <div className="arv-err" role="alert" id="arv-v-slot">{error}</div>}
    </div>
  );
}
