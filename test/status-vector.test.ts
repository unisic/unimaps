/* The server's golden /api/status body (a byte-identical copy of backend/tests/vectors/status_body.json) has every
   field the status page reads, in the shape lib/shared/status.ts declares. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { outageText } from "@/lib/client/outage";
import { addDays, isDay, levelOf, warsawDay } from "@/lib/client/statusDays";
import type { CityStatus, SourceStatus, StatusBody } from "@/lib/shared/status";

const body: StatusBody = JSON.parse(readFileSync("test/fixtures/vectors/status_body.json", "utf8"));
const CAUSES = ["offline", "no_vehicles", "unreachable", "bad_answer", "internal"];
const BLAMES = ["upstream", "ours"];
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function history(where: string, h: CityStatus | SourceStatus): void {
  assert.equal(levelOf(h.level), h.level, `${where}.level`);
  for (const w of ["h24", "d7", "d30", "d90"] as const) {
    const u = h.uptime?.[w];
    assert.ok(u === null || (isNum(u) && u >= 0 && u <= 100), `${where}.uptime.${w}`);
    assert.ok(isNum(h.downtime?.[w]), `${where}.downtime.${w}`);
  }
  const inc = h.incident;
  assert.ok(inc !== undefined, `${where}.incident`);
  if (inc) {
    assert.equal(typeof inc.id, "string");
    assert.ok(isNum(inc.since) && CAUSES.includes(inc.cause) && BLAMES.includes(inc.blame), `${where}.incident`);
  }
  assert.equal(h.days?.length, 90, `${where}.days`);
  for (const d of h.days ?? []) assert.ok(d.length === 5 && d.every((s) => isNum(s) && s >= 0), `${where}.days`);
}

test("the golden status body has every field the page reads", () => {
  assert.ok(isNum(body.checked_at) && body.sample_sec === 60);
  if (!isDay(body.days_from)) assert.fail("days_from");
  // days[89] is today in Warsaw
  assert.equal(addDays(body.days_from, 89), warsawDay(body.checked_at));
  assert.ok(body.cities.length > 0);
  const sourceIds = new Set<string>();
  for (const c of body.cities) {
    assert.equal(typeof c.city, "string");
    assert.equal(typeof c.name, "string");
    history(c.city, c);
    for (const s of c.sources) {
      assert.ok(typeof s.name === "string" && typeof s.id === "string" && typeof s.primary === "boolean", s.name);
      assert.ok(["ok", "empty", "down"].includes(s.state) && isNum(s.vehicles), s.name);
      assert.notEqual(s.level, "degraded", `${s.id}: a source is never degraded`);
      if (s.level === "down") assert.ok(CAUSES.includes(s.cause ?? ""), `${s.id}.cause`);
      if (s.blame === "ours") assert.ok(s.error === "internal" && s.cause === "internal", `${s.id}: ours`);
      history(s.id ?? s.name, s);
      sourceIds.add(s.id ?? "");
    }
    if (c.incident) assert.ok(c.sources.some((s) => s.primary && s.incident?.id === c.incident?.id), c.city);
  }
  assert.ok(body.incidents && body.incidents.length > 0);
  for (const i of body.incidents) {
    assert.ok(sourceIds.has(i.source) && body.cities.some((c) => c.city === i.city), i.id);
    assert.ok(isNum(i.start) && (i.end === null || isNum(i.end)) && typeof i.end_known === "boolean", i.id);
    assert.ok(isNum(i.down_sec) && CAUSES.includes(i.cause) && BLAMES.includes(i.blame), i.id);
  }
});

test("a day bar sums to the day's length, today to the time elapsed in Warsaw", () => {
  // the fixture's day is in summer time
  const midnight = Date.parse(`${warsawDay(body.checked_at)}T00:00:00+02:00`) / 1000;
  for (const c of body.cities) {
    for (const days of [c.days, ...c.sources.map((s) => s.days)]) {
      const sums = (days ?? []).map((d) => d.reduce((a, b) => a + b, 0));
      assert.ok(sums.slice(0, -1).every((s) => [82_800, 86_400, 90_000].includes(s)), c.city);
      assert.equal(sums.at(-1), body.checked_at - midnight, c.city);
    }
  }
});

test("the map's outage notice reads the full body too", () => {
  assert.equal(outageText(body, "bb", ""), "MZK: brak danych na żywo, awaria po stronie przewoźnika.");
  assert.equal(outageText(body, "gzm", ""), null);
});
