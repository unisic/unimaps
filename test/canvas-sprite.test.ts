import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { blitOrigin, SpriteLru, spriteBox } from "../lib/client/canvasSprite";

const RATIOS = [1, 1.25, 1.5, 2, 2.625, 3];

describe("device-pixel sprite geometry", () => {
  // the stop sprite (44 x 58, anchor 22, 36) and pills with odd widths and a half-pixel anchor
  const shapes = [
    { w: 44, h: 58, anchorX: 22, anchorY: 36 },
    { w: 83, h: 38, anchorX: 41.5, anchorY: 17.5 },
    { w: 59, h: 35, anchorX: 29.5, anchorY: 16 },
  ];

  for (const r of RATIOS) {
    it(`builds whole-pixel sprites and blits them at whole pixels at ratio ${r}`, () => {
      for (const s of shapes) {
        const box = spriteBox(s.w, s.h, s.anchorX, s.anchorY, r);
        for (const v of [box.W, box.H, box.ax, box.ay]) assert.ok(Number.isInteger(v), `${JSON.stringify(s)} -> ${v}`);
        assert.ok(box.W >= s.w * r && box.W < s.w * r + 1);
        assert.ok(box.H >= s.h * r && box.H < s.h * r + 1);
        // the build transform moves the anchor by at most half a device pixel
        assert.ok(Math.abs(box.ax - s.anchorX * r) <= 0.5);
        assert.ok(Math.abs(box.ay - s.anchorY * r) <= 0.5);
        for (const c of [0, 0.3, 17.5, 123.456, 411.99]) {
          const o = blitOrigin(c, box.ax, r);
          assert.ok(Number.isInteger(o), `origin ${o} for c ${c}`);
          // the anchor lands on the device pixel nearest to the CSS position
          assert.ok(Math.abs(o + box.ax - c * r) <= 0.5);
        }
      }
    });
  }
});

describe("byte-bounded sprite LRU", () => {
  const sprite = (w: number, h: number) => ({ canvas: { width: w, height: h } });

  it("evicts the least recently used entries once the summed bytes pass the bound", () => {
    const lru = new SpriteLru<ReturnType<typeof sprite>>(3 * 100 * 100 * 4);
    lru.set("a", sprite(100, 100));
    lru.set("b", sprite(100, 100));
    lru.set("c", sprite(100, 100));
    assert.equal(lru.bytes, 3 * 40_000);
    assert.equal(lru.size, 3);

    assert.ok(lru.get("a")); // a is now the most recent; b is the oldest
    lru.set("d", sprite(100, 100));
    assert.equal(lru.size, 3);
    assert.equal(lru.get("b"), undefined);
    assert.ok(lru.get("a"));
    assert.ok(lru.get("c"));
    assert.ok(lru.get("d"));
    assert.equal(lru.bytes, 3 * 40_000);

    // one big sprite pushes out as many old ones as it needs
    lru.set("big", sprite(200, 100));
    assert.equal(lru.bytes, 40_000 + 80_000);
    assert.deepEqual(
      ["a", "c", "d", "big"].map((k) => lru.get(k) !== undefined),
      [false, false, true, true],
    );
  });

  it("keeps the newest sprite even when it alone exceeds the bound, and counts a replaced key once", () => {
    const lru = new SpriteLru<ReturnType<typeof sprite>>(1000);
    lru.set("a", sprite(10, 10));
    lru.set("huge", sprite(100, 100));
    assert.equal(lru.size, 1);
    assert.ok(lru.get("huge"));
    assert.equal(lru.bytes, 40_000);

    lru.set("huge", sprite(10, 10));
    assert.equal(lru.bytes, 400);
    lru.clear();
    assert.equal(lru.bytes, 0);
    assert.equal(lru.size, 0);
  });
});
