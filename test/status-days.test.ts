import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  LEVEL_FILL,
  addDays,
  backAfterKey,
  affectedText,
  backAt,
  bannerLive,
  bannerOf,
  bannerOk,
  barDay,
  causeLine,
  causeText,
  cityLevel,
  dayIncidentLines,
  dayLevel,
  dayText,
  daysFor,
  fmtDay,
  fmtDuration,
  fmtPct,
  fmtTime,
  fmtWhen,
  incidentView,
  incidentsOn,
  lastedSec,
  levelOf,
  refreshDue,
  uptimeOf,
  warsawDay,
  windowOf,
  windowPct,
} from "@/lib/client/statusDays";
import type { CityStatus, DayTuple, Incident, Level, SourceStatus, StatusBody } from "@/lib/shared/status";

const golden: StatusBody = JSON.parse(readFileSync("test/fixtures/vectors/status_body.json", "utf8"));

test("a day's colour: 5 min down is down, less or 5 min degraded is degraded, a night never counts", () => {
  assert.equal(dayLevel([86_400, 0, 0, 0, 0]), "up");
  assert.equal(dayLevel([60_000, 0, 300, 26_100, 0]), "down");
  assert.equal(dayLevel([60_000, 0, 60, 26_340, 0]), "degraded");
  assert.equal(dayLevel([60_000, 300, 0, 26_100, 0]), "degraded");
  assert.equal(dayLevel([60_000, 299, 0, 26_101, 0]), "up");
  assert.equal(dayLevel([60, 0, 0, 0, 86_340]), "up");
  assert.equal(dayLevel([0, 0, 0, 86_400, 0]), "empty");
  assert.equal(dayLevel([0, 0, 0, 0, 86_400]), "nodata");
  assert.equal(dayLevel([0, 0, 0, 0, 0]), "nodata");
  // a quiet day half unknown (the server was down) is not called a night without service
  assert.equal(dayLevel([0, 0, 0, 3_600, 3_600]), "nodata");
  assert.equal(dayLevel([0, 0, 0, 7_200, 3_600]), "empty");
});

test("30, 60 or 90 days by viewport width", () => {
  assert.deepEqual([320, 390, 639, 640, 1023, 1024, 1440].map(daysFor), [30, 30, 30, 60, 60, 90, 90]);
});

test("a strip's pointer and keys pick days back from today, within the bars", () => {
  assert.equal(backAt(0, 300, 30), 29);
  assert.equal(backAt(299.9, 300, 30), 0);
  assert.equal(backAt(155, 300, 30), 14);
  assert.equal(backAt(-20, 300, 30), 29);
  assert.equal(backAt(340, 300, 30), 0);
  assert.equal(backAfterKey("ArrowLeft", 0, 29), 1);
  assert.equal(backAfterKey("ArrowDown", 0, 29), 1);
  assert.equal(backAfterKey("ArrowRight", 0, 29), 0);
  assert.equal(backAfterKey("ArrowUp", 5, 29), 4);
  assert.equal(backAfterKey("PageDown", 25, 29), 29);
  assert.equal(backAfterKey("PageDown", 3, 29), 10);
  assert.equal(backAfterKey("PageUp", 10, 29), 3);
  assert.equal(backAfterKey("Home", 3, 29), 29);
  assert.equal(backAfterKey("End", 3, 29), 0);
  // a day picked on 90 bars is still a day when the viewport narrows to 30
  assert.equal(backAfterKey("ArrowRight", 60, 29), 28);
  assert.equal(backAfterKey("Tab", 3, 29), null);
  assert.equal(backAfterKey("Enter", 3, 29), null);
});

test("uptime floors to 2 places and leaves out nights and missing data", () => {
  assert.equal(uptimeOf([[2, 0, 1, 0, 0]]), 66.66);
  assert.equal(uptimeOf([[9_999, 0, 1, 0, 0]]), 99.99);
  assert.equal(uptimeOf([[100, 0, 0, 50_000, 30_000]]), 100);
  assert.equal(uptimeOf([[0, 50, 50, 0, 0], [100, 0, 0, 0, 0]]), 75);
  assert.equal(uptimeOf([[0, 0, 0, 86_400, 0], [0, 0, 0, 0, 86_400]]), null);
  assert.equal(uptimeOf([]), null);
});

