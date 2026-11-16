/** hooks/usePortalQuery.js
 *  Drop-in replacement for useApi() on patient-portal GETs: same return shape
 *  ({ data, isLoading, error, refetch }) and the same response unwrapping, but identical requests made by
 *  different components share one network call and one cached result (see api/queryCache.js).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import apiClient from "../services/api.client";
import { fetchQuery, getEntry, queryKey, subscribe } from "../api/queryCache";
import { unwrap } from "../api/http";

export function usePortalQuery(url, { params = {}, skip = false, staleMs = 30_000, pollMs = 0 } = {}) {
  const paramsKey = JSON.stringify(params);
  const key = url ? queryKey(url, params) : null;
  const stableParams = useRef(params); stableParams.current = params;

  const [, force] = useState(0);
  const load = useCallback((opts = {}) => {
    if (!key || skip) return Promise.resolve();
    return fetchQuery(key, () => apiClient.get(url, { params: stableParams.current }).then(unwrap), { staleMs, force: !!opts.force })
      .catch(() => {}); // the error is stored on the entry and returned below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, skip, staleMs]);

  useEffect(() => {
    if (!key || skip) return undefined;
    const off = subscribe(key, () => {
      force(n => n + 1);
      const e = getEntry(key);
      if (e && e.invalid && !e.promise) load(); // invalidated: refetch now
    });
    load();
    return off;
  }, [key, skip, load]);

  useEffect(() => {
    if (!pollMs || !key || skip) return undefined;
    const tick = () => { if (!document.hidden) load({ force: true }); };
    const id = setInterval(tick, pollMs);
    const onVisible = () => { if (!document.hidden) load({ force: true }); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", onVisible); };
  }, [pollMs, key, skip, load]);

  const e = key ? getEntry(key) : null;
  return {
    data: e && e.data !== undefined ? e.data : null,
    isLoading: !skip && !!key && (!e || (e.data === undefined && !e.error)),
    error: e?.error || null,
    refetch: (opts) => load({ force: true, ...opts }),
    paramsKey,
  };
}

export default usePortalQuery;
