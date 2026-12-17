/**
 * The map canvases' "what is under this tap" scans (lib/client/vehicleHits.ts): more than one marker, vehicles and
 * stops together, opens the map picker, one opens that marker as before.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { hitsAt, stopsAt, type HitBox } from "../lib/client/vehicleHits";

const dot = (id: string, cx: number, cy: number): HitBox => ({ id, cx, cy, hw: 5, hh: 5, dot: true });
const pill = (id: string, cx: number, cy: number): HitBox => ({ id, cx, cy, hw: 24, hh: 10, dot: false });
const ids = (hs: HitBox[]) => hs.map((h) => h.id);

describe("hitsAt", () => {
  it("lists overlapping markers top-most first, each vehicle once", () => {
    // paint order: a, b, c, then a again (two layers carrying one vehicle); d is far away
    const hits = [dot("a", 100, 100), pill("b", 104, 102), dot("c", 98, 97), dot("a", 100, 100), dot("d", 300, 300)];
    assert.deepEqual(ids(hitsAt(hits, 4, 100, 100, true, 12)), ["a", "c", "b"]);
    // hits past `count` belong to an older frame
    assert.deepEqual(ids(hitsAt(hits, 2, 100, 100, true, 12)), ["b", "a"]);
  });

  it("caps the list", () => {
    const hits = Array.from({ length: 30 }, (_, i) => dot(`v${i}`, 50, 50));
    const got = hitsAt(hits, hits.length, 50, 50, false, 12);
    assert.equal(got.length, 12);
    assert.equal(got[0].id, "v29");
  });

  it("returns a lone hit alone and a miss as nothing", () => {
    const hits = [dot("a", 100, 100), dot("b", 140, 100)];
    assert.deepEqual(ids(hitsAt(hits, 2, 102, 101, false, 12)), ["a"]);
    assert.deepEqual(hitsAt(hits, 2, 120, 140, true, 12), []);
  });

  it("gives a finger more room than a mouse", () => {
    const hits = [dot("a", 100, 100), dot("b", 120, 100)];
    // 10 px from each: outside a mouse's 9 px, inside a finger's 16 px
    assert.deepEqual(hitsAt(hits, 2, 110, 100, false, 12), []);
    assert.deepEqual(ids(hitsAt(hits, 2, 110, 100, true, 12)), ["b", "a"]);
    // a pill's touch box is at least 40 x 36 px, its mouse box the pill plus 3 px
    const p = [pill("p", 0, 0)];
    assert.equal(hitsAt(p, 1, 0, 17, true, 12).length, 1);
    assert.equal(hitsAt(p, 1, 0, 17, false, 12).length, 0);
  });
});

describe("stopsAt", () => {
  // a regular stop's marker radius is 12.5 px, a finger adds 10
  const stop = (id: string, cx: number, cy: number) => ({ id, cx, cy, hitR: 12.5 });
  const sids = (ss: { id: string }[]) => ss.map((s) => s.id);

  it("lists the nearest stop, then the ones whose markers overlap it", () => {
    const drawn = [stop("a", 100, 100), stop("b", 115, 100), stop("c", 200, 200)];
    assert.deepEqual(sids(stopsAt(drawn, 3, 104, 100, true, 12)), ["a", "b"]);
    assert.deepEqual(sids(stopsAt(drawn, 3, 112, 100, true, 12)), ["b", "a"]);
    assert.deepEqual(sids(stopsAt(drawn, 3, 104, 100, true, 1)), ["a"]);
  });

  it("keeps a one-tap open for poles drawn apart, even when the finger reaches both", () => {
    // 30 px apart: the markers do not touch, the tap at 12 px is inside both 22.5 px finger circles
    const drawn = [stop("a", 100, 100), stop("b", 130, 100)];
    assert.deepEqual(sids(stopsAt(drawn, 2, 112, 100, true, 12)), ["a"]);
  });

  it("only counts a stop the point is on", () => {
    // b overlaps a, but a mouse at a's left edge is 23 px from b, past its 15.5 px
    const drawn = [stop("a", 100, 100), stop("b", 110, 100)];
    assert.deepEqual(sids(stopsAt(drawn, 2, 87, 100, false, 12)), ["a"]);
    assert.deepEqual(stopsAt(drawn, 2, 60, 100, true, 12), []);
  });

  it("puts the later painted stop first on a tie", () => {
    const drawn = [stop("a", 100, 100), stop("b", 100, 100)];
    assert.deepEqual(sids(stopsAt(drawn, 2, 100, 100, false, 12)), ["b", "a"]);
  });
});
