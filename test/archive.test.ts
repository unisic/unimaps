import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { archiveUrl, decodeHour, fixBefore, isArchiveCity, positionAt, readArchiveCity, shiftDate } from "../lib/client/archive";
import { replayDelayClass, type TrackHour } from "../lib/shared/archive";

const hour: TrackHour = {
  v: 1,
  date: "2026-12-03",
  hour: 10,
  vehicles: [
    {
      side: "2_101",
      label: "101",
      // 36000, 36030, 36060, 36400 (a 340 s gap), deltas
      t: [36000, 30, 30, 340],
      la: [5000000, 100, 100, 0],
      lo: [1900000, 0, 0, 0],
      d: [0, 60, null, 1300],
      segs: [
        { i: 0, line: "6", brigade: "6/01", dir: "Centrum" },
        { i: 3, line: "7", brigade: "7/02" },
      ],
    },
  ],
};

describe("replayDelayClass", () => {
  it("is green up to +5 min, yellow up to +20, orange beyond, grey without data", () => {
    assert.equal(replayDelayClass(-120), "ok");
    assert.equal(replayDelayClass(300), "ok");
    assert.equal(replayDelayClass(301), "warn");
    assert.equal(replayDelayClass(1200), "warn");
    assert.equal(replayDelayClass(1201), "late");
    assert.equal(replayDelayClass(null), "unknown");
  });
});

describe("track replay", () => {
  const [tr] = decodeHour(hour);

  it("decodes the deltas", () => {
    assert.deepEqual([...tr.t], [36000, 36030, 36060, 36400]);
    assert.deepEqual([...tr.lat], [50, 50.001, 50.002, 50.002]);
  });

  it("finds the fix before a time", () => {
    assert.equal(fixBefore(tr.t, 35999), -1);
    assert.equal(fixBefore(tr.t, 36030), 1);
    assert.equal(fixBefore(tr.t, 36399), 2);
  });

  it("interpolates inside a course", () => {
    const p = positionAt(tr, 36015)!;
    assert.equal(p.line, "6");
    assert.ok(Math.abs(p.lat - 50.0005) < 1e-9);
    assert.equal(p.delay, 30);
    // a null delay on one side keeps the known one
    assert.equal(positionAt(tr, 36045)!.delay, 60);
  });

  it("holds a vehicle briefly after its last fix, then drops it", () => {
    assert.equal(positionAt(tr, 36100)!.lat, 50.002);
    assert.equal(positionAt(tr, 36200), null);
  });

  it("never draws a line across a change of course", () => {
    const p = positionAt(tr, 36400)!;
    assert.equal(p.line, "7");
    assert.equal(p.delay, 1300);
  });
});

describe("archive urls", () => {
  it("adds the city only off BB", () => {
    assert.equal(archiveUrl("day", "bb", "2026-12-03"), "/api/archive/day?date=2026-12-03");
    assert.equal(archiveUrl("runs", "gzm", "2026-12-03", { op: "PKM Katowice" }), "/api/archive/runs?date=2026-12-03&op=PKM+Katowice&city=gzm");
  });

  it("keeps KB (the limited city) apart from the fleet cities", () => {
    assert.equal(archiveUrl("runs", "kb", "2026-12-03", { line: "120" }), "/api/archive/runs?city=kb&date=2026-12-03&line=120");
    assert.equal(readArchiveCity("?city=kb&widok=mapa"), "kb");
    assert.equal(readArchiveCity("?city=gzm"), "gzm");
    assert.ok(isArchiveCity("kb"));
    assert.ok(!isArchiveCity("krakow"));
  });

  it("shifts dates across a month", () => {
    assert.equal(shiftDate("2026-12-01", -1), "2026-11-30");
  });
});
