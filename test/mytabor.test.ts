import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

import { ZB_CITIES } from "../lib/shared/cities";
import { checkList, checkRoutes, lineOrganisers, mytaborIndex, mytaborJson, type MytaborRoute } from "../lib/mytabor";

const items = checkList(JSON.parse(fs.readFileSync("test/fixtures/mytabor-vehicleslist.json", "utf8")));

test("mytabor: KMR is the default agency, MZK and BKM are JASTRZEBIE owned by MZK and BKM, GZM's ZTM is dropped", () => {
  assert.deepEqual(mytaborIndex(items), {
    "rybnik:10": { model: "Solaris Urbino 12 hybrid", year: 2023, ac: true, carrier: "Komunikacja Miejska Rybnik", org: "default" },
    "rybnik:11": { model: "Solaris Urbino 12 hybrid", ac: true, org: "default" },
    "rybnik:12": { model: "Solaris Urbino 12 hybrid", year: 2023, ac: true, carrier: "Komunikacja Miejska Rybnik", org: "default" },
    "rybnik:JASTRZEBIE_1": { model: "Solaris Urbino 12 electric", year: 2026, ac: true, carrier: "Kłosok Żory", org: "BKM" },
    // BKM 10 never shadows KMR 10
    "rybnik:JASTRZEBIE_10": { model: "Solaris Urbino 12 electric", year: 2026, ac: true, carrier: "Kłosok Żory", org: "BKM" },
    "rybnik:JASTRZEBIE_103": { model: "Solaris Urbino 12 electric", year: 2026, ac: true, carrier: "MKA Jastrzębie-Zdrój", org: "JASTRZEBIE" },
    "rybnik:JASTRZEBIE_2159": { model: "SOR NB12", year: 2016, ac: true, carrier: "Kłosok Żory", org: "JASTRZEBIE" },
  });
});

test("mytabor: an MZK number wins over the same BKM number in either order", () => {
  const mzk = { fleetNumber: "7", feedId: "MZK", operator: "A", productionYear: 2020, model: "X", airConditioning: true };
  const bkm = { ...mzk, feedId: "BKM", operator: "B" };
  assert.equal(mytaborIndex([bkm, mzk])["rybnik:JASTRZEBIE_7"].carrier, "A");
  assert.equal(mytaborIndex([mzk, bkm])["rybnik:JASTRZEBIE_7"].carrier, "A");
});

test("mytabor: an MZK number with no data still keeps BKM's data off it", () => {
  const mzk = { fleetNumber: "7", feedId: "MZK", operator: null, productionYear: null, model: null, airConditioning: true };
  const bkm = { ...mzk, feedId: "BKM", operator: "B", model: "X" };
  assert.deepEqual(mytaborIndex([bkm, mzk]), {});
  assert.deepEqual(mytaborIndex([mzk, bkm]), {});
});

test("mytabor: a null number or feed is skipped, an inherited property is no feed", () => {
  const ok = { fleetNumber: "10", feedId: "KMR", operator: "A", productionYear: 2020, model: "X", airConditioning: true };
  const rows = checkList([ok, { ...ok, fleetNumber: null }, { ...ok, feedId: null }, { ...ok, feedId: "constructor" }, { ...ok, feedId: "__proto__" }]);
  assert.deepEqual(Object.keys(mytaborIndex(rows)), ["rybnik:10"]);
});

test("mytabor: the file is sorted, one vehicle per line, and parses back", () => {
  const body = mytaborJson(mytaborIndex(items));
  assert.equal(body, mytaborJson(mytaborIndex([...items].reverse())));
  assert.match(body, /^"rybnik:10":\{"ac":true,"carrier":"Komunikacja Miejska Rybnik","model":"Solaris Urbino 12 hybrid","org":"default","year":2023\},$/m);
  assert.equal(JSON.parse(body).vehicles["rybnik:JASTRZEBIE_103"].year, 2026);
});

test("mytabor: an answer of another shape fails", () => {
  assert.throws(() => checkList({ items: [] }));
  assert.throws(() => checkList([{ fleetNumber: 1, feedId: "KMR" }]));
  assert.throws(() => checkList([{ feedId: "KMR" }]));
});

const route = (feedId: string, routeShortName: string, routeCompany: string): MytaborRoute => ({ feedId, routeShortName, routeCompany });
const routes: MytaborRoute[] = [
  route("KMR", "10", "Komunikacja Miejska Rybnik"),
  route("MZK", "J-1", "MZK Jastrzębie-Zdrój"),
  route("MZK", "L-1", "Komunikacja gminna - Pawłowice"),
  route("MZK", "300", "MZK Jastrzębie-Zdrój"),
  route("SWIERKLANY", "J-1", "Komunikacja gminna - Świerklany"),
  route("BKM", "01", "BKM Żory"),
  // a feed no rybnik agency reads: its 10 and its unknown company never count
  route("pksraciborz", "10", "PKS Racibórz"),
  route("pksraciborz", "L-1", "PKS Racibórz"),
];

test("mytabor: a line's organiser is scoped to its agency's feeds, the gmina's own feed deciding J-1", () => {
  const want = { "rybnik:JASTRZEBIE:01": "BKM", "rybnik:JASTRZEBIE:J-1": "SWIERKLANY", "rybnik:JASTRZEBIE:L-1": "PAWLOWICE" };
  assert.deepEqual(lineOrganisers(routes), want);
  assert.deepEqual(Object.keys(lineOrganisers([...routes].reverse())), Object.keys(want));
  assert.deepEqual(lineOrganisers([...routes].reverse()), want);
});

test("mytabor: an unknown company or two for one line of a read feed fails", () => {
  assert.throws(() => lineOrganisers([...routes, route("MZK", "X-1", "Nowa gmina")]), /unknown company/);
  assert.throws(() => lineOrganisers([...routes, route("BKM", "01", "MZK Jastrzębie-Zdrój")]), /two companies/);
  assert.throws(() => checkRoutes([{ feedId: "MZK" }]));
});

test("mytabor: lib/shared/mytabor-lines.json names only cities.json rybnik agencies", () => {
  const lines: Record<string, string> = JSON.parse(fs.readFileSync("lib/shared/mytabor-lines.json", "utf8"));
  const agencies = ZB_CITIES.rybnik.agencies ?? {};
  for (const [k, org] of Object.entries(lines)) {
    const [city, agency] = k.split(":");
    assert.ok(city === "rybnik" && agencies[agency]?.feed, k);
    assert.ok(Object.hasOwn(agencies, org), k);
  }
  assert.equal(lines["rybnik:JASTRZEBIE:L-1"], "PAWLOWICE");
});
