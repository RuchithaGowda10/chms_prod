/** api/queryCache.js
 *  A tiny shared request cache for GET requests: de-duplicates in-flight requests, keeps the last
 *  result for `staleMs`, and tells every subscribed component when a result changes.
 *  Used by hooks/usePortalQuery.js so several pages asking for the same thing share one request.
 */

const entries = new Map(); // key -> { data, error, at, promise, subs:Set<fn> }

function entryFor(key) {
  let e = entries.get(key);
  if (!e) { e = { data: undefined, error: null, at: 0, invalid: false, promise: null, subs: new Set() }; entries.set(key, e); }
  return e;
}

export const queryKey = (url, params) => `${url}|${JSON.stringify(params || {})}`;

let owner = null;
/** Whoever the cached data belongs to. Switching to a different account drops everything cached for the previous one. */
export function setCacheOwner(id) {
  if (owner !== id) { entries.clear(); owner = id; }
}

export function getEntry(key) {
  return entries.get(key) || null;
}

export function subscribe(key, fn) {
  const e = entryFor(key);
  e.subs.add(fn);
  return () => { e.subs.delete(fn); };
}

const notify = (e) => e.subs.forEach(fn => fn());

/**
 * Returns the cached data when it is fresher than `staleMs`; otherwise fetches (once, even if many callers ask at
 * the same time). `force` skips the freshness check but still shares an in-flight request.
 */
export function fetchQuery(key, fetcher, { staleMs = 30_000, force = false } = {}) {
  const e = entryFor(key);
  if (e.promise) return e.promise;
  if (!force && e.data !== undefined && Date.now() - e.at < staleMs) return Promise.resolve(e.data);
  e.invalid = false;
  e.promise = fetcher()
    .then((data) => { e.data = data; e.error = null; e.at = Date.now(); return data; })
    .catch((err) => { e.error = err; throw err; })
    .finally(() => { e.promise = null; notify(e); });
  notify(e);
  return e.promise;
}

/** Marks matching entries stale so the next read refetches, and re-notifies subscribers so mounted hooks refetch now. */
export function invalidateQueries(match) {
  const test = typeof match === "function" ? match : (k) => k.includes(match);
  entries.forEach((e, k) => {
    if (!test(k)) return;
    e.at = 0;
    e.invalid = true;
    notify(e);
  });
}

export function clearQueryCache() {
  entries.clear();
}
