import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { handoffFrom, releaseVelocity, rubberband, settleMs, topSheet, trackSheet } from "../components/sheet";
import { easeSpring } from "../lib/client/motion";

describe("sheet settle duration", () => {
  it("is 2250 x distance / velocity, clamped to 200-450 ms", () => {
    assert.equal(settleMs(200, 1500), 300);
    assert.equal(settleMs(-200, -1500), 300);
    assert.equal(settleMs(100, 1500), 200);
    assert.equal(settleMs(400, 1500), 450);
  });

  it("leaves the finger at the finger's speed: --ease-spring starts at slope 2.25", () => {
    const distance = 200;
    const velocity = 1500;
    const ms = settleMs(distance, velocity);
    const h = 1e-4;
    const startSpeed = (distance * easeSpring(h)) / (h * ms); // px/ms
    assert.ok(Math.abs(startSpeed - velocity / 1000) / (velocity / 1000) < 0.01, `start ${startSpeed} px/ms`);
  });

  it("falls back to 350 ms without a meaningful velocity toward the target", () => {
    assert.equal(settleMs(200, 0), 350);
    assert.equal(settleMs(200, 49), 350);
    // 50 px/s and up counts: a slow push past the threshold takes the slow end of the clamp
    assert.equal(settleMs(200, 50), 450);
    assert.equal(settleMs(200, 60), 450);
    assert.equal(settleMs(200, -1500), 350);
    assert.equal(settleMs(0, 1500), 350);
  });
});

describe("sheet release velocity", () => {
  // 1500 px/s downward: 15 px every 10 ms
  const flick = Array.from({ length: 10 }, (_, i) => ({ y: 100 + 15 * i, t: 1000 + 10 * i }));
  const lastT = flick[flick.length - 1].t;

  it("is the speed over the last 80 ms before the release", () => {
    assert.equal(Math.round(releaseVelocity(flick, lastT)), 1500);
    assert.equal(Math.round(releaseVelocity(flick, lastT + 40)), 1500);
  });

  it("is 0 after a drag, a hold and a release", () => {
    assert.equal(releaseVelocity(flick, lastT + 400), 0);
    assert.equal(releaseVelocity(flick, lastT + 81), 0);
  });

  it("is 0 without two samples 8 ms apart", () => {
    assert.equal(releaseVelocity([], 0), 0);
    assert.equal(releaseVelocity([{ y: 0, t: 0 }], 0), 0);
    assert.equal(releaseVelocity([{ y: 0, t: 0 }, { y: 30, t: 5 }], 5), 0);
  });
});

describe("sheet rubber band", () => {
  it("follows less the further it goes, never past the overshoot", () => {
    assert.equal(rubberband(0, 800), 0);
    let prev = 0;
    for (const over of [10, 50, 200, 1000]) {
      const r = rubberband(over, 800, 0.3);
      assert.ok(r > prev && r < over, `${over} -> ${r}`);
      prev = r;
    }
  });
});

describe("sheet handoff", () => {
  const a = {} as HTMLElement;
  const b = {} as HTMLElement;

  it("starts from below when nothing was open", () => {
    assert.equal(handoffFrom(performance.now()), null);
    assert.equal(topSheet(), undefined);
  });

  it("starts from the newest mounted sheet, the one a covering sheet replaces", () => {
    const releaseA = trackSheet(() => a, () => 120);
    const releaseB = trackSheet(() => b, () => 40);
    assert.equal(handoffFrom(performance.now()), 40);
    assert.equal(topSheet(), b);
    releaseB();
    // b closed: a is on top again, and a sheet opening now replaces a
    assert.equal(topSheet(), a);
    assert.equal(handoffFrom(performance.now()), 120);
    releaseA();
    assert.equal(topSheet(), undefined);
  });

  it("starts from a sheet unmounted under 100 ms ago, from below after that", (t) => {
    t.mock.method(performance, "now", () => 5000);
    trackSheet(() => a, () => 217)();
    assert.equal(handoffFrom(5099), 217);
    assert.equal(handoffFrom(5100), null);
  });
});
