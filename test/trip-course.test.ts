import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { courseStep, type OpenCourse } from "../lib/client/tripCourse";
import type { Trip } from "../lib/client/types";

const t = (place_id: string, departure_time: string) => ({ stop_name: place_id, place_id, departure_time, index: 0 });
const open: OpenCourse = { line: "1", direction: "Dworzec", first: t("A", "10:00") };
const same: Trip = { line: { name: "1" }, direction: "Dworzec", times: [t("A", "10:00"), t("B", "10:05")] };
const next: Trip = { line: { name: "1" }, direction: "Osiedle", times: [t("B", "10:40")] };

describe("courseStep", () => {
  it("applies the same course and resets the count", () => {
    assert.deepEqual(courseStep(open, same, 1, true), { apply: true, adopt: false, misses: 0, end: false });
  });

  it("drops the vehicle's next course and ends after the second in a row", () => {
    const one = courseStep(open, next, 0, true);
    assert.deepEqual(one, { apply: false, adopt: false, misses: 1, end: false });
    assert.deepEqual(courseStep(open, next, one.misses, true), { apply: false, adopt: false, misses: 2, end: true });
    // same direction, another first departure
    assert.equal(courseStep(open, { ...same, times: [t("A", "11:00")] }, 0, true).apply, false);
  });

  it("a single flap between matching answers never ends the refresh", () => {
    let misses = 0;
    for (const ans of [next, same, next, same]) {
      const r = courseStep(open, ans, misses, true);
      assert.equal(r.end, false);
      misses = r.misses;
    }
    assert.equal(misses, 0);
  });

  it("a trip opened without times adopts the first answer that brings them", () => {
    const empty: OpenCourse = { line: "1", direction: "", first: undefined };
    assert.deepEqual(courseStep(empty, next, 0, true), { apply: true, adopt: true, misses: 0, end: false });
    assert.deepEqual(courseStep(empty, { line: { name: "1" } }, 0, true), { apply: true, adopt: false, misses: 0, end: false });
  });

  it("an exec id naming one course (KB, MZK) always applies", () => {
    assert.deepEqual(courseStep(open, next, 1, false), { apply: true, adopt: false, misses: 0, end: false });
  });

  it("a field the answer lacks is no evidence of another course", () => {
    assert.equal(courseStep(open, { times: [t("A", "10:00")] }, 0, true).apply, true);
  });
});
