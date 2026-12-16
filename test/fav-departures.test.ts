import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { eachLimited, nextDepartures } from "../lib/client/favDepartures";
import type { DepartureRow } from "../lib/client/types";
import { indexVehicles } from "../lib/client/vehicleIndex";

const NOW = 1_800_000_000;
const row = (key: string, eta: number, extra: Partial<DepartureRow> = {}): DepartureRow => ({
  operator: "GZM",
  line_name: key,
  row_key: key,
  plan_ts: eta,
  eta_ts: eta,
  delay_sec: 0,
  ...extra,
});

describe("nextDepartures", () => {
  it("takes the first two by the canonical ETA, gone and cancelled ones not first", () => {
    const rows = [
      row("late", NOW + 600),
      row("gone", NOW - 600),
      row("cx", NOW + 60, { canceled: true }),
      row("soon", NOW + 120),
    ];
    const out = nextDepartures(rows, indexVehicles([]), NOW);
    assert.deepEqual(
      out.map((d) => d.key),
      ["soon", "late"],
    );
    assert.equal(out[0].timing.etaTs, NOW + 120);
  });
});

describe("eachLimited", () => {
  it("keeps at most `limit` calls in flight and visits every item once", async () => {
    let live = 0;
    let peak = 0;
    const seen: number[] = [];
    await eachLimited(
      [1, 2, 3, 4, 5, 6, 7, 8],
      3,
      async (n) => {
        live++;
        peak = Math.max(peak, live);
        await new Promise((r) => setTimeout(r, n % 3));
        seen.push(n);
        live--;
      },
      new AbortController().signal,
    );
    assert.equal(peak, 3);
    assert.deepEqual(
      seen.sort((a, b) => a - b),
      [1, 2, 3, 4, 5, 6, 7, 8],
    );
  });

  it("takes no new item after an abort", async () => {
    const ac = new AbortController();
    const seen: number[] = [];
    await eachLimited(
      [1, 2, 3, 4, 5],
      2,
      async (n) => {
        seen.push(n);
        if (n === 2) ac.abort();
      },
      ac.signal,
    );
    assert.deepEqual(seen, [1, 2]);
  });
});
