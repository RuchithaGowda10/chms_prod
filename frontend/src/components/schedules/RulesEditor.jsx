import { useState, useEffect, useRef } from "react";
import { RuleRow } from "./RuleRow";
import PaginationControls from "../common/PaginationControls";

/** The rule list of one schedule or template: add, edit, reorder, remove, and the payload the PATCH endpoint takes. */
export function useRules(kind, saved, resetKey) {
  const seed = () => (saved || []).map(r => ({ ...r, _key: `existing-${r.immunization_schedule_rule_id}` }));
  const [rules, setRules] = useState(seed);
  const [removedIds, setRemovedIds] = useState([]);

  useEffect(() => {
    setRules(seed());
    setRemovedIds([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-seed only when a different schedule is opened
  }, [resetKey]);

  return {
    rules,
    add: () => setRules(rs => [...rs, kind.emptyRule(rs.length ? Math.max(...rs.map(r => r.sort_order ?? 0)) + 1 : 0)]),
    update: (key, next) => setRules(rs => rs.map(r => (r._key === key ? next : r))),
    remove: (key) => setRules(rs => {
      const target = rs.find(r => r._key === key);
      if (target?.immunization_schedule_rule_id) setRemovedIds(ids => [...ids, target.immunization_schedule_rule_id]);
      return rs.filter(r => r._key !== key);
    }),
    move: (index, dir) => setRules(rs => {
      const to = index + dir;
      if (to < 0 || to >= rs.length) return rs;
      const next = [...rs];
      [next[index], next[to]] = [next[to], next[index]];
      return next.map((r, i) => ({ ...r, sort_order: i }));
    }),
    /** The first reason the rules can't be saved, or null. */
    error: () => rules.map(kind.ruleError).find(Boolean) || null,
    payload: () => [...rules.map(kind.rulePayload), ...removedIds.map(id => ({ id, _delete: true }))],
  };
}

export function RulesEditor({ kind, list }) {
  const sorted = [...list.rules].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const t = kind.text;
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const current = Math.min(page, totalPages);                    // a removed last row can leave the page past the end
  const start = (current - 1) * pageSize;
  const pagination = { total_pages: totalPages, total_count: sorted.length, has_next: current < totalPages, has_previous: current > 1 };

  // a new rule is added at the end: show it
  const before = useRef(sorted.length);
  useEffect(() => {
    if (sorted.length > before.current) setPage(Math.max(1, Math.ceil(sorted.length / pageSize)));
    before.current = sorted.length;
  }, [sorted.length, pageSize]);

  return (
    <section className="vr-list" aria-label={t.rules}>
      <div className="vr-list-head">
        <h3>{t.rules} <span className="vr-count">{sorted.length}</span></h3>
        <button type="button" className="btn-primary ad-btn" onClick={list.add}>{t.addRule}</button>
      </div>

      {sorted.length === 0 ? (
        <div className="vr-empty">{t.noRules}</div>
      ) : (
        <>
          <div className="vr-rows">
            {sorted.slice(start, start + pageSize).map((rule, i) => {
              const idx = start + i;
              return (
                <RuleRow
                  key={rule._key}
                  kind={kind}
                  rule={rule}
                  index={idx}
                  onChange={(next) => list.update(rule._key, next)}
                  onRemove={() => list.remove(rule._key)}
                  onMove={(dir) => list.move(idx, dir)}
                  isFirst={idx === 0}
                  isLast={idx === sorted.length - 1}
                />
              );
            })}
          </div>
          {sorted.length > 5 && (
            <PaginationControls pagination={pagination} page={current} pageSize={pageSize}
              onPageChange={setPage} onPageSizeChange={setPageSize} pageSizeOptions={[5, 10, 15, 20, 25]} />
          )}
        </>
      )}
    </section>
  );
}
