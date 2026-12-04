import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { handoffFrom, releaseVelocity, rubberband, settleMs, shouldDismissSheet, topSheet, trackSheet } from "../components/sheet";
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
  // 1500 px/s downward: 15 px every 10 ms, then the finger holds at y 235 and lifts `hold` ms after the last move
  const flick = Array.from({ length: 10 }, (_, i) => ({ y: 100 + 15 * i, t: 1000 + 10 * i }));
  const lift = (hold: number) => releaseVelocity(flick, { y: 235, t: 1090 + hold });

  it("is the speed from the oldest sample of the last 80 ms to the release", () => {
    assert.equal(lift(0), 1500);
    // the oldest sample sits exactly 80 ms before the release (t 1050, y 175): it counts
    assert.equal(lift(40), 750);
    // the oldest sample in the window is 75 ms before the release (t 1050)
    assert.equal(lift(35), 800);
  });

  it("falls to 0 as the finger holds before lifting", () => {
    assert.deepEqual([0, 20, 40, 60, 79].map(lift), [1500, 1125, 750, 375, 0]);
    assert.equal(lift(81), 0);
    assert.equal(lift(400), 0);
  });

  it("needs one sample in the window, more than 8 ms before the release", () => {
    assert.equal(releaseVelocity([], { y: 30, t: 20 }), 0);
    assert.equal(releaseVelocity([{ y: 0, t: 0 }], { y: 30, t: 20 }), 1500);
    assert.equal(releaseVelocity([{ y: 0, t: 0 }], { y: 15, t: 10 }), 1500);
    assert.equal(releaseVelocity([{ y: 0, t: 0 }], { y: 10, t: 5 }), 0);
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

describe("sheet dismiss decision", () => {
  const peekV = 120;
  const project = (cur: number, vel: number) => cur - (vel / 1000) * 120;

  it("dismisses when slowly dragged past half of peek", () => {
    assert.equal(shouldDismissSheet(50, project(50, 0), peekV, 0), true);
    assert.equal(shouldDismissSheet(0, project(0, 0), peekV, 0), true);
    // a small nudge below peek still docks back at peek
    assert.equal(shouldDismissSheet(95, project(95, 0), peekV, 0), false);
  });

  it("dismisses on a downward flick past peek, without hijacking a flick from half to peek", () => {
    // short downward flick from peek
    assert.equal(shouldDismissSheet(90, project(90, 500), peekV, 500), true);
    // fast fling all the way down from half
    assert.equal(shouldDismissSheet(180, project(180, 1400), peekV, 1400), true);
    // normal flick from half down to peek stays docked at peek
    assert.equal(shouldDismissSheet(260, project(260, 900), peekV, 900), false);
  });

  it("cancels dismissal if the user reverses upward before lifting", () => {
    assert.equal(shouldDismissSheet(40, project(40, -300), peekV, -300), false);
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
