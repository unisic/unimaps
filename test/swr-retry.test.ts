import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { retryDelay } from "../lib/client/swr.svelte";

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
