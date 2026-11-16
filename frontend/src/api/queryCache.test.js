import test from "node:test";
import assert from "node:assert/strict";
import { fetchQuery, invalidateQueries, queryKey, setCacheOwner, getEntry } from "./queryCache";

const key = (u) => queryKey(`/portal/${u}/`, {});

test("identical requests made at the same time share one network call", async () => {
  setCacheOwner("a");
  let calls = 0;
  const fetcher = () => { calls += 1; return new Promise(r => setTimeout(() => r({ n: calls }), 5)); };
  const [x, y] = await Promise.all([fetchQuery(key("profile"), fetcher), fetchQuery(key("profile"), fetcher)]);
  assert.equal(calls, 1);
  assert.deepEqual(x, y);
});

test("a fresh result is served from cache and a stale or forced one is refetched", async () => {
  setCacheOwner("b");
  let calls = 0;
  const fetcher = async () => ({ n: ++calls });
  await fetchQuery(key("hospitals"), fetcher, { staleMs: 60_000 });
  await fetchQuery(key("hospitals"), fetcher, { staleMs: 60_000 });
  assert.equal(calls, 1);
  await fetchQuery(key("hospitals"), fetcher, { staleMs: 60_000, force: true });
  assert.equal(calls, 2);
  await fetchQuery(key("hospitals"), fetcher, { staleMs: 0 });
  assert.equal(calls, 3);
});

test("invalidating marks matching entries stale and leaves the others", async () => {
  setCacheOwner("c");
  const fetcher = async () => ({ ok: true });
  await fetchQuery(key("my-bookings"), fetcher);
  await fetchQuery(key("profile"), fetcher);
  invalidateQueries("/portal/my-bookings/");
  assert.equal(getEntry(key("my-bookings")).invalid, true);
  assert.equal(getEntry(key("profile")).invalid, false);
});

test("a failed request is not cached as data and can be retried", async () => {
  setCacheOwner("d");
  let calls = 0;
  const flaky = async () => { calls += 1; if (calls === 1) throw new Error("boom"); return { ok: true }; };
  await assert.rejects(fetchQuery(key("family"), flaky));
  assert.equal(getEntry(key("family")).data, undefined);
  assert.deepEqual(await fetchQuery(key("family"), flaky), { ok: true });
});

test("switching account drops everything cached for the previous one", async () => {
  setCacheOwner("e");
  await fetchQuery(key("profile"), async () => ({ who: "e" }));
  setCacheOwner("f");
  assert.equal(getEntry(key("profile")), null);
});
