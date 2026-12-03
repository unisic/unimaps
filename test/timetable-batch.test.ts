import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { LIVE_FETCH_TIMEOUT_MS } from "../lib/client/live-poll";
import { loadDay } from "../lib/client/timetable";

describe("loadDay: a day whose trips batch stopped early", () => {
  it("is a failed load, never cached: the next open fetches it again", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const urls: string[] = [];
    t.mock.method(globalThis, "fetch", (u: string, init?: RequestInit) => {
      urls.push(u);
      if (u.startsWith("/api/trips")) {
        return new Promise((_, rej) => init?.signal?.addEventListener("abort", () => rej(init.signal?.reason)));
      }
      return Promise.resolve(Response.json({ departures: [{ trip_id: "tt-batch-1", departure_time: "10:00" }] }));
    });
    const open = async () => {
      const p = loadDay("9001", "2026-10-28", new AbortController().signal, () => {});
      for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
      t.mock.timers.tick(LIVE_FETCH_TIMEOUT_MS);
      return p;
    };
    assert.deepEqual(await open(), { status: "error" });
    assert.deepEqual(await open(), { status: "error" });
    assert.equal(urls.filter((u) => u.includes("/timetable")).length, 2, "the half-resolved day was not cached");
    assert.equal(urls.filter((u) => u.startsWith("/api/trips")).length, 2);
  });
});