test("percentages in Polish; null is no data, never 0 or 100", () => {
  assert.equal(fmtPct(99.82), "99,82\u00a0%");
  assert.equal(fmtPct(100), "100\u00a0%");
  assert.equal(fmtPct(0), "0\u00a0%");
  assert.equal(fmtPct(33.3), "33,3\u00a0%");
  assert.equal(fmtPct(null), "brak danych");
  assert.equal(fmtPct(undefined), "brak danych");
  assert.equal(fmtPct(Number.NaN), "brak danych");
});

test("durations in Polish, rounded down to the minute", () => {
  assert.equal(fmtDuration(3_840), "1 godz. 4 min");
  assert.equal(fmtDuration(3_600), "1 godz.");
  assert.equal(fmtDuration(3_599), "59 min");
  assert.equal(fmtDuration(240), "4 min");
  assert.equal(fmtDuration(59), "poniżej 1 min");
  assert.equal(fmtDuration(0), "0 min");
  assert.equal(fmtDuration(Number.NaN), "0 min");
  assert.equal(fmtDuration(86_400 + 7_200 + 59), "1 dzień 2 godz.");
  assert.equal(fmtDuration(3 * 86_400), "3 dni");
});

test("a bar's date counts calendar days, the two DST days included", () => {
  assert.equal(addDays("2026-03-01", 28), "2026-03-29");
  assert.equal(addDays("2026-03-01", 29), "2026-03-30");
  assert.equal(addDays("2026-10-01", 24), "2026-10-25");
  assert.equal(addDays("2026-10-01", 25), "2026-10-26");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(fmtDay("2026-03-29", "short"), "niedz., 29 marca");
  assert.equal(fmtDay("2026-10-25", "long"), "niedziela, 25 października");
  assert.equal(fmtDay("2026-12-01"), "1 grudnia");
});

test("Warsaw days and times of epoch seconds around both DST switches", () => {
  const at = (iso: string) => Date.parse(iso) / 1000;
  assert.equal(warsawDay(at("2026-03-28T22:59:59Z")), "2026-03-28");
  assert.equal(warsawDay(at("2026-03-28T23:00:00Z")), "2026-03-29");
  assert.equal(warsawDay(at("2026-03-29T21:59:59Z")), "2026-03-29");
  assert.equal(warsawDay(at("2026-03-29T22:00:00Z")), "2026-03-30");
  assert.equal(warsawDay(at("2026-10-24T21:59:59Z")), "2026-10-24");
  assert.equal(warsawDay(at("2026-10-24T22:00:00Z")), "2026-10-25");
  assert.equal(warsawDay(at("2026-10-25T22:59:59Z")), "2026-10-25");
  assert.equal(warsawDay(at("2026-10-25T23:00:00Z")), "2026-10-26");
  assert.equal(fmtTime(at("2026-03-29T01:30:00Z")), "03:30");
  assert.equal(fmtTime(at("2026-10-25T01:30:00Z")), "02:30");
  assert.equal(fmtWhen(at("2026-12-03T17:02:00Z"), at("2026-12-03T22:59:00Z")), "18:02");
  assert.equal(fmtWhen(at("2026-12-03T17:02:00Z"), at("2026-12-03T23:00:00Z")), "3 grudnia, 18:02");
});

test("a day bar's text names its state, then the time lost and the time unknown", () => {
  assert.deepEqual(dayText([120, 0, 240, 0, 58_340]), [
    "Utrudnienia, dostępność 33,33\u00a0%",
    "Awaria 4 min",
    "Brak danych 16 godz. 12 min",
  ]);
  assert.deepEqual(dayText([80_000, 600, 0, 5_800, 0]), ["Utrudnienia, dostępność 100\u00a0%", "Utrudnienia 10 min"]);
  assert.deepEqual(dayText([0, 0, 0, 86_400, 0]), ["Bez kursów"]);
  assert.deepEqual(dayText([0, 0, 0, 0, 86_400]), ["Brak danych"]);
});

test("unknown wire values degrade to neutral Polish, never through the prototype chain", () => {
  assert.equal(levelOf("degraded"), "degraded");
  for (const v of ["constructor", "toString", "__proto__", "blocked", undefined, 3]) assert.equal(levelOf(v), "nodata");
  for (const v of ["constructor", "toString", "__proto__", "stale", "HTTP 403", undefined]) {
    assert.equal(causeText(v, "bb"), "przyczyna nieznana");
    assert.equal(causeLine(v, "upstream", "bb"), "przyczyna nieznana, po stronie przewoźnika");
    assert.equal(causeLine("offline", v, "bb"), "przewoźnik zgłasza awarię");
  }
});

