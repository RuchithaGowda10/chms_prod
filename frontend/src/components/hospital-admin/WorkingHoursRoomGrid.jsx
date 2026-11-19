/** components/hospital-admin/WorkingHoursRoomGrid.jsx — a doctor's working hours for each day of the week, with the room they sit in for each stretch. */
import { useState } from "react";
import { MapPin, Plus, X } from "lucide-react";
import { DAYS } from "./staffConfig";

export default function WorkingHoursRoomGrid({ schedule, setSchedule, rooms, blocksByDay, onAddBlock, onRemoveBlock, busy }) {
  const [openDay, setOpenDay] = useState(null);
  const [blockForm, setBlockForm] = useState({ start_time: "", end_time: "", room_id: "" });

  function openAssign(day) {
    setOpenDay(day.day_of_week);
    setBlockForm({ start_time: day.start_time, end_time: day.end_time, room_id: rooms[0] ? String(rooms[0].room_id) : "" });
  }
  async function submitBlock(day) {
    if (!blockForm.room_id) return;
    if (await onAddBlock(day.day_of_week, blockForm)) setOpenDay(null);
  }
  const patchDay = (i, patch) => setSchedule((s) => s.map((d, j) => (j === i ? { ...d, ...patch } : d)));

  return (
    <div className="wh-grid">
      {schedule.map((day, i) => {
        const blocks = blocksByDay[day.day_of_week] || [];
        return (
          <div key={i} className={`wh-day${day.is_available ? "" : " wh-day--off"}`}>
            <div className="wh-row">
              <span className="wh-name">{DAYS[i]}</span>
              <button type="button" role="switch" aria-checked={day.is_available} aria-label={`${DAYS[i]} available`} className="wh-switch" onClick={() => patchDay(i, { is_available: !day.is_available })}><span /></button>
              {day.is_available ? (
                <span className="wh-times">
                  <input type="time" aria-label={`${DAYS[i]} start`} value={day.start_time} onChange={(e) => patchDay(i, { start_time: e.target.value })} />
                  <span>to</span>
                  <input type="time" aria-label={`${DAYS[i]} end`} value={day.end_time} onChange={(e) => patchDay(i, { end_time: e.target.value })} />
                </span>
              ) : <span className="wh-off">Not working</span>}
            </div>

            {day.is_available && (blocks.length > 0 || rooms.length > 0) && (
              <div className="wh-rooms">
                {blocks.map((b) => (
                  <span key={b.key} className="wh-block">
                    <MapPin size={12} aria-hidden="true" />
                    {b.room_name}{b.floor ? ` · Fl ${b.floor}` : ""} ({(b.start_time || "").slice(0, 5)}–{(b.end_time || "").slice(0, 5)})
                    <button type="button" disabled={busy} onClick={() => onRemoveBlock(day.day_of_week, b)} aria-label="Remove this room"><X size={12} aria-hidden="true" /></button>
                  </span>
                ))}
                {openDay === day.day_of_week ? (
                  <span className="wh-assign">
                    <input type="time" aria-label="From" value={blockForm.start_time} onChange={(e) => setBlockForm((f) => ({ ...f, start_time: e.target.value }))} />
                    <span>to</span>
                    <input type="time" aria-label="To" value={blockForm.end_time} onChange={(e) => setBlockForm((f) => ({ ...f, end_time: e.target.value }))} />
                    <select aria-label="Room" value={blockForm.room_id} onChange={(e) => setBlockForm((f) => ({ ...f, room_id: e.target.value }))}>
                      <option value="">Room…</option>
                      {rooms.map((r) => <option key={r.room_id} value={r.room_id}>{r.name}{r.floor ? ` (Fl ${r.floor})` : ""}</option>)}
                    </select>
                    <button type="button" className="btn-primary wh-small" disabled={busy || !blockForm.room_id} onClick={() => submitBlock(day)}>Add</button>
                    <button type="button" className="btn-outline wh-small" onClick={() => setOpenDay(null)}>Cancel</button>
                  </span>
                ) : (
                  rooms.length > 0 && <button type="button" className="wh-add" onClick={() => openAssign(day)}><Plus size={12} aria-hidden="true" /> Assign a room</button>
                )}
              </div>
            )}
          </div>
        );
      })}
      {rooms.length === 0 && <div className="wh-note">No rooms are set up for this branch yet. Add rooms under Rooms & Floors, then come back to assign them.</div>}
    </div>
  );
}
