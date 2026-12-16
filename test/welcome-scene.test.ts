import assert from "node:assert/strict";
import { test } from "node:test";

import { bezierTimeAt, ride, track } from "../lib/client/welcomeScene";

test("track: a right-angle bend is an arc, the length counts it", () => {
  const t = track(
    [
      [0, 0],
      [100, 0],
      [100, 100],
    ],
    10,
    0,
  );
  assert.equal(t.d, "M0 0L90 0A10 10 0 0 1 100 10L100 100");
  assert.ok(Math.abs(t.len - (180 + (10 * Math.PI) / 2)) < 1e-9);
  // one stop in the middle of each straight run, on the run
  assert.deepEqual(
    t.stops.map((s) => [s.x, s.y]),
    [
      [45, 0],
      [100, 55],
    ],
  );
  assert.ok(Math.abs(t.stops[1].at - (90 + (10 * Math.PI) / 2 + 45)) < 1e-9);
});

test("track: a left turn sweeps the other way; stops near the hub are dropped", () => {
  const t = track(
    [
      [0, 0],
      [100, 0],
      [100, -100],
    ],
    10,
    60,
  );
  assert.match(t.d, /A10 10 0 0 0 100 -10/);
  assert.equal(t.stops.length, 1);
});

test("ride: keyTimes and keyPoints pair up, dwell at every stop, inbound runs backwards", () => {
  const t = track(
    [
      [0, 0],
      [300, 0],
    ],
    10,
    0,
  );
  const out = ride(t, 100, 1, false);
  const times = out.keyTimes.split(";").map(Number);
  const pts = out.keyPoints.split(";").map(Number);
  assert.equal(times.length, pts.length);
  assert.equal(out.keySplines.split(";").length, times.length - 1);
  assert.equal(times[0], 0);
  assert.equal(times.at(-1), 1);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] > times[i - 1]);
  // two stops (300 px / 150): 0, s1, s1, s2, s2, 1; 3 s of driving and 2 s of dwell
  assert.equal(pts.length, 6);
  assert.equal(pts[1], pts[2]);
  assert.equal(out.dur, 5);
  const back = ride(t, 100, 1, true);
  assert.equal(back.keyPoints.split(";")[0], "1");
  assert.equal(back.keyPoints.split(";").at(-1), "0");
});

test("bezierTimeAt: linear is identity, an ease-out reaches a point early", () => {
  for (const f of [0, 0.25, 0.5, 1]) assert.ok(Math.abs(bezierTimeAt(0, 0, 1, 1, f) - f) < 1e-4);
  const half = bezierTimeAt(0.3, 0.7, 0.4, 1, 0.5);
  assert.ok(half > 0 && half < 0.3, String(half));
  assert.ok(bezierTimeAt(0.3, 0.7, 0.4, 1, 0.9) > half);
});