test("every cause in plain Polish, the side added only where the cause does not name it", () => {
  const lines = (city: string) =>
    (["offline", "no_vehicles", "unreachable", "bad_answer"] as const)
      .map((c) => causeLine(c, "upstream", city))
      .concat(causeLine("internal", "ours", city));
  assert.deepEqual(lines("bb"), [
    "przewoźnik zgłasza awarię",
    "brak pojazdów w godzinach kursowania, po stronie przewoźnika",
    "serwer przewoźnika nie odpowiada",
    "serwer przewoźnika zwraca błędne dane",
    "nasz serwer nie pobiera danych",
  ]);
  assert.deepEqual(lines("gzm"), [
    "przewoźnik zgłasza awarię",
    "brak pojazdów w godzinach kursowania, po stronie źródła danych",
    "źródło danych nie odpowiada",
    "źródło danych zwraca błędne dane",
    "nasz serwer nie pobiera danych",
  ]);
  // a side the cause does not imply is said out loud
  assert.equal(causeLine("unreachable", "ours", "gzm"), "źródło danych nie odpowiada, po naszej stronie");
  assert.equal(causeLine("internal", "upstream", "bb"), "nasz serwer nie pobiera danych, po stronie przewoźnika");
});

const day = (i: number): DayTuple => [i, 0, 0, 0, 0];
function source(id: string, level: Level, extra: Partial<SourceStatus> = {}): SourceStatus {
  return { id, name: id.split("/")[1], state: "ok", vehicles: 0, age: null, primary: true, level, ...extra };
}
const city = (code: string, level: Level, sources: SourceStatus[], extra: Partial<CityStatus> = {}): CityStatus =>
  ({ city: code, name: code.toUpperCase(), level, sources, ...extra }) as CityStatus;
const inc = (start: number, end: number | null, extra: Partial<Incident> = {}): Incident => ({
  id: `bb/mzk/${start}`,
  city: "bb",
  source: "bb/mzk",
  start,
  end,
  end_known: true,
  down_sec: 999,
  cause: "offline",
  blame: "upstream",
  ...extra,
});

test("an open incident lasts since its start, an ended one its measured down time", () => {
  // the golden body: start 16:15:20, checked 16:18:20, down_sec 240 credits the first sample with the minute before
  const at = golden.checked_at;
  const open = golden.incidents?.[0];
  assert.ok(open && open.end === null && open.down_sec === 240);
  assert.equal(lastedSec(open, at), 180);
  assert.equal(lastedSec({ ...open, end: open.start + 600, down_sec: 540 }, at), 540);
  assert.equal(lastedSec({ ...open, start: at + 30 }, at), 0);
  assert.equal(affectedText(golden.cities[0], at), "Bielsko-Biała (MZK) od 16:15, 3 min");
});

test("a region reads degraded in its row and the banner when any source is down, primary or not", () => {
  const sdip = city("gzm", "up", [source("gzm/zbiorkom", "up"), source("gzm/SDIP", "down", { primary: false })]);
  assert.equal(cityLevel(sdip), "degraded");
  assert.equal(cityLevel({ ...sdip, level: "down" }), "down");
  assert.equal(cityLevel({ ...sdip, level: "nodata" }), "degraded");
  assert.equal(cityLevel(city("x", "empty", [source("x/a", "empty")])), "empty");
  assert.equal(cityLevel(city("x", "constructor" as Level, [source("x/a", "up")])), "nodata");
  const ok = city("bb", "up", [source("bb/KB", "up")]);
  const down = city("ks", "down", [source("ks/zbiorkom", "down")]);
  assert.deepEqual(bannerOf([ok, sdip]), { level: "degraded", affected: [sdip] });
  assert.deepEqual(bannerOf([sdip, ok, down]), { level: "down", affected: [down, sdip] });
  // only a secondary source down: the city has no incident of its own, the source's is the banner's
  const since = golden.checked_at - 3 * 86_400 - 120;
  const incident = (since: number) => ({
    id: `s/${since}`,
    since,
    cause: "unreachable" as const,
    blame: "upstream" as const,
  });
  const withInc = {
    ...sdip,
    sources: [
      sdip.sources[0],
      { ...sdip.sources[1], incident: incident(golden.checked_at - 120) },
      source("gzm/RTPI", "down", { primary: false, incident: incident(since) }),
    ],
  } as CityStatus;
  // the earliest of them
  assert.equal(affectedText(withInc, golden.checked_at), "GZM (SDIP, RTPI) od 18 września, 16:16, 3 dni");
  // a helper source down before the primary one: the region's own (primary) incident dates the line
  const primaryToo = {
    ...withInc,
    level: "down",
    incident: incident(golden.checked_at - 600),
    sources: [{ ...sdip.sources[0], level: "down" }, ...withInc.sources.slice(1)],
  } as CityStatus;
  assert.equal(affectedText(primaryToo, golden.checked_at), "GZM (SDIP, RTPI) od 16:08, 10 min");
  assert.equal(affectedText(down, golden.checked_at), "KS");
  assert.equal(bannerLive([ok, sdip]), "Utrudnienia: GZM");
  assert.equal(bannerLive([sdip, down, ok]), "Awaria: KS. Utrudnienia: GZM");
  assert.equal(
    bannerLive(golden.cities),
    "Awaria: Koleje Śląskie. Utrudnienia: Bielsko-Biała; Rybnik, Jastrzębie-Zdrój i Żory",
  );
});

