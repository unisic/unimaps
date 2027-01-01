import assert from "node:assert/strict";
import { describe, it } from "node:test";

const store = new Map<string, string>();
Object.assign(globalThis, {
  window: {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  },
});
store.set(
  "kb:recentSearch",
  JSON.stringify([{ kind: "stop" }, { kind: "line", city: "atlantis", id: "1" }, null, { kind: "stop", designator: "7" }]),
);
store.set("kb:recentSearch:rybnik", "{not json");

// imported after the window stub: the store reads localStorage on first use
const recent = () => import("../lib/client/recentSearches");
const read = (key: string) => JSON.parse(store.get(key) ?? "null");

describe("recent searches store", () => {
  it("drops what does not parse; a broken city key reads empty", async () => {
    const { recentSearchesOf } = await recent();
    assert.deepEqual(recentSearchesOf("bb").current, [{ kind: "stop", designator: "7" }]);
    assert.deepEqual(recentSearchesOf("rybnik").current, []);
  });

  it("keeps the newest first, once each, at most 8, per city", async () => {
    const { pushRecentSearch } = await recent();
    for (let i = 0; i < 10; i++) pushRecentSearch("gzm", { kind: "line", city: "gzm", id: `L${i}` });
    pushRecentSearch("gzm", { kind: "line", city: "gzm", id: "L5" });
    pushRecentSearch("gzm", { kind: "line", city: "ks", id: "L5" });
    const saved = read("kb:recentSearch:gzm") as { city: string; id: string }[];
    assert.deepEqual(saved.map((r) => `${r.city}:${r.id}`), [
      "ks:L5", "gzm:L5", "gzm:L9", "gzm:L8", "gzm:L7", "gzm:L6", "gzm:L4", "gzm:L3",
    ]);
    assert.equal(read("kb:recentSearch").length, 4, "another city's list is left alone");
  });

  it("clears one city and leaves no key behind", async () => {
    const { clearRecentSearches, pushRecentSearch, recentSearchesOf } = await recent();
    pushRecentSearch("bb", { kind: "veh", city: "bb", side: "123" });
    clearRecentSearches("gzm");
    assert.equal(store.has("kb:recentSearch:gzm"), false);
    assert.deepEqual(recentSearchesOf("bb").current[0], { kind: "veh", city: "bb", side: "123" });
  });
});
