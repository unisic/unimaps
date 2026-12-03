import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { blitOrigin, snapPad, SpriteLru, spriteBox } from "../lib/client/canvasSprite";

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

describe("snapPad", () => {
  for (const r of RATIOS) {
    it(`gives an overscan pad of whole device pixels at ratio ${r}`, () => {
      for (const size of [412, 915, 1366, 1081]) {
        for (const pad of [0.15, 0.2]) {
          const p = snapPad(size, pad, r);
          // the canvas sits at -p CSS px from the container: a whole device pixel
          assert.ok(Math.abs(p * r - Math.round(p * r)) < 1e-9, `size ${size} pad ${pad} -> ${p}`);
          assert.ok(Math.abs(p - size * pad) <= 0.5 / r + 1e-9);
        }
      }
    });
  }
});

describe("byte-bounded sprite LRU", () => {
  const sprite = (w: number, h: number) => ({ canvas: { width: w, height: h } });

  it("evicts the least recently used entries of earlier passes once the summed bytes pass the bound", () => {
    const lru = new SpriteLru<ReturnType<typeof sprite>>(3 * 100 * 100 * 4);
    const a = sprite(100, 100);
    const b = sprite(100, 100);
    lru.beginPass();
    lru.set("a", a);
    lru.set("b", b);
    lru.set("c", sprite(100, 100));
    assert.equal(lru.bytes, 3 * 40_000);
    assert.equal(lru.size, 3);

    lru.beginPass();
    assert.equal(lru.get("a"), a); // a is now the most recent; b is the oldest
    lru.set("d", sprite(100, 100));
    assert.equal(lru.size, 3);
    assert.equal(lru.get("b"), undefined);
    assert.equal(b.canvas.width * b.canvas.height, 0, "an evicted canvas releases its backing store");
    assert.ok(lru.get("a"));
    assert.ok(lru.get("c"));
    assert.ok(lru.get("d"));
    assert.equal(lru.bytes, 3 * 40_000);

    // one big sprite pushes out as many sprites of earlier passes as it needs
    lru.beginPass();
    lru.set("big", sprite(200, 100));
    assert.equal(lru.bytes, 40_000 + 80_000);
    assert.equal(a.canvas.width, 0);
    assert.deepEqual(
      ["a", "c", "d", "big"].map((k) => lru.get(k) !== undefined),
      [false, false, true, true],
    );
  });

  it("evicts nothing a pass used, even above the bound, and trims the leftovers at the next pass", () => {
    const lru = new SpriteLru<ReturnType<typeof sprite>>(2 * 40_000);
    const all = ["a", "b", "c", "d", "e"].map((k) => [k, sprite(100, 100)] as const);
    lru.beginPass();
    for (const [k, s] of all) lru.set(k, s);
    assert.equal(lru.size, 5);
    assert.equal(lru.bytes, 5 * 40_000);
    for (const [k, s] of all) {
      assert.equal(lru.get(k), s);
      assert.equal(s.canvas.width, 100, `${k} kept its backing store`);
    }

    // every get above made its sprite part of this pass: a new one still evicts nothing
    lru.set("f", sprite(100, 100));
    assert.equal(lru.size, 6);

    lru.beginPass();
    assert.equal(lru.bytes, 2 * 40_000);
    assert.deepEqual(
      ["a", "b", "c", "d", "e", "f"].map((k) => lru.get(k) !== undefined),
      [false, false, false, false, true, true],
    );
    assert.deepEqual(
      all.map(([, s]) => s.canvas.width),
      [0, 0, 0, 0, 100],
    );
  });

  it("drops a lone sprite above the bound at the next pass, counts a replaced key once, releases on clear", () => {
    const lru = new SpriteLru<ReturnType<typeof sprite>>(1000);
    lru.beginPass();
    lru.set("a", sprite(10, 10));
    lru.beginPass();
    const huge = sprite(100, 100);
    lru.set("huge", huge);
    assert.equal(lru.size, 1);
    assert.equal(lru.get("huge"), huge);
    assert.equal(lru.bytes, 40_000);
    lru.beginPass();
    assert.equal(lru.size, 0);
    assert.equal(lru.bytes, 0);

    const small = sprite(10, 10);
    lru.set("s", sprite(10, 10));
    lru.set("s", small);
    assert.equal(lru.bytes, 400);
    lru.clear();
    assert.equal(lru.bytes, 0);
    assert.equal(lru.size, 0);
    assert.equal(small.canvas.width, 0);
  });
});
