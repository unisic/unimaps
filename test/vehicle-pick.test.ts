/**
 * The fleet canvas's "which vehicles are under this tap" scan (lib/client/vehicleHits.ts): more than one opens
 * the vehicle picker, one opens that vehicle as before.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { hitsAt, type HitBox } from "../lib/client/vehicleHits";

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
