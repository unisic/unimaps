import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { describe, it } from "node:test";

import {
  agencyOfCompany,
  agencyStyle,
  BB_AGENCIES,
  FLEET_SLUGS,
  isForeignAgency,
  isZbSlug,
  lineAgency,
  sideAgency,
  ZB_CITIES,
  ZB_SLUGS,
  zbCityOf,
  type ZbCity,
} from "../lib/shared/cities";

describe("zbiorkom city registry", () => {
  it("every slug is a safe path segment with a name, agency, a Polish centre and a sane zoom", () => {
    assert.ok(ZB_SLUGS.length >= 50);
    assert.ok(ZB_SLUGS.includes("gzm"));
    for (const s of ZB_SLUGS) {
      const c = ZB_CITIES[s];
      assert.match(s, /^[a-zA-Z]+$/, s);
      assert.ok(c.name && c.agency, s);
      assert.equal(c.center.length, 2, s);
      assert.ok(c.center[0] > 49 && c.center[0] < 55 && c.center[1] > 14 && c.center[1] < 24.2, s);
      assert.ok(c.zoom >= 9 && c.zoom <= 14, s);
      const { fleet, agencies }: ZbCity = c;
      assert.ok(fleet === undefined || fleet === true, s);
      if (agencies) {
        assert.equal(Object.keys(agencies)[0], "default", s);
        for (const a of Object.values(agencies)) {
          assert.ok(a.name, s);
          assert.match(a.logo, /^\/[a-z-]+\.svg$/, s);
          assert.ok(existsSync(new URL(`../public${a.logo}`, import.meta.url)), a.logo);
        }
      }
    }
    assert.deepEqual(FLEET_SLUGS, ["gzm", "ks", "rybnik"]);
    assert.equal(new Set(ZB_SLUGS).size, ZB_SLUGS.length);
  });

  it("a city or line colour carries the pill's white line number at WCAG AA (4.5:1)", () => {
    const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    for (const s of ZB_SLUGS) {
      const { color, lineColors, agencies }: ZbCity = ZB_CITIES[s];
      const agencyColors = [agencies ?? {}, BB_AGENCIES].flatMap((all) => Object.values(all).map((a) => a.color));
      for (const hex of [color, ...Object.values(lineColors ?? {}), ...agencyColors]) {
        if (!hex) continue;
        assert.match(hex, /^#[0-9a-f]{6}$/, s);
        const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16) / 255));
        assert.ok(1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) >= 4.5, s);
      }
    }
  });

  it("agencyStyle: the wire's agency in a merged city, the first one when absent, null elsewhere", () => {
    assert.equal(agencyStyle("rybnik")?.name, "KM Rybnik");
    assert.equal(agencyStyle("rybnik", null)?.color, "#205fa6");
    assert.equal(agencyStyle("rybnik", "JASTRZEBIE")?.logo, "/mzk-jastrzebie-logo.svg");
    assert.equal(agencyStyle("rybnik", "OTHER"), null);
    assert.equal(agencyStyle("rybnik", "constructor"), null);
    assert.equal(agencyStyle("gzm"), null);
    assert.equal(agencyStyle("warsaw", "OTWOCK"), null);
    assert.equal(agencyStyle("bb"), null);
    assert.equal(agencyStyle("bb", "SKIBUS")?.name, "Skibus Szczyrk");
    assert.equal(agencyStyle("bb", "constructor"), null);
    for (const a of Object.values(BB_AGENCIES)) assert.ok(existsSync(new URL(`../public${a.logo}`, import.meta.url)), a.logo);
    // the city's own operator is the city's colour: an untagged rybnik thing looks as before
    assert.equal(agencyStyle("rybnik")?.color, ZB_CITIES.rybnik.color);
  });

  it("isForeignAgency / agencyOfCompany: a merged city's listed operators are its own", () => {
    assert.equal(isForeignAgency("rybnik", "JASTRZEBIE"), false);
    assert.equal(isForeignAgency("rybnik", undefined), false);
    assert.equal(isForeignAgency("warsaw", "OTWOCK"), true);
    assert.equal(isForeignAgency("warsaw", null), false);
    assert.equal(agencyOfCompany("rybnik", "MZK Jastrzębie-Zdrój"), "JASTRZEBIE");
    assert.equal(agencyOfCompany("rybnik", "KM Rybnik"), "default");
    assert.equal(agencyOfCompany("rybnik", "PKM Katowice"), undefined);
    assert.equal(agencyOfCompany("gzm", "PKM Katowice"), undefined);
    assert.equal(agencyOfCompany("bb", "MZK Bielsko-Biała"), undefined);
  });

  it("lineAgency / sideAgency: a live vehicle's line organiser in a merged city", () => {
    assert.equal(lineAgency("rybnik", "JASTRZEBIE", "L-1"), "PAWLOWICE");
    assert.equal(lineAgency("rybnik", "JASTRZEBIE", "J-1"), "JASTRZEBIE");
    assert.equal(lineAgency("rybnik", "JASTRZEBIE", "S-1"), "JASTRZEBIE");
    assert.equal(lineAgency("rybnik", "ZORY", "01"), "ZORY");
    assert.equal(lineAgency("rybnik", "JASTRZEBIE", "300"), "JASTRZEBIE");
    // KM Rybnik's own 1 and the server's organiser tags stay as they are
    assert.equal(lineAgency("rybnik", undefined, "1"), undefined);
    assert.equal(lineAgency("rybnik", "PAWLOWICE", "L-1"), "PAWLOWICE");
    assert.equal(lineAgency("warsaw", "OTWOCK", "L-1"), "OTWOCK");
    assert.equal(agencyStyle("rybnik", lineAgency("rybnik", "JASTRZEBIE", "L-2"))?.logo, "/pawlowice-logo.svg");
    assert.equal(agencyStyle("rybnik", lineAgency("rybnik", "ZORY", "01"))?.logo, "/bkm-zory-logo.svg");
    assert.equal(sideAgency("rybnik", "3_JASTRZEBIE_12"), "JASTRZEBIE");
    assert.equal(sideAgency("rybnik", "3_ZORY_12"), "ZORY");
    assert.equal(sideAgency("rybnik", "3_12"), undefined);
    assert.equal(sideAgency("rybnik", "3_PAWLOWICE_12"), undefined);
    assert.equal(sideAgency("gzm", "283_4285"), undefined);
    assert.equal(agencyOfCompany("rybnik", "BKM Żory"), "ZORY");
  });

  it("isZbSlug: own slugs only, never inherited properties", () => {
    assert.equal(isZbSlug("warsaw"), true);
    assert.equal(isZbSlug("bb"), false);
    assert.equal(isZbSlug("constructor"), false);
    assert.equal(isZbSlug("__proto__"), false);
    assert.equal(isZbSlug(null), false);
  });

  it("zbCityOf: the prefix before the first ':' when it is a slug", () => {
    assert.equal(zbCityOf("gzm:283_4285"), "gzm");
    assert.equal(zbCityOf("warsaw:3_1234"), "warsaw");
    assert.equal(zbCityOf("lodz:trip:with:colons"), "lodz");
    assert.equal(zbCityOf("mzk:13954"), null);
    assert.equal(zbCityOf("kb:0123"), null);
    assert.equal(zbCityOf("warsaw"), null);
    // no ':' at all: never the id minus its last character
    assert.equal(zbCityOf("gzm1"), null);
    assert.equal(zbCityOf(42), null);
    assert.equal(zbCityOf(null), null);
  });
});
