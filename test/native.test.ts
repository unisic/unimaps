import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isOutdated, pageUrl, shareUrl } from "../lib/client/native";

describe("pageUrl", () => {
  it("names the page file in the app, keeping query and hash", () => {
    assert.equal(pageUrl("/brygady?city=gzm&tabor=5001#x", true), "/brygady.html?city=gzm&tabor=5001#x");
    assert.equal(pageUrl("/status", true), "/status.html");
    assert.equal(pageUrl("/prywatnosc#push", true), "/prywatnosc.html#push");
  });
  it("leaves the map, other paths, files and external links", () => {
    for (const p of ["/", "/?city=gzm", "/brygady.html?x=1", "/brygadyx", "/api/status", "https://github.com/unisic/unimaps"]) {
      assert.equal(pageUrl(p, true), p);
    }
  });
  it("changes nothing on the web", () => {
    assert.equal(pageUrl("/brygady?tabor=1", false), "/brygady?tabor=1");
  });
});

describe("shareUrl", () => {
  it("points a local page at the public site", () => {
    assert.equal(shareUrl("https://localhost/brygady.html?tabor=1#a", true), "https://map.unisic.app/brygady?tabor=1#a");
    assert.equal(shareUrl("https://localhost/index.html?stop=5", true), "https://map.unisic.app/?stop=5");
    assert.equal(shareUrl("https://localhost/?exec=7", true), "https://map.unisic.app/?exec=7");
    assert.equal(shareUrl("capacitor://localhost/status.html", true), "https://map.unisic.app/status");
  });
  it("leaves other origins and the web alone", () => {
    assert.equal(shareUrl("https://example.org/brygady.html", true), "https://example.org/brygady.html");
    assert.equal(shareUrl("https://localhost/brygady.html", false), "https://localhost/brygady.html");
  });
});

describe("isOutdated", () => {
  it("compares the build number with minBuild", () => {
    assert.equal(isOutdated("1", 2), true);
    assert.equal(isOutdated("2", 2), false);
    assert.equal(isOutdated("10", 9), false);
  });
  it("never flags on a missing or malformed value", () => {
    assert.equal(isOutdated("", 2), false);
    assert.equal(isOutdated("abc", 2), false);
    assert.equal(isOutdated("1", "2"), false);
    assert.equal(isOutdated("1", undefined), false);
  });
});