test("GZM on its stand-in feed is degraded, and neither feed is named", () => {
  const down = source("gzm/zbiorkom", "down");
  const on = city("gzm", "degraded", [down, source("gzm/GTFS-RT", "up")]);
  assert.equal(cityLevel(on), "degraded");
  const off = city("gzm", "down", [down, source("gzm/GTFS-RT", "down")]);
  assert.ok(!/GTFS-RT|zbiorkom/.test(affectedText(on, golden.checked_at) + affectedText(off, golden.checked_at)));
});

test("the banner with nothing down", () => {
  const ok = city("bb", "up", [source("bb/KB", "up")]);
  const night = city("gzm", "empty", [source("gzm/zbiorkom", "empty")]);
  const unknown = city("ks", "nodata", [source("ks/zbiorkom", "nodata")]);
  assert.deepEqual(bannerOf([ok, night]), { level: "up", affected: [] });
  assert.equal(bannerOk([ok, night]), "Wszystkie źródła działają");
  assert.equal(bannerOk([ok, unknown]), "Brak awarii");
  assert.equal(bannerOk([unknown]), "Brak danych o stanie źródeł");
  assert.equal(bannerOf([unknown]).level, "nodata");
  // some regions without data and the rest working: the banner stays green, not grey
  assert.equal(bannerOf([ok, unknown]).level, "up");
  assert.equal(bannerOf([unknown, night]).level, "up");
  assert.equal(bannerOk([]), "Brak danych o stanie źródeł");
  for (const cities of [[ok, night], [ok, unknown], [unknown]]) assert.equal(bannerLive(cities), bannerOk(cities));
});

test("a strip's percentage follows the window it shows, for a region and a source alike", () => {
  const days: DayTuple[] = [
    ...Array.from({ length: 30 }, () => [0, 0, 100, 0, 0] as DayTuple),
    ...Array.from({ length: 60 }, () => day(100)),
  ];
  const h = { uptime: { h24: 100, d7: 100, d30: 99.5, d90: 66.66 }, days };
  assert.equal(windowPct(h, 30), 99.5);
  assert.equal(windowPct(h, 90), 66.66);
  assert.equal(windowPct(h, 60), 100);
  assert.equal(windowPct({ days: days.slice(-45) }, 60), 100);
  assert.equal(windowPct({ days: [...days.slice(0, 1), ...days.slice(-59)] }, 60), 98.33);
  assert.equal(windowPct({}, 30), null);
  assert.equal(windowPct({}, 60), null);
  // a days array of 12 shows 12 bars: their own uptime, not the server's 30 days
  assert.equal(windowPct({ ...h, days: [[0, 0, 100, 0, 0], ...days.slice(-11)] }, 12), 91.66);
});

test("the last bar is today whatever the length of days", () => {
  assert.equal(barDay("2026-07-03", 30, 29), "2026-07-03");
  assert.equal(barDay("2026-07-03", 30, 0), "2026-06-04");
  assert.equal(barDay("2026-07-03", 12, 11), "2026-07-03");
  assert.equal(barDay("2026-07-03", 12, 0), "2026-06-22");
  assert.equal(barDay("2026-03-30", 90, 88), "2026-03-29");
});

