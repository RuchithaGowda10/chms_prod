/** components/reports/ReportTable.jsx — the ledger's table: click a heading to sort, the totals pinned at the bottom. */
import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import PaginationControls from "../common/PaginationControls";
import { formatCell } from "./reportFormat";

/** One cell, written the way the ledger reads best: the date over the time, the patient over their UHID, the bill and the mode as small tags. */
function Cell({ column, row }) {
  const v = row[column.key];
  if (column.key === "when" && typeof v === "string") {
    const [date, time] = v.split(", ");
    return <><span className="rp-when">{date}</span>{time && <span className="rp-sub2">{time}</span>}</>;
  }
  if (column.key === "patient" && typeof v === "string") {
    const m = v.match(/^(.*) \(([^()]+)\)$/);
    return m ? <><span className="rp-strong">{m[1]}</span><span className="rp-sub2">{m[2]}</span></> : (v || "—");
  }
  if (column.key === "invoice" && v) return <span className="rp-tag">{v}</span>;
  if (column.key === "mode" && v) return <span className="rp-tag rp-tag--mode">{v}</span>;
  if (column.key === "reference") return v ? <span className="rp-ref">{v}</span> : <span className="rp-none">—</span>;
  if (column.key === "doctor") return v || <span className="rp-none">—</span>;
  return formatCell(v, column.kind);
}

export default function ReportTable({ table, title = "Payments", noun = "payment", empty }) {
  const [sort, setSort] = useState(null);                 // { key, dir }
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const columns = table.columns;

  const rows = useMemo(() => {
    if (!sort) return table.rows;
    // The rows arrive newest first, so the When column is sorted by that order: dates written as text would sort wrongly across months.
    if (sort.key === "when") return sort.dir === "asc" ? [...table.rows].reverse() : table.rows;
    const numeric = columns.find((c) => c.key === sort.key)?.kind !== "text";
    return [...table.rows].sort((a, b) => {
      const x = a[sort.key], y = b[sort.key];
      const cmp = numeric ? Number(x || 0) - Number(y || 0) : String(x ?? "").localeCompare(String(y ?? ""), undefined, { numeric: true });
      return sort.dir === "asc" ? cmp : -cmp;
    });
  }, [table.rows, columns, sort]);

  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, totalPages);
  const shown = rows.slice((current - 1) * pageSize, current * pageSize);
  const pagination = { total_pages: totalPages, total_count: rows.length, has_next: current < totalPages, has_previous: current > 1 };
  // a new search, filter or time range gives a new table: back to the first page
  useEffect(() => { setPage(1); }, [table.rows]);

  const toggle = (key) => { setPage(1); setSort((s) => (s?.key === key ? (s.dir === "asc" ? { key, dir: "desc" } : null) : { key, dir: "asc" })); };

  return (
    <section className="rp-card" aria-label={title}>
      <div className="rp-card-head">
        <h3>{title} <span className="rp-count" style={{ fontWeight: 400, marginLeft: 6 }}>{table.truncated ? `${table.truncated.shown} of ${table.truncated.total}` : table.rows.length} {table.rows.length === 1 && !table.truncated ? noun : `${noun}s`}</span></h3>
      </div>
      {table.rows.length === 0 ? empty : (
        <div className="rp-table-wrap">
          <table className="rp-table">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.key} className={c.kind === "text" ? "" : "num"} style={c.kind === "text" ? { textAlign: "left" } : undefined} onClick={() => toggle(c.key)}
                    aria-sort={sort?.key === c.key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                    {c.label}{sort?.key === c.key && (sort.dir === "asc" ? <ArrowUp size={12} style={{ marginLeft: 4, verticalAlign: -1 }} /> : <ArrowDown size={12} style={{ marginLeft: 4, verticalAlign: -1 }} />)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={i}>
                  {columns.map((c) => (
                    <td key={c.key} className={`${c.kind === "text" ? "" : "num"} rp-c-${c.key}`}>
                      <Cell column={c} row={r} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            {table.totals && (
              <tfoot>
                <tr>{columns.map((c) => <td key={c.key} className={c.kind === "text" ? "" : "num"}>{table.totals[c.key] === undefined ? "" : formatCell(table.totals[c.key], c.kind)}</td>)}</tr>
              </tfoot>
            )}
          </table>
          <PaginationControls pagination={pagination} page={current} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} />
        </div>
      )}
    </section>
  );
}
