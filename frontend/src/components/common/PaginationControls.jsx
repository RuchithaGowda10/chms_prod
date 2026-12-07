/** components/common/PaginationControls.jsx — the one pager under every long list: "11–20 of 41", previous / next, and how many to show.
 *  It stays out of the way when everything fits on one page.
 *
 *    Server-paged list:  const { items, pagination, page, setPage, pageSize, setPageSize } = usePagedApi(url)  →  <PaginationControls … />
 *    List already here:  const [rows, pager] = useListPager(allRows, 10)  →  render rows, then {pager}
 */
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useClientPaging } from "../../hooks/usePagedApi";

const PAGE_SIZE_OPTIONS = [10, 20, 50];

export default function PaginationControls({
  pagination, page, pageSize, onPageChange, onPageSizeChange,
  pageSizeOptions = PAGE_SIZE_OPTIONS, label = "results",
}) {
  if (!pagination) return null;
  const { total_pages = 1, has_next = false, has_previous = false, total_count } = pagination;
  const sizes = pageSizeOptions.includes(pageSize) ? pageSizeOptions : [...pageSizeOptions, pageSize].sort((a, b) => a - b);
  // nothing to page through: no pager at all
  if (total_pages <= 1 && (typeof total_count !== "number" || total_count <= sizes[0])) return null;

  const from = typeof total_count === "number" && total_count > 0 ? (page - 1) * pageSize + 1 : null;
  const to = from != null ? Math.min(page * pageSize, total_count) : null;

  return (
    <nav className="pager" aria-label={`Pages of ${label}`}>
      <span className="pager-count" aria-live="polite">
        {from != null ? <><b>{from}–{to}</b> of {total_count}</> : <>Page {page} of {total_pages}</>}
      </span>
      <div className="pager-nav">
        <button type="button" className="btn-outline btn-sm" disabled={!has_previous} onClick={() => onPageChange(Math.max(1, page - 1))} aria-label="Previous page">
          <ChevronLeft size={16} aria-hidden="true" /> <span className="pager-word">Previous</span>
        </button>
        <span className="pager-page">Page {page} of {total_pages}</span>
        <button type="button" className="btn-outline btn-sm" disabled={!has_next} onClick={() => onPageChange(Math.min(total_pages, page + 1))} aria-label="Next page">
          <span className="pager-word">Next</span> <ChevronRight size={16} aria-hidden="true" />
        </button>
      </div>
      {onPageSizeChange && (
        <label className="pager-size">
          <span>Show</span>
          <select className="form-input" value={pageSize} onChange={e => { onPageSizeChange(Number(e.target.value)); onPageChange(1); }}>
            {sizes.map(n => <option key={n} value={n}>{n}</option>)}
          </select>
          <span>a page</span>
        </label>
      )}
    </nav>
  );
}

/** A list that is already in the browser, shown a page at a time: returns the rows for this page and the pager to put under them. */
export function useListPager(items, size = 10, label) {
  const { pageItems, pagination, page, setPage, pageSize, setPageSize } = useClientPaging(items || [], size);
  const pager = (
    <PaginationControls pagination={pagination} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={setPageSize} label={label} />
  );
  return [pageItems, pager];
}
