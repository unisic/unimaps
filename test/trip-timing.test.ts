import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  clockActiveStop,
  computeEta,
  countdown,
  delayRule,
  minsToLeave,
  serviceMinute,
  stopClock,
  stopDelay,
  stopVisitIndex,
} from "../lib/client/format";
import type { TripTime, TripView } from "../lib/client/types";

const H = 3600;
const stop = { id: "123", designator: "P:9", name: "TESTOWA", lat: 0, lon: 0 };
const time = (over: Partial<TripTime>): TripTime => ({ stop_name: "TESTOWA", departure_time: "10:00", index: 0, ...over });
const view = (over: Partial<TripView>): TripView => ({
  gen: 1,
  isLive: true,
  status: "ready",
  note: null,
  line: "120",
  direction: "SZCZYRK",
  rawTimes: [],
  stops: [],
  vehicle: null,
  vti: null,
  stop: null,
  routed: null,
  execId: null,
  ...over,
});

describe("stopClock", () => {
  it("prints the plan plus the delay rounded like the caption (19:35 + 100 s = 19:37, '+2 min')", () => {
    assert.equal(stopClock(19 * H + 35 * 60, 100), "19:37");
    assert.equal(stopClock(19 * H + 35 * 60, -100), "19:33");
  });
  it("prints the plan inside the 60 s on-time band", () => {
    assert.equal(stopClock(19 * H + 35 * 60, 60), "19:35");
    assert.equal(stopClock(19 * H + 35 * 60, -59), "19:35");
    assert.equal(stopClock(19 * H + 35 * 60, null), "19:35");
  });
  it("wraps a post-midnight plan", () => {
    assert.equal(stopClock(24 * H + 10 * 60, 120), "00:12");
  });
});

describe("delayRule / stopDelay", () => {
  it("a KB vehicle with delay_src: its delay alone, null stays null", () => {
    assert.equal(delayRule({ delay_src: "unknown" }, false), "vehicle");
    assert.equal(delayRule({ delay_src: "gps" }, false), "vehicle");
    assert.equal(stopDelay("vehicle", 300, null), null);
    assert.equal(stopDelay("vehicle", 300, 60), 60);
  });
  it("a zbiorkom bus: the live delay first", () => {
    assert.equal(delayRule({}, true), "live");
    assert.equal(stopDelay("live", 300, 60), 60);
    assert.equal(stopDelay("live", 300, null), 300);
  });
  it("KB, MZK, rail: the stop's estimate first", () => {
    assert.equal(delayRule(null, false), "stop");
    assert.equal(stopDelay("stop", 300, 60), 300);
    assert.equal(stopDelay("stop", undefined, 60), 60);
    assert.equal(stopDelay("stop", undefined, undefined), null);
  });
});

describe("computeEta under a delay rule", () => {
  const trip = view({ stop, rawTimes: [time({ designator: 123, estimate: { time_diff: 300 } })] });
  it("a zbiorkom bus: the live delay wins over the stop's stale estimate, as in the row", () => {
    assert.equal(computeEta(trip, 36000, null, false, 120, "live"), "na Testowa: 10:02 (+2 min) · za 2 min");
  });
  it("delay_src unknown: no estimate comes back", () => {
    assert.equal(computeEta(trip, 36000, null, false, null, "vehicle"), "na Testowa: 10:00 · za 0 min");
  });
  it("prints the rounded clock, not the truncated one (+100 s = 10:02, '+2 min')", () => {
    const t = view({ stop, rawTimes: [time({ designator: 123, estimate: { time_diff: 100 } })] });
    assert.equal(computeEta(t, 36000), "na Testowa: 10:02 (+2 min) · za 2 min");
  });
});

describe("stopVisitIndex", () => {
  const times = [
    time({ designator: 123, departure_time: "10:00" }),
    time({ stop_name: "INNY", departure_time: "10:10" }),
    time({ designator: 123, departure_time: "10:30" }),
  ];
  it("live: the visit the vehicle has not passed", () => {
    assert.equal(stopVisitIndex(times, stop, 1, true), 2);
  });
  it("timetable or nothing ahead: the first visit", () => {
    assert.equal(stopVisitIndex(times, stop, 1, false), 0);
    assert.equal(stopVisitIndex([times[0], times[1]], stop, 1, true), 0);
    assert.equal(stopVisitIndex([times[1]], stop, 0, true), -1);
  });
});

describe("midnight in both directions", () => {
  it("a stop timed 24:10 viewed at 00:05 counts down", () => {
    assert.equal(countdown(24 * H + 600, 300), "5 min");
    assert.equal(minsToLeave(24 * H + 600, 300), 5);
  });
  it("a 00:10 to 00:40 course opened at 23:55 has not started", () => {
    const times = [{ departure_time: "00:10" }, { departure_time: "00:40" }];
    assert.deepEqual(clockActiveStop(times, 23 * H + 55 * 60, false), { index: 0, isAtStop: true, progress: 0 });
  });
  it("a course seen within 12 h of its middle after it ended is over", () => {
    const times = [{ departure_time: "08:00" }, { departure_time: "09:00" }];
    assert.deepEqual(clockActiveStop(times, 20 * H, false), { index: 1, isAtStop: true, progress: 1 });
  });
});

describe("serviceMinute", () => {
  it("today: the clock; yesterday's service after midnight: past 1440; else null", () => {
    assert.equal(serviceMinute("2025-03-02", "2025-03-02", 30), 30);
    assert.equal(serviceMinute("2025-03-01", "2025-03-02", 30), 1470);
    assert.equal(serviceMinute("2025-02-28", "2025-03-02", 30), null);
  });
});
