import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { pollDelay, retryDelay } from "../lib/client/swr.svelte";

describe("swr retryDelay: a failed poll always arms its retry", () => {
  it("is at least 2.5 s and at most the 60 s cap for every retry count and jitter", () => {
    for (const r of [0, 1e-9, 0.25, 0.5, 0.999999]) {
      for (let n = 0; n <= 12; n++) {
        const ms = retryDelay(n, () => r);
        assert.ok(ms >= 2500, `retries ${n}, rnd ${r}: ${ms} ms`);
        assert.ok(ms <= 60_000, `retries ${n}, rnd ${r}: ${ms} ms`);
      }
    }
  });

  it("doubles per failure, keeps the jitter, then stays at the cap", () => {
    assert.equal(retryDelay(0, () => 0), 2500);
    assert.equal(retryDelay(0, () => 0.5), 5000);
    assert.equal(retryDelay(1, () => 0.5), 10_000);
    assert.equal(retryDelay(2, () => 0), 10_000);
    assert.equal(retryDelay(6, () => 0), 60_000);
    assert.equal(retryDelay(40, () => 0), 60_000);
  });
});

describe("swr pollDelay: when the next poll runs (0 = none)", () => {
  const half = (): number => 0.5;
  it("no error: the refresh interval, 0 arms nothing", () => {
    assert.equal(pollDelay(5000, false, false, true, 0, half), 5000);
    assert.equal(pollDelay(0, false, false, true, 0, half), 0);
  });

  it("a retryable error backs off, whatever the interval", () => {
    assert.equal(pollDelay(900_000, true, true, true, 0, half), 5000);
    assert.equal(pollDelay(0, true, true, false, 2, half), 20_000);
  });

  it("a lasting error arms nothing before any data, keeps the interval once data is on screen", () => {
    assert.equal(pollDelay(5000, true, false, false, 0, half), 0);
    assert.equal(pollDelay(5000, true, false, true, 3, half), 5000);
  });
});
