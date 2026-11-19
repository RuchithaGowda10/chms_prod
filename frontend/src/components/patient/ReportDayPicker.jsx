/** components/patient/ReportDayPicker.jsx
 *  A month calendar for My Reports: the days that hold reports are marked (GET /portal/documents/days/), and clicking one
 *  narrows the list to that day. */
import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import apiClient from "../../services/api.client";
import API_ENDPOINTS from "../../config/api.config";
import { unwrap } from "../../api/http";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n) => String(n).padStart(2, "0");

export default function ReportDayPicker({ value, onChange, params = {}, refreshKey }) {
  const [open, setOpen] = useState(false);
  const today = new Date();
  const start = value ? new Date(`${value}T00:00:00`) : today;
  const [year, setYear] = useState(start.getFullYear());
  const [month, setMonth] = useState(start.getMonth());          // 0-11
  const [days, setDays] = useState({});                          // "YYYY-MM-DD" -> { total, hospital, yours }
  const [loading, setLoading] = useState(false);
  const box = useRef(null);
  const paramsKey = JSON.stringify(params);

  // the days of the year on view
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    setLoading(true);
    apiClient.get(API_ENDPOINTS.PORTAL.DOCUMENT_DAYS, { params: { ...params, year } })
      .then((res) => {
        if (!live) return;
        const map = {};
        (unwrap(res)?.days || []).forEach((d) => { map[d.date] = d; });
        setDays(map);
      })
      .catch(() => { if (live) setDays({}); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, year, paramsKey, refreshKey]);

  // close on an outside click
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  function shift(by) {
    const d = new Date(year, month + by, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth());
  }

  const first = new Date(year, month, 1).getDay();
  const length = new Date(year, month + 1, 0).getDate();
  const cells = [...Array(first).fill(null), ...Array.from({ length }, (_, i) => i + 1)];
  const label = value ? new Date(`${value}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "Pick a date";

  return (
    <div ref={box} style={{ position: "relative" }}>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <button type="button" className="btn-outline" onClick={() => setOpen((o) => !o)} aria-haspopup="dialog" aria-expanded={open}
          style={value ? { borderColor: "var(--color-primary)", color: "var(--color-primary-text, var(--color-primary))" } : undefined}>
          <CalendarDays size={14} /> {label}
        </button>
        {value && (
          <button type="button" className="btn-outline" aria-label="Clear the date" onClick={() => onChange("")} style={{ padding: "8px 10px" }}>
            <X size={14} />
          </button>
        )}
      </div>

      {open && (
        <div role="dialog" aria-label="Pick a report date" className="card"
          style={{ position: "absolute", top: "calc(100% + 6px)", right: 0, zIndex: 20, width: 296, padding: 12, boxShadow: "0 10px 30px rgba(15,23,20,.18)" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <button type="button" className="btn-outline" aria-label="Previous month" onClick={() => shift(-1)} style={{ padding: "4px 8px" }}><ChevronLeft size={14} /></button>
            <strong style={{ fontSize: "var(--font-size-base)" }}>{MONTHS[month]} {year}</strong>
            <button type="button" className="btn-outline" aria-label="Next month" onClick={() => shift(1)} style={{ padding: "4px 8px" }}><ChevronRight size={14} /></button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 3, textAlign: "center", fontSize: "var(--font-size-xs)", color: "var(--color-text-muted)", marginBottom: 3 }}>
            {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => <span key={i}>{d}</span>)}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 3, opacity: loading ? 0.6 : 1 }}>
            {cells.map((n, i) => {
              if (!n) return <span key={`b${i}`} />;
              const iso = `${year}-${pad(month + 1)}-${pad(n)}`;
              const info = days[iso];
              const selected = iso === value;
              return (
                <button key={iso} type="button" disabled={!info} onClick={() => { onChange(iso); setOpen(false); }}
                  title={info ? `${info.total} report${info.total === 1 ? "" : "s"}` : "No reports"}
                  style={{
                    position: "relative", padding: "7px 0", borderRadius: 8, fontSize: "var(--font-size-sm)", cursor: info ? "pointer" : "default",
                    border: `1px solid ${selected ? "var(--color-primary)" : "transparent"}`,
                    background: selected ? "var(--color-primary)" : info ? "var(--color-primary-light)" : "transparent",
                    color: selected ? "#fff" : info ? "var(--color-primary-text, var(--color-primary))" : "var(--color-text-muted)",
                    fontWeight: info ? 700 : 400, opacity: info ? 1 : 0.55,
                  }}>
                  {n}
                </button>
              );
            })}
          </div>
          <div style={{ marginTop: 8, fontSize: "var(--font-size-xs)", color: "var(--color-text-muted)" }}>
            {loading ? "Loading…" : Object.keys(days).length ? "Highlighted days have reports." : `No reports in ${year}.`}
          </div>
        </div>
      )}
    </div>
  );
}