test("a window that begins before the history is named from its first measured day", () => {
  const none: DayTuple = [0, 0, 0, 0, 86_400];
  const night: DayTuple = [0, 0, 0, 86_400, 0];
  const up: DayTuple = [86_400, 0, 0, 0, 0];
  // live shape: 90 days, the first 76 never measured, then a night counts as measured
  const days = [...Array<DayTuple>(76).fill(none), night, ...Array<DayTuple>(13).fill(up)];
  assert.deepEqual(windowOf(days, 90, "2026-12-17"), { count: 90, at: 76, day: "2026-12-04", name: "od 4 grudnia" });
  assert.deepEqual(windowOf(days, 30, "2026-12-17"), { count: 30, at: 16, day: "2026-12-04", name: "od 4 grudnia" });
  assert.deepEqual(windowOf(days, 7, "2026-12-17"), { count: 7, at: 0, day: "2026-12-11", name: "7 dni" });
  // measured from its first bar, nothing measured at all, a shorter history, no history
  assert.deepEqual(windowOf(Array<DayTuple>(30).fill(up), 30, "2026-12-17").name, "30 dni");
  assert.deepEqual(windowOf(Array<DayTuple>(90).fill(none), 60, "2026-12-17"), {
    count: 60,
    at: 0,
    day: "2026-10-19",
    name: "60 dni",
  });
  assert.deepEqual(windowOf([none, up, up], 30, "2026-12-17"), { count: 3, at: 1, day: "2026-12-16", name: "od 16 grudnia" });
  assert.deepEqual(windowOf([], 30, "2026-12-17").name, "30 dni");
});

test("a day bar's incidents are the ones open that Warsaw day", () => {
  const at = Date.parse("2026-12-10T12:00:00Z") / 1000;
  const t = (iso: string) => Date.parse(iso) / 1000;
  const a = inc(t("2026-12-03T22:30:00Z"), t("2026-12-04T00:10:00Z"));
  const b = inc(t("2026-12-08T10:00:00Z"), null, { source: "bb/kb", cause: "bad_answer" });
  const c = inc(t("2026-12-04T23:30:00Z"), t("2026-12-04T23:40:00Z"), { cause: "toString" as Incident["cause"] });
  const list = [a, b, c];
  // 22:30 UTC is 23:30 in Warsaw in winter: `a` began on the 3rd
  assert.deepEqual(incidentsOn(list, "2026-12-02", at), []);
  assert.deepEqual(incidentsOn(list, "2026-12-03", at), [a]);
  assert.deepEqual(incidentsOn(list, "2026-12-04", at), [a]);
  assert.deepEqual(incidentsOn(list, "2026-12-05", at), [c]);
  assert.deepEqual(incidentsOn(list, "2026-12-08", at), [b]);
  assert.deepEqual(incidentsOn(list, "2026-12-10", at), [b]);
  assert.deepEqual(incidentsOn(list, "2026-12-11", at), []);
  assert.deepEqual(
    dayIncidentLines([a, b, c], (i) => i.source),
    ["bb/mzk: przewoźnik zgłasza awarię", "bb/kb: serwer przewoźnika zwraca błędne dane", "bb/mzk: przyczyna nieznana"],
  );
  assert.deepEqual(dayIncidentLines([b]), ["Serwer przewoźnika zwraca błędne dane"]);
  assert.deepEqual(dayIncidentLines([a, b, c, a, a]).at(-1), "i jeszcze 2");
  assert.equal(dayIncidentLines([a, b, c, a]).length, 4);
  assert.deepEqual(dayIncidentLines([]), []);
});

