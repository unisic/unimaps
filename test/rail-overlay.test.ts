import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CITY, isPageCity, PAGE_CITIES, resolveCity, type City } from "../lib/client/city";
import { newerClock, ownFirst, padBBox, RAIL_NET, railNewsOn, railPollOn, stopsBBox } from "../lib/client/railOverlay";

/* the KS network's extent (output/gzm/ks/gtfs.zip, 2026-11-30: Zakopane to Zduńska Wola, Racibórz to Nowy Targ) */
const KS = { s: 49.3, w: 18.22, n: 51.61, e: 20.02 };

describe("rail overlay", () => {
  it("is the one rail network, never a page of its own", () => {
    const rail = (Object.keys(CITY) as City[]).filter((c) => CITY[c].rail);
    assert.deepEqual(rail, [RAIL_NET]);
    assert.ok(!PAGE_CITIES.includes(RAIL_NET));
    assert.equal(isPageCity(RAIL_NET), false);
    // ?city=ks, a ks: id or a stored "ks" open the stored city, else GZM
    assert.equal(resolveCity("?city=ks", null), "gzm");
    assert.equal(resolveCity("?city=ks", "rybnik"), "rybnik");
    assert.equal(resolveCity("?stop=ks%3Akatowice", null), "gzm");
    assert.equal(resolveCity("?stop=ks%3Akatowice", "bb"), "bb");
    assert.equal(resolveCity("?exec=ks%3A2_EN57AK_-224", "rybnik"), "rybnik");
    assert.equal(resolveCity("", "ks"), "gzm");
    // the rest as before
    assert.equal(resolveCity("?stop=1234", "gzm"), "bb");
    assert.equal(resolveCity("?stop=gzm%3A1", "bb"), "gzm");
    assert.equal(resolveCity("", null), null);
  });

  it("measures and pads a stop list's extent", () => {
    assert.equal(stopsBBox([]), null);
    assert.deepEqual(stopsBBox([{ lat: 50, lon: 19 }, { lat: 49, lon: 20 }, { lat: 49.5, lon: 18 }]), { s: 49, w: 18, n: 50, e: 20 });
    assert.deepEqual(padBBox({ s: 0, w: 0, n: 4, e: 8 }, 0.25), { s: -1, w: -2, n: 5, e: 10 });
  });

  it("polls the trains only while the padded view touches the network in a shown tab", () => {
    const katowice = { s: 50.2, w: 18.95, n: 50.3, e: 19.1 };
    assert.equal(railPollOn(katowice, KS, false), true);
    assert.equal(railPollOn(katowice, KS, true), false);
    assert.equal(railPollOn(null, KS, false), false);
    assert.equal(railPollOn(katowice, null, false), false);
    const warsaw = { s: 52.15, w: 20.9, n: 52.3, e: 21.1 };
    assert.equal(railPollOn(warsaw, KS, false), false);
    // just east of the network: the quarter of padding reaches it
    const east = { s: 50, w: 20.05, n: 50.2, e: 20.4 };
    assert.equal(railPollOn(east, KS, false), true);
    assert.equal(railPollOn({ s: 50, w: 20.2, n: 50.2, e: 20.5 }, KS, false), false);
  });

  it("joins the network's alerts on pages centred within 0.3 deg of it", () => {
    // the line to Zduńska Wola stretches the box north: Łódź is within it
    for (const c of ["bb", "gzm", "rybnik", "krakow", "czestochowa", "lodz"] as const) assert.equal(railNewsOn(CITY[c].center, KS), true, c);
    for (const c of ["warsaw", "wroclaw", "opole"] as const) assert.equal(railNewsOn(CITY[c].center, KS), false, c);
    assert.equal(railNewsOn(CITY.bb.center, null), false);
  });

  it("clocks a merged fleet by the newer poll", () => {
    const a = { recvPerf: 100, serverMs: 1 };
    const b = { recvPerf: 200, serverMs: 2 };
    assert.equal(newerClock(a, b), b);
    assert.equal(newerClock(b, a), b);
    assert.equal(newerClock(undefined, a), a);
    assert.equal(newerClock(a, undefined), a);
    assert.equal(newerClock(undefined, undefined), null);
  });

  it("lists the page's hits first and keeps places for the network's", () => {
    const own = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));
    assert.deepEqual(ownFirst(own(7), ["a", "b", "c"], 6), ["1", "2", "3", "4", "a", "b"]);
    assert.deepEqual(ownFirst(own(2), ["a", "b", "c", "d", "e"], 6), ["1", "2", "a", "b", "c", "d"]);
    assert.deepEqual(ownFirst(own(7), [], 6), own(6));
    assert.deepEqual(ownFirst(own(6), ["a"], 6), ["1", "2", "3", "4", "5", "a"]);
  });
});
