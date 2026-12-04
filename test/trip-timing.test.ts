import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  clockActiveStop,
  computeEta,
  countdown,
  delayRule,
  minsToLeave,
  nowSecs,
  secsFromHHMM,
  serviceMinute,
  stopClock,
  stopDelay,
  stopVisitAt,
  stopVisitIndex,
  tripHeaderDelay,
  tripMark,
  wallElapsed,
} from "../lib/client/format";
import type { TripTime, TripView } from "../lib/client/types";
import { warsawDayTs } from "../lib/shared/departures";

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

describe("clockActiveStop anchored on the tapped row", () => {
  const D = "2026-05-12";
  const notStarted = { index: 0, isAtStop: true, progress: 0 };
  const course = (...stops: Array<[string, boolean]>) =>
    stops.map(([departure_time, here]) => time(here ? { designator: 123, departure_time } : { stop_name: "INNY", departure_time }));
  const hm = (clock: string) => secsFromHHMM(clock) as number;
  // what TripView does: the row's planned epoch (StopView: warsawDayTs of its table day) and one server epoch read
  const run = (times: TripTime[], table: string, dep: number, nowDay: string, nowClock: string) => {
    const planTs = warsawDayTs(table, dep) as number;
    const nowTs = warsawDayTs(nowDay, hm(nowClock)) as number;
    const now = nowSecs(new Date(nowTs * 1000));
    const index = stopVisitAt(times, stop, nowSecs(new Date(planTs * 1000)));
    return {
      index,
      guess: clockActiveStop(times, now, false),
      anchored: clockActiveStop(times, now, false, index >= 0 ? { index, elapsed: wallElapsed(planTs, nowTs) } : undefined),
    };
  };
  it("a 19:00 course opened at 01:30 from today's timetable has not started (the guess: over)", () => {
    const r = run(course(["18:50", false], ["19:00", true], ["20:00", false]), D, hm("19:00"), D, "01:30");
    assert.deepEqual(r.guess, { index: 2, isAtStop: true, progress: 1 });
    assert.deepEqual(r.anchored, notStarted);
  });
  it("a 04:30 course seen at 22:45 of its day is over (the guess: not started)", () => {
    const r = run(course(["04:30", true], ["05:30", false]), D, hm("04:30"), D, "22:45");
    assert.deepEqual(r.guess, notStarted);
    assert.deepEqual(r.anchored, { index: 1, isAtStop: true, progress: 1 });
  });
  it("yesterday's course on today's GZM table (00:05, shifted -24 h) tapped at 00:10 is running", () => {
    const r = run(course(["23:50", false], ["00:05", true], ["00:20", false]), D, hm("00:05"), D, "00:10");
    assert.equal(r.index, 1);
    assert.deepEqual(r.anchored, { index: 2, isAtStop: false, progress: 1 / 3 });
  });
  it("a later row at 23:58 of the previous day reads on that day", () => {
    const r = run(course(["23:50", false], ["23:58", true], ["00:20", false]), "2026-05-11", hm("23:58"), "2026-05-11", "23:54");
    assert.deepEqual(r.anchored, { index: 1, isAtStop: false, progress: 0.5 });
  });
  it("a course across midnight, tapped on either side of it", () => {
    const times = course(["23:40", true], ["23:55", false], ["00:10", true], ["00:25", false]);
    // the 23:40 visit from table D, seen before and after midnight
    assert.deepEqual(run(times, D, hm("23:40"), D, "23:50").anchored, { index: 1, isAtStop: false, progress: 2 / 3 });
    assert.deepEqual(run(times, D, hm("23:40"), "2026-05-13", "00:15").anchored, { index: 3, isAtStop: false, progress: 1 / 3 });
    // the 00:10 visit from table D+1 (the course shifted -24 h), seen before midnight
    const r = run(times, "2026-05-13", hm("00:10"), D, "23:50");
    assert.equal(r.index, 2);
    assert.deepEqual(r.anchored, { index: 1, isAtStop: false, progress: 2 / 3 });
  });
  it("a course serving the stop twice anchors on the tapped visit", () => {
    const times = course(["10:00", true], ["10:10", false], ["10:30", true], ["10:40", false]);
    assert.equal(run(times, D, hm("10:30"), D, "10:35").index, 2);
    assert.deepEqual(run(times, D, hm("10:30"), D, "10:35").anchored, { index: 3, isAtStop: false, progress: 0.5 });
    assert.deepEqual(run(times, D, hm("10:00"), D, "10:05").anchored, { index: 1, isAtStop: false, progress: 0.5 });
  });
  it("an unresolvable visit falls back to the guess", () => {
    const twice = course(["10:00", true], ["10:00", true], ["10:30", false]);
    const r = run(twice, D, hm("10:00"), D, "10:15");
    assert.equal(r.index, -1);
    assert.deepEqual(r.anchored, r.guess);
    assert.equal(run(course(["10:00", true], ["10:30", false]), D, hm("10:01"), D, "10:15").index, -1);
  });
  it("matches only the opened stop, on the minute the row shows", () => {
    // another stop of the course departs in the same minute
    assert.equal(run(course(["10:00", false], ["10:00", true], ["10:30", false]), D, hm("10:00"), D, "10:15").index, 1);
    // a course time with seconds (10:00:40) on a 10:00 row
    assert.equal(run(course(["10:00:40", true], ["10:30", false]), D, hm("10:00"), D, "10:15").index, 0);
    // a course time past 24:00 on the 00:05 row of the next day's table
    const late = course(["23:50", false], ["24:05", true], ["24:20", false]);
    assert.equal(run(late, "2026-05-13", hm("00:05"), "2026-05-13", "00:10").index, 1);
  });
  it("a course across midnight from yesterday's timetable, seen the next afternoon, is over (the guess: not started)", () => {
    const r = run(course(["23:50", true], ["00:20", false]), "2026-05-11", hm("23:50"), D, "14:00");
    assert.deepEqual(r.guess, notStarted);
    assert.deepEqual(r.anchored, { index: 1, isAtStop: true, progress: 1 });
  });
  it("reads a fractional server epoch to the second", () => {
    const from = warsawDayTs(D, hm("10:00")) as number;
    assert.ok(Math.abs(wallElapsed(from, from + 1800.4) - 1800.4) < 1e-6);
    assert.ok(Math.abs(wallElapsed(from + 0.6, from + 1800) - 1799.4) < 1e-6);
  });
  it("gains or loses no hour on the DST days (2026-03-29: 23 h, 2026-10-25: 25 h)", () => {
    for (const day of ["2026-03-29", "2026-10-25"]) {
      const r = run(course(["10:00", true], ["11:00", false]), day, hm("10:00"), day, "10:30");
      assert.deepEqual(r.anchored, { index: 1, isAtStop: false, progress: 0.5 });
      const night = run(course(["23:50", false], ["00:05", true], ["00:20", false]), day, hm("00:05"), day, "00:10");
      assert.deepEqual(night.anchored, { index: 2, isAtStop: false, progress: 1 / 3 });
    }
    // across the switch itself: 01:30 to 03:00 on the wall is 30 min of real time in March, 150 in October
    const across = course(["01:30", true], ["03:30", false]);
    for (const day of ["2026-03-29", "2026-10-25"]) {
      assert.deepEqual(run(across, day, hm("01:30"), day, "03:00").anchored, { index: 1, isAtStop: false, progress: 0.75 });
    }
    assert.equal(wallElapsed(warsawDayTs("2026-03-29", hm("01:30")) as number, warsawDayTs("2026-03-29", hm("03:00")) as number), 1.5 * H);
    assert.equal(wallElapsed(warsawDayTs("2026-10-25", hm("01:30")) as number, warsawDayTs("2026-10-25", hm("03:00")) as number), 1.5 * H);
  });
  it("without an anchor the guess is unchanged", () => {
    const times = course(["19:00", true], ["20:00", false]);
    assert.deepEqual(clockActiveStop(times, 1.5 * H, false, undefined), clockActiveStop(times, 1.5 * H, false));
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