test("the incident list cuts and groups by Warsaw day", () => {
  // 10 December, 00:30 in Warsaw
  const at = Date.parse("2026-12-09T23:30:00Z") / 1000;
  const t = (iso: string) => Date.parse(iso) / 1000;
  const open = inc(t("2026-12-01T08:00:00Z"), null);
  // 27 November is the 14th Warsaw day back, from its first minute; 26 November is older
  const first = inc(t("2026-11-26T23:00:00Z"), t("2026-11-26T23:20:00Z"));
  const older = inc(t("2026-11-26T22:59:00Z"), t("2026-11-26T23:20:00Z"));
  const lateSame = inc(t("2026-12-09T22:00:00Z"), t("2026-12-09T22:30:00Z"));
  const earlySame = inc(t("2026-12-09T05:00:00Z"), t("2026-12-09T05:30:00Z"));
  // 23:30 UTC on the 8th is past midnight in Warsaw: the 9th
  const pastMidnight = inc(t("2026-12-08T23:30:00Z"), t("2026-12-08T23:40:00Z"));
  const day89 = inc(t("2026-09-11T22:00:00Z"), t("2026-09-11T22:20:00Z"));
  const day90 = inc(t("2026-09-11T21:59:00Z"), t("2026-09-11T22:20:00Z"));
  const list = [earlySame, open, first, older, day90, pastMidnight, lateSame, day89];
  const recent = incidentView(list, at, false);
  assert.deepEqual(recent.ongoing, [open]);
  assert.deepEqual(
    recent.groups.map((g) => [g.day, g.items]),
    [
      ["2026-12-09", [lateSame, earlySame, pastMidnight]],
      ["2026-11-27", [first]],
    ],
  );
  assert.equal(recent.more, true);
  const all = incidentView(list, at, true);
  assert.deepEqual(
    all.groups.map((g) => [g.day, g.items.length]),
    [
      ["2026-12-09", 3],
      ["2026-11-27", 1],
      ["2026-11-26", 1],
      ["2026-09-12", 1],
    ],
  );
  assert.equal(incidentView([open, first], at, false).more, false);
  assert.deepEqual(incidentView([], at, false), { ongoing: [], groups: [], more: false });
});

test("a refresh is due on a visible tab half a period after the last request", () => {
  assert.equal(refreshDue(false, 90_000, 60_000, 60_000), true);
  assert.equal(refreshDue(false, 89_999, 60_000, 60_000), false);
  assert.equal(refreshDue(true, 500_000, 60_000, 60_000), false);
  assert.equal(refreshDue(false, 1, 0, 60_000), false);
});

/* The bars' fills against the page in both themes, read from app/globals.css the way test/legibility.test.ts does:
   up, degraded and down hold 3:1; a night and missing data are quiet on purpose, their text carries them. */
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
function decls(block: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const [, k, v] of block.matchAll(/(--[\w-]+):\s*([^;]+);/g)) m.set(k, v.trim());
  return m;
}
const dark = decls(css.slice(css.indexOf("@theme {"), css.indexOf(':root[data-theme="light"]')));
const light = new Map([...dark, ...decls(css.slice(css.indexOf(':root[data-theme="light"] {')).split("}")[0])]);
type Rgb = [number, number, number];
function hex(theme: Map<string, string>, name: string): Rgb {
  let v = theme.get(name);
  for (let ref; v && (ref = /^var\((--[\w-]+)\)$/.exec(v)); ) v = theme.get(ref[1]);
  const m = v && /^#([0-9a-f]{6})$/i.exec(v);
  assert.ok(m, `${name}: ${v}`);
  return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) as Rgb;
}
const channel = (c8: number) => {
  const c = c8 / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const lum = ([r, g, b]: Rgb) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const ratio = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** the colour a `bg-<token>[/a]`, `bg-(--var)` or `ring-<token>/a` class paints over `under` */
function paint(theme: Map<string, string>, cls: string, under: Rgb): Rgb {
  const token = cls.replace(/ring-(1|inset)\b/g, "");
  const m = /(?:^|\s)(?:bg|ring)-(?:\((--[\w-]+)\)|([a-z-]+?))(?:\/(\d+))?(?:\s|$)/.exec(token);
  assert.ok(m, cls);
  const c = hex(theme, m[1] ?? `--color-${m[2]}`);
  const a = m[3] ? +m[3] / 100 : 1;
  return c.map((v, i) => v * a + under[i] * (1 - a)) as Rgb;
}

for (const [name, theme] of [
  ["dark", dark],
  ["light", light],
] as const) {
  test(`up, degraded and down bars hold 3:1 on the page, ${name} theme`, (t) => {
    for (const ground of ["--color-bg", "--color-surface"]) {
      const under = hex(theme, ground);
      const r = Object.fromEntries(
        Object.entries(LEVEL_FILL).map(([level, cls]) => [level, ratio(paint(theme, cls, under), under)]),
      );
      t.diagnostic(`${ground}: ${Object.entries(r).map(([l, v]) => `${l} ${v.toFixed(2)}`).join(", ")}`);
      for (const level of ["up", "degraded", "down"]) assert.ok(r[level] >= 3, `${level} on ${ground}: ${r[level]}`);
      for (const level of ["empty", "nodata"]) assert.ok(r[level] < r.down, `${level} is quieter than down`);
    }
  });
}
