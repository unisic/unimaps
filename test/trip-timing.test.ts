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
  tripHeaderDelay,
  tripMark,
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
  it("a stop 12 to 24 h ahead prints its clock, not 'teraz' (22:00 seen at 08:00)", () => {
    assert.equal(countdown(22 * H, 8 * H), "22:00");
    assert.equal(countdown(22 * H, 22 * H + 120), "teraz");
    assert.equal(minsToLeave(22 * H, 8 * H), null);
  });
});

describe("clockActiveStop across midnight", () => {
  const notStarted = { index: 0, isAtStop: true, progress: 0 };
  const over = { index: 1, isAtStop: true, progress: 1 };
  const course = (a: string, b: string) => [{ departure_time: a }, { departure_time: b }];
  it("reads a course on the day of 'now' when no day's shift brings it near", () => {
    assert.deepEqual(clockActiveStop(course("22:00", "23:00"), 6 * H, false), notStarted);
    assert.deepEqual(clockActiveStop(course("05:00", "06:00"), 20 * H, false), over);
  });
  it("shifts a day when that puts 'now' next to the course", () => {
    assert.deepEqual(clockActiveStop(course("00:10", "00:40"), 23 * H + 55 * 60, false), notStarted);
    assert.deepEqual(clockActiveStop(course("23:00", "23:40"), 600, false), over);
  });
  it("a course across midnight is under way on both sides of it", () => {
    const times = course("23:50", "00:20");
    assert.deepEqual(clockActiveStop(times, 23 * H + 55 * 60, false), { index: 1, isAtStop: false, progress: 1 / 6 });
    assert.deepEqual(clockActiveStop(times, 300, false), { index: 1, isAtStop: false, progress: 0.5 });
  });
});

describe("clockActiveStop with the service date", () => {
  const notStarted = { index: 0, isAtStop: true, progress: 0 };
  const over = { index: 1, isAtStop: true, progress: 1 };
  const half = { index: 1, isAtStop: false, progress: 0.5 };
  const course = (a: string, b: string) => [{ departure_time: a }, { departure_time: b }];
  const on = (service: string, today: string) => ({ service, today });
  const today = on("2026-05-12", "2026-05-12");
  it("today's course is read plainly, where the undated guess folds a day", () => {
    // 19:00 opened at 01:30 from today's timetable: the guess reads it as yesterday's, over
    assert.deepEqual(clockActiveStop(course("19:00", "20:00"), 1.5 * H, false), over);
    assert.deepEqual(clockActiveStop(course("19:00", "20:00"), 1.5 * H, false, today), notStarted);
    // 04:30 at 22:45: the guess reads it as tomorrow's, not started
    assert.deepEqual(clockActiveStop(course("04:30", "05:30"), 22.75 * H, false), notStarted);
    assert.deepEqual(clockActiveStop(course("04:30", "05:30"), 22.75 * H, false, today), over);
    assert.deepEqual(clockActiveStop(course("10:00", "11:00"), 10.5 * H, false, today), half);
  });
  it("a later day's course has not started", () => {
    const tomorrow = on("2026-05-13", "2026-05-12");
    assert.deepEqual(clockActiveStop(course("00:10", "00:40"), 23 * H, false, tomorrow), notStarted);
    assert.deepEqual(clockActiveStop(course("23:00", "23:30"), 23.25 * H, false, tomorrow), notStarted);
  });
  it("an earlier day's course is over, unless yesterday's still runs past midnight", () => {
    const yesterday = on("2026-05-11", "2026-05-12");
    assert.deepEqual(clockActiveStop(course("23:00", "23:30"), 23.25 * H, false, yesterday), over);
    assert.deepEqual(clockActiveStop(course("23:50", "00:20"), 300, false, yesterday), half);
    assert.deepEqual(clockActiveStop(course("23:50", "24:20"), 300, false, yesterday), half);
    assert.deepEqual(clockActiveStop(course("23:50", "00:20"), H, false, yesterday), over);
    assert.deepEqual(clockActiveStop(course("23:50", "00:20"), 300, false, on("2026-05-10", "2026-05-12")), over);
  });
  it("today's course across midnight has not started before its first stop", () => {
    assert.deepEqual(clockActiveStop(course("23:50", "00:20"), 300, false, today), notStarted);
    assert.deepEqual(clockActiveStop(course("23:50", "00:20"), 23 * H + 55 * 60, false, today), {
      index: 1,
      isAtStop: false,
      progress: 1 / 6,
    });
  });
  it("counts whole days across the DST changes (2026-03-29 has 23 h, 2026-10-25 has 25 h)", () => {
    assert.deepEqual(clockActiveStop(course("23:50", "00:20"), 300, false, on("2026-03-28", "2026-03-29")), half);
    assert.deepEqual(clockActiveStop(course("04:30", "05:30"), 22.75 * H, false, on("2026-03-30", "2026-03-29")), notStarted);
    assert.deepEqual(clockActiveStop(course("04:30", "05:30"), 22.75 * H, false, on("2026-03-29", "2026-03-29")), over);
    assert.deepEqual(clockActiveStop(course("23:50", "00:20"), 300, false, on("2026-10-24", "2026-10-25")), half);
    assert.deepEqual(clockActiveStop(course("19:00", "20:00"), 1.5 * H, false, on("2026-10-25", "2026-10-25")), notStarted);
    assert.deepEqual(clockActiveStop(course("19:00", "20:00"), 1.5 * H, false, on("2026-10-24", "2026-10-25")), over);
  });
  it("an unreadable date falls back to the guess", () => {
    assert.deepEqual(clockActiveStop(course("19:00", "20:00"), 1.5 * H, false, on("12.05.2026", "2026-05-12")), over);
  });
});

