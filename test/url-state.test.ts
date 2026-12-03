import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { buildSearch, historyStep, parseUrlState } from "../lib/client/urlState";

describe("parseUrlState", () => {
  it("reads stop/exec/trip/map", () => {
    const s = parseUrlState("?stop=19132%3A39688&exec=1:2&map=49.82196,19.04575,13");
    assert.equal(s.stop, "19132:39688");
    assert.equal(s.exec, "1:2");
    assert.equal(s.trip, null);
    assert.deepEqual(s.map, { lat: 49.82196, lon: 19.04575, zoom: 13 });
  });

  it("drops invalid parts without failing the rest", () => {
    const s = parseUrlState(`?stop=${"x".repeat(65)}&map=999,19,13&trip=42`);
    assert.equal(s.stop, null);
    assert.equal(s.map, null);
    assert.equal(s.trip, "42");
  });

  it("rejects out-of-range zoom or invalid lat/lon bounds", () => {
    assert.equal(parseUrlState("?map=49.8,19.0,25").map, null);
    assert.equal(parseUrlState("?map=49.8,19.0,2").map, null);
    assert.equal(parseUrlState("?map=91,19.0,13").map, null);
    assert.equal(parseUrlState("?map=-91,19.0,13").map, null);
    assert.equal(parseUrlState("?map=49.8,181,13").map, null);
    assert.equal(parseUrlState("?map=NaN,19.0,13").map, null);
    assert.equal(parseUrlState("?map=,19.0,13").map, null);
  });

  it("empty search -> all nulls", () => {
    assert.deepEqual(parseUrlState(""), { stop: null, exec: null, trip: null, map: null });
  });
});

describe("buildSearch", () => {
  it("round-trips through parseUrlState", () => {
    const s = {
      stop: "19132:39688",
      exec: "19132:39688",
      trip: null,
      map: { lat: 49.82196, lon: 19.04575, zoom: 13 },
    };
    assert.deepEqual(parseUrlState(buildSearch(s)), s);
  });

  it("exec wins over trip; empty state -> empty string", () => {
    assert.match(buildSearch({ stop: null, exec: "e", trip: "t", map: null }), /exec=e/);
    assert.doesNotMatch(buildSearch({ stop: null, exec: "e", trip: "t", map: null }), /trip=/);
    assert.equal(buildSearch({ stop: null, exec: null, trip: null, map: null }), "");
  });
});

/** Runs MapApp's sync over a sequence of sheet depths, carrying the counters; returns each step's action. */
function run(
  steps: { depth: number; overlays?: number; fromPop?: boolean; landing?: boolean; searchChanged?: boolean }[],
): { actions: string[]; pushed: number } {
  let prevDepth = 0;
  let prevOverlays = 0;
  let pushed = 0;
  let base = 0;
  const actions: string[] = [];
  for (const st of steps) {
    const overlays = st.overlays ?? 0;
    // onPop counts the entry the browser just popped before the sync runs
    if (st.fromPop) pushed = Math.max(0, pushed - 1);
    const r = historyStep({
      prevDepth,
      depth: st.depth,
      pushed,
      base,
      overlays,
      prevOverlays,
      fromPop: st.fromPop ?? false,
      landing: st.landing ?? false,
      searchChanged: st.searchChanged ?? true,
    });
    actions.push(r.action === "back" ? `back${r.steps}` : r.action);
    ({ pushed, base } = r);
    prevDepth = st.depth;
    prevOverlays = overlays;
  }
  return { actions, pushed };
}

