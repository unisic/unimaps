import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { stopEntries, suggestStops } from "../lib/client/regionStops";
import type { Stop } from "../lib/client/types";

const stop = (id: string, name: string, o: Partial<Stop> = {}): Stop => ({ id, designator: id, name, lat: 50, lon: 19, ...o });
const names = (q: string, page: "bb" | "gzm" | "ks", entries: ReturnType<typeof stopEntries>, fav = "") =>
  suggestStops(entries, q, page, (s) => s.id === fav, () => null).map((h) => `${h.city}:${h.label}`);

describe("stopEntries", () => {
  it("groups a GTFS network's poles under the stop name, keeps Bielsko-Biała names whole", () => {
    assert.deepEqual(stopEntries([stop("gzm:1", "Katowice Dworzec 01")], "gzm").map((e) => e.label), ["Katowice Dworzec"]);
    assert.deepEqual(stopEntries([stop("7", "Osiedle 2")], "bb").map((e) => e.label), ["Osiedle 2"]);
  });
});

describe("suggestStops", () => {
  const bb = stopEntries([stop("1", "Dworzec"), stop("2", "Katowicka Szkoła")], "bb");
  const gzm = stopEntries(
    [stop("gzm:1", "Katowice Dworzec 01"), stop("gzm:2", "Katowice Dworzec 02"), stop("gzm:3", "Dworzec")],
    "gzm",
  );
  const ks = stopEntries([stop("ks:1", "Katowice", { rail: true }), stop("ks:2", "Dworzec")], "ks");
  const all = [...bb, ...gzm, ...ks];

  it("lists the page's stops first, then the other networks by match quality", () => {
    assert.deepEqual(names("kato", "bb", all), ["bb:Katowicka Szkoła", "gzm:Katowice Dworzec", "ks:Katowice"]);
    assert.deepEqual(names("kato", "ks", all), ["ks:Katowice", "bb:Katowicka Szkoła", "gzm:Katowice Dworzec"]);
    // a weak match of the page's own still precedes an exact one of another network
    assert.deepEqual(names("katowice", "gzm", all), ["gzm:Katowice Dworzec", "ks:Katowice"]);
  });

  it("merges one network's poles, never two networks' stops of the same name", () => {
    assert.deepEqual(names("dworzec", "gzm", all), ["gzm:Dworzec", "gzm:Katowice Dworzec", "bb:Dworzec", "ks:Dworzec"]);
  });

  it("keeps slots for the other networks when the page's stops would fill the list", () => {
    const many = stopEntries(Array.from({ length: 30 }, (_, i) => stop(`gzm:d${i}`, `Dworzec ${String.fromCharCode(65 + i)}x`)), "gzm");
    const got = names("dworzec", "gzm", [...many, ...bb, ...ks]);
    assert.equal(got.length, 10);
    assert.deepEqual(got.slice(8), ["bb:Dworzec", "ks:Dworzec"]);
    assert.equal(names("dworzec", "gzm", many).length, 10);
  });

  it("a favourite moves half a step up inside its network", () => {
    const two = stopEntries([stop("gzm:a", "Rynek Stary"), stop("gzm:b", "Rynek Nowy")], "gzm");
    assert.deepEqual(names("rynek", "gzm", two, "gzm:b"), ["gzm:Rynek Nowy", "gzm:Rynek Stary"]);
  });
});
