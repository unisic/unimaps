import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { calloutAnchors } from "../lib/client/journey";
import type { LatLng } from "../lib/client/types";

/** a straight run of `n` steps of 0.005° from `from`, `dLon` east per step (0 = due north) */
const run = (from: LatLng, n: number, dLon = 0): LatLng[] =>
  Array.from({ length: n + 1 }, (_, i): LatLng => [from[0] + i * 0.005, from[1] + i * dLon]);

describe("calloutAnchors", () => {
  it("puts two routes that share their first half on their own parts", () => {
    const shared = run([50, 19], 10);
    const east = [...shared, ...run([50.05, 19], 10, 0.005).slice(1)];
    const west = [...shared, ...run([50.05, 19], 10, -0.005).slice(1)];
    const [a, b] = calloutAnchors([[east], [west]]);
    assert.ok(a && a[1] > 19.01, `east route's callout on the shared stretch: ${a}`);
    assert.ok(b && b[1] < 18.99, `west route's callout on the shared stretch: ${b}`);
  });

  it("keeps the callouts of two routes on the very same road apart", () => {
    const leg = run([50, 19], 8);
    const [a, b] = calloutAnchors([[leg], [leg]]);
    assert.ok(a && b);
    assert.ok(Math.abs(a[0] - b[0]) > 0.015, `${a} ${b}`);
  });

  it("spreads four routes that share one leg and differ by twos in the next", () => {
    const first = run([50, 19], 10);
    const east = run([50.05, 19], 10, 0.005);
    const west = run([50.05, 19], 10, -0.005);
    const at = calloutAnchors([[first, east], [first, west], [first, east], [first, west]]);
    // the whole thing spans about 7.9 km: a callout reaches a fifth of that, and may give up half its reach
    for (let i = 0; i < at.length; i++)
      for (let j = i + 1; j < at.length; j++) {
        const [a, b] = [at[i], at[j]];
        assert.ok(a && b);
        assert.ok(Math.hypot((a[0] - b[0]) * 111_320, (a[1] - b[1]) * 71_500) > 900, `callouts ${i} and ${j} crowd: ${a} ${b}`);
      }
    // the first two take their own side, a twin route cannot hide where the other pair parts
    assert.ok(at[0] && at[0][1] > 19.01, `${at[0]}`);
    assert.ok(at[1] && at[1][1] < 18.99, `${at[1]}`);
  });

  it("puts a route alone at the first quarter of its longest leg", () => {
    const [a] = calloutAnchors([[run([50, 19], 2), run([50.02, 19], 8)]]);
    assert.ok(a);
    assert.ok(Math.abs(a[0] - 50.03) < 1e-9 && a[1] === 19, `${a}`);
  });

  it("skips a leg with one point, and gives null for a route with nothing to draw", () => {
    const [a, b, c] = calloutAnchors([[[[50, 19]], run([50.1, 19], 4)], [[[50, 19]]], []]);
    assert.ok(a && a[0] > 50.1 && a[0] < 50.12, `${a}`);
    assert.equal(b, null);
    assert.equal(c, null);
  });
});