describe("historyStep", () => {
  it("stop (or journey), trip over it, close the trip, close the stop: one entry each, unwound one by one", () => {
    assert.deepEqual(run([{ depth: 1 }, { depth: 2 }, { depth: 1 }, { depth: 0 }]), {
      actions: ["push", "push", "back1", "back1"],
      pushed: 0,
    });
  });

  it("a trip opened from the map is one entry: closing it goes back once", () => {
    assert.deepEqual(run([{ depth: 2 }, { depth: 0 }]), { actions: ["push", "back1"], pushed: 0 });
  });

  it("a trip replaced by a stop (or nearby, line, address) hands its entry over instead of going back", () => {
    assert.deepEqual(run([{ depth: 2 }, { depth: 1 }]), { actions: ["push", "replace"], pushed: 1 });
    assert.deepEqual(run([{ depth: 2 }, { depth: 1, overlays: 1 }]).actions, ["push", "replace"]);
  });

  it("a same-URL overlay pushes and unwinds", () => {
    assert.deepEqual(run([{ depth: 1 }, { depth: 2, overlays: 1, searchChanged: false }, { depth: 1, searchChanged: false }]), {
      actions: ["push", "push", "back1"],
      pushed: 1,
    });
  });

  it("landing on a deep link replaces the URL and pushes nothing, even when the search is not canonical", () => {
    assert.deepEqual(run([{ depth: 1, landing: true }]), { actions: ["replace"], pushed: 0 });
    assert.deepEqual(run([{ depth: 2, landing: true, searchChanged: false }]), { actions: ["none"], pushed: 0 });
    // a landed trip replaced by a stop: the stop keeps the landing entry
    assert.deepEqual(run([{ depth: 2, landing: true }, { depth: 1 }]), { actions: ["replace", "replace"], pushed: 0 });
  });

  it("a trip opened over a landed stop unwinds to it: the stop keeps the entry the page was entered with", () => {
    assert.deepEqual(run([{ depth: 1, landing: true }, { depth: 2 }, { depth: 1 }]), {
      actions: ["replace", "push", "back1"],
      pushed: 0,
    });
  });

  it("after the landed sheet closes, a trip replaced by a stop hands its entry over again", () => {
    assert.deepEqual(run([{ depth: 1, landing: true }, { depth: 0 }, { depth: 2 }, { depth: 1 }]).actions, [
      "replace",
      "replace",
      "push",
      "replace",
    ]);
  });

  it("a trip and its dialog replaced by a journey in one step keep exactly one entry", () => {
    // bus tap, route dialog over the trip, a connection picked: closing the journey then leaves no orphan entry
    assert.deepEqual(
      run([{ depth: 2 }, { depth: 3, overlays: 1, searchChanged: false }, { depth: 1 }, { depth: 0 }]),
      { actions: ["push", "push", "back1", "back1"], pushed: 0 },
    );
  });

  it("a popstate close never pushes, and goes back only past entries no sheet owns", () => {
    assert.deepEqual(run([{ depth: 1 }, { depth: 0, fromPop: true }]), { actions: ["push", "replace"], pushed: 0 });
    // stop, trip over it: back closes the trip only, the stop keeps its entry
    assert.deepEqual(run([{ depth: 1 }, { depth: 2 }, { depth: 1, fromPop: true }]), {
      actions: ["push", "push", "replace"],
      pushed: 1,
    });
  });

  it("a bus tapped from nearby or a line sheet: back closes all, the leftover entry is unwound", () => {
    // nearby (or line) 1, its sheet replaced by the trip in one flush (2), back closes the trip to 0
    const popped = run([{ depth: 1 }, { depth: 2 }, { depth: 0, fromPop: true }]);
    assert.deepEqual(popped, { actions: ["push", "push", "back1"], pushed: 0 });
    // the next bus opened and closed with the X is balanced: one entry, one step back
    assert.deepEqual(run([{ depth: 1 }, { depth: 2 }, { depth: 0, fromPop: true }, { depth: 2 }, { depth: 0 }]), {
      actions: ["push", "push", "back1", "push", "back1"],
      pushed: 0,
    });
    // from the search panel, a same-URL overlay, the same
    assert.deepEqual(run([{ depth: 1, overlays: 1, searchChanged: false }, { depth: 2 }, { depth: 0, fromPop: true }]), {
      actions: ["push", "push", "back1"],
      pushed: 0,
    });
  });

  it("back to a landed deep link never unwinds past the entry the page was entered with", () => {
    assert.deepEqual(run([{ depth: 1, landing: true }, { depth: 2 }, { depth: 1, fromPop: true }]), {
      actions: ["replace", "push", "replace"],
      pushed: 0,
    });
  });
});
