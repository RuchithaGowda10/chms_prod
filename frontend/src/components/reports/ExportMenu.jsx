/** components/reports/ExportMenu.jsx — the two download buttons, Excel and PDF, side by side. The file is made when asked for and is not kept. */
import { FileSpreadsheet, FileText, Loader2 } from "lucide-react";

export default function ExportMenu({ disabled, busy, onPick }) {
  const choices = [
    ["xlsx", FileSpreadsheet, "Excel File", "Excel"],
    ["pdf", FileText, "PDF File", "PDF"],
  ];
  return (
    <div style={{ display: "flex", gap: 8 }}>
      {choices.map(([format, Icon, label, name]) => (
        <button
          key={format}
          type="button"
          className="rp-btn rp-btn--primary"
          disabled={disabled || !!busy}
          title="Uses the time range and filters shown on screen"
          onClick={() => onPick(format)}
          style={{ height: 40, padding: "0 16px" }}
        >
          {busy === format ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Icon size={16} aria-hidden="true" />}
          {busy === format ? `Making ${name}…` : label}
        </button>
      ))}
    </div>
  );
}