describe("tripHeaderDelay", () => {
  it("delay_src unknown: withheld, the stop's estimate does not come back", () => {
    assert.equal(tripHeaderDelay({ delay: null, delay_src: "unknown" }, 300, false, false), null);
  });
  it("gps and gps-held: the vehicle's delay", () => {
    assert.equal(tripHeaderDelay({ delay: 120, delay_src: "gps" }, 300, false, false), 120);
    assert.equal(tripHeaderDelay({ delay: 120, delay_src: "gps-held" }, 300, false, false), 120);
  });
  it("no delay_src: the vehicle's, else the estimate", () => {
    assert.equal(tripHeaderDelay({ delay: 120 }, 300, false, false), 120);
    assert.equal(tripHeaderDelay({ delay: null }, 300, false, false), 300);
    assert.equal(tripHeaderDelay(null, undefined, false, false), null);
  });
  it("not started or cancelled: none", () => {
    assert.equal(tripHeaderDelay({ delay: 120 }, 300, true, false), null);
    assert.equal(tripHeaderDelay({ delay: 120, delay_src: "gps" }, 300, false, true), null);
  });
});

describe("tripMark", () => {
  it("a cancelled course wins over any live state", () => {
    assert.equal(tripMark(true, {}, true, false), "canceled");
    assert.equal(tripMark(true, null, false, true), "canceled");
  });
  it("a timetable-placed metro is no live fix", () => {
    assert.equal(tripMark(false, { scheduled: true }, true, false), "timetable");
    assert.equal(tripMark(undefined, { not_started: true }, true, false), "waiting");
    assert.equal(tripMark(undefined, {}, true, false), "live");
  });
  it("without coordinates: forecast or plan", () => {
    assert.equal(tripMark(undefined, { scheduled: true }, false, true), "predicted");
    assert.equal(tripMark(undefined, null, false, false), "plan");
  });
});

describe("serviceMinute", () => {
  it("today: the clock; yesterday's service after midnight: past 1440; else null", () => {
    assert.equal(serviceMinute("2025-03-02", "2025-03-02", 30), 30);
    assert.equal(serviceMinute("2025-03-01", "2025-03-02", 30), 1470);
    assert.equal(serviceMinute("2025-02-28", "2025-03-02", 30), null);
  });
});
