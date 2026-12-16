import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isXmasFleet, isXmasVehicle, stadiumPoints, xmasSeason } from "../lib/client/festive";

describe("Christmas livery", () => {
  it("runs from 1 December to 6 January", () => {
    assert.equal(xmasSeason(new Date(2026, 10, 30)), false);
    assert.equal(xmasSeason(new Date(2026, 11, 1)), true);
    assert.equal(xmasSeason(new Date(2027, 0, 6)), true);
    assert.equal(xmasSeason(new Date(2027, 0, 7)), false);
  });

  it("matches the live wire's ids and the fleet keys", () => {
    assert.equal(isXmasVehicle({ id: "mzk:5183460:221", operator: "MZK", side_number: "221" }, "bb", true), true);
    assert.equal(isXmasVehicle({ id: "kb:1:221", operator: "KB", side_number: "221" }, "bb", true), false);
    assert.equal(isXmasVehicle({ id: "rybnik:3_44", operator: "GZM", side_number: "44" }, "rybnik", true), true);
    assert.equal(isXmasVehicle({ id: "rybnik:3_JASTRZEBIE_44", operator: "GZM", side_number: "44" }, "rybnik", true), false);
    assert.equal(isXmasFleet("bb", "221", true), true);
    assert.equal(isXmasFleet("rybnik", "3_44", true), true);
    assert.equal(isXmasVehicle({ id: "gzm:104_3644", operator: "GZM", side_number: "3644" }, "gzm", true), true);
    assert.equal(isXmasVehicle({ id: "gzm:2_3644", operator: "GZM", side_number: "3644" }, "gzm", true), false);
    assert.equal(isXmasFleet("gzm", "104_3644", true), true);
    assert.equal(isXmasFleet("bb", "221", false), false);
  });

  it("spaces bulbs evenly on the stadium, a multiple of 3", () => {
    const pts = stadiumPoints(0, 0, 60, 26, 6);
    assert.equal(pts.length % 3, 0);
    for (const p of pts) {
      const cx = Math.min(Math.max(p.x, 13), 47);
      assert.ok(Math.abs(Math.hypot(p.x - cx, p.y - 13) - 13) < 1e-9, `${p.x},${p.y} off the outline`);
    }
  });
});
