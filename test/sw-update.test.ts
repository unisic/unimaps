import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { controllerReplaced, entryScripts, ofBuild, updateWaiting } from "../lib/client/swUpdate";

/** "installing/waiting/active" slot states as logged; "-" = empty */
const reg = (slots: string) => {
  const [, waiting, active] = slots.split("/").map((s) => (s === "-" ? null : { state: s }));
  return { waiting, active };
};

describe("updateWaiting", () => {
  it("a first install replayed after it claimed the page (Firefox trace) never reads as an update", () => {
    for (const slots of ["installing/-/-", "-/installed/-", "-/-/activating", "-/-/activated"]) {
      assert.equal(updateWaiting(reg(slots)), false, slots);
    }
  });
  it("a new worker waiting beside the active one is an update", () => {
    assert.equal(updateWaiting(reg("-/installed/activated")), true);
    assert.equal(updateWaiting(reg("installing/installed/activated")), true);
  });
  it("an update still installing is not waiting yet", () => {
    assert.equal(updateWaiting(reg("installing/-/activated")), false);
  });
});

describe("controllerReplaced", () => {
  const first = { state: "activated" };
  const next = { state: "activated" };
  it("the first install's claim is no update, seen at start or not", () => {
    assert.equal(controllerReplaced(null, first), false);
    // a second tab opened mid-install: the controller is already set when the late controllerchange arrives
    assert.equal(controllerReplaced(first, first), false);
  });
  it("another tab's accepted update replaces the controller this page had", () => {
    assert.equal(controllerReplaced(first, next), true);
  });
  it("a controller going away is no update", () => {
    assert.equal(controllerReplaced(first, null), false);
  });
});

describe("ofBuild / entryScripts", () => {
  it("tells this build's worker from another's", () => {
    assert.equal(ofBuild("https://map.unisic.app/sw.js?v=mx98iwmj", "mx98iwmj"), true);
    assert.equal(ofBuild("https://map.unisic.app/sw.js?v=mx98ifvm", "mx98iwmj"), false);
    assert.equal(ofBuild("https://map.unisic.app/sw.js", "mx98iwmj"), false);
  });
  it("reads the hashed entry scripts of a built page", () => {
    const html = `<head><script type="module" crossorigin src="/assets/globals-eqdOA2jr.js"></script>
      <link rel="modulepreload" href="/assets/x-1.js"><script type="application/ld+json">{}</script>
      <script type="module" crossorigin="" src="/assets/static-CpFv8vTt.js"></script></head>`;
    assert.deepEqual(entryScripts(html), ["/assets/globals-eqdOA2jr.js", "/assets/static-CpFv8vTt.js"]);
  });
});
