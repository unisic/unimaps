import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  hasOperatorNews,
  noticeOperator,
  otherLineAnnouncements,
  tripAlertCount,
  tripAnnouncements,
  type SourcedAnnouncement,
  type TripAlerts,
} from "../lib/client/announcements";
import { noticeLines } from "../lib/client/noticeLines";

/* the operators' own texts, captured from /api/announcements on 2026-12-29 (shortened where marked by nothing else) */
describe("noticeLines", () => {
  const cases: [string, string, string[]][] = [
    [
      "KB: the body names them",
      "**Remont ul. Karolina w Osieku**\n\nOd dnia 23 marca 2026 roku do odwołania komunikacja na linii nr 141 i 143 realizowana będzie trasą objazdu.",
      ["141", "143"],
    ],
    [
      "KB: a title in two bold runs",
      "**Zamknięcie ul. Mostowej w Bielanach -** **zmiana trasy linii nr 105 od 8 września 2026 r.**\n\nPrzystanek wyłączony.",
      ["105"],
    ],
    [
      "KB: a long list, then all lines of one street",
      "**Zmiana organizacji ruchu na ul. Piastowskiej**\n\nobjazd dla autobusów linii nr 121, 122, 134. Objazd obowiązuje. Rozkład jazdy ww. linii nie ulega zmianie. Wszystkie linie w kierunku Ronda Hulanka",
      ["121", "122", "134"],
    ],
    [
      "MZK: the title names them",
      "**[MZK Bielsko-Biała] Zmiana przystanków początkowych dla linii nr 29 i 17 (w weekendy)**\n\nW związku z ul. P...",
      ["29", "17"],
    ],
    [
      "MZK: cut short before any line",
      "**[MZK Bielsko-Biała] Przywrócenie obsługi pętli autobusowych**\n\nOd 4 stycznia 2027 r. przywrócona zostaje obsługa linii 5 i pętli autobusow...",
      [],
    ],
    [
      "MZK: a holiday timetable is everyone's, whatever extra courses it names",
      "**[MZK Bielsko-Biała] Kursowanie autobusów w okresie świąteczno-noworocznym. Dodatkowe kursy linii nocnych N1, N2 i N3 w Wigilię i Sylwestra**\n\nW dniach od 24 grudnia dodatkowo linia N1.",
      [],
    ],
    [
      "ZTM: its summary line, replacement lines included",
      "**[GZM] Katowice – Wyłączenie przejazdu**\n\nDotyczy linii tramwajowych 0, 14 i 46; linii autobusowej 920 oraz autobusowej komunikacji zastępczej T-14",
      ["0", "14", "46", "920", "T-14"],
    ],
    ["ZTM: letters in a name", "**[GZM] Tychy**\n\nDotyczy linii autobusowych: Sz2, M108, 32N i 531", ["Sz2", "M108", "32N", "531"]],
    ["ZTM: no line named", "**[GZM] Zmiany w zakresie obsługi przystanków**\n\nAktualizacja: 23.12.2026 12:34", []],
    [
      "KM Rybnik: a date after the word is no line",
      "**[KM Rybnik] Przystanek wraca do obsługi linii - od soboty 21.11.2026**\n\nOpublikowano: 18.11.2026",
      [],
    ],
    ["a day of a month is no line", "**Zmiany**\n\nNa linii 4 stycznia nie kursują autobusy.", []],
    ["KŚ", "**Linia S7, S71: Katowice – Mikołów**\n\nModernizacja linii kolejowej nr 93\n…", ["S7", "S71"]],
  ];
  for (const [what, md, want] of cases) it(what, () => assert.deepEqual(noticeLines(md), want));
});

describe("a trip's notices", () => {
  const item = (id: number, operator: string, lines: string[] = []): SourcedAnnouncement => ({
    id,
    rev: 1,
    content_markdown: `n${id}`,
    source: "bb",
    operator,
    lines,
  });
  const items = [item(1, "KB", ["141"]), item(2, "KB"), item(3, "MZK", ["33"]), item(4, "MZK"), item(5, "MZK", ["29", "17"])];
  const trip = (operator: string, line: string): TripAlerts => ({ alerts: [], network: "bb", operator, line, rail: false });
  const ids = (l: SourcedAnnouncement[]) => l.map((a) => a.id);

  it("are its operator's: MZK shows none of KB's and the other way round", () => {
    assert.deepEqual(ids(tripAnnouncements(items, trip("MZK", "33"))), [3, 4]);
    assert.deepEqual(ids(tripAnnouncements(items, trip("MZK", "141"))), [4]);
    assert.deepEqual(ids(tripAnnouncements(items, trip("KB", "141"))), [1, 2]);
    assert.deepEqual(ids(tripAnnouncements(items, trip("SKIBUS", "Skibus"))), []);
    assert.equal(tripAlertCount(items, trip("MZK", "17")), 1);
    assert.equal(tripAlertCount(items, trip("KB", "33")), 0);
  });

  it("keep the same operator's notices about other lines aside", () => {
    assert.deepEqual(ids(otherLineAnnouncements(items, trip("MZK", "33"))), [5]);
    assert.deepEqual(ids(otherLineAnnouncements(items, trip("KB", "141"))), []);
  });

  it("show a line's notice on its replacement bus", () => {
    const ks: SourcedAnnouncement[] = [{ ...item(1, "KS", ["S72"]), source: "ks" }];
    assert.equal(tripAnnouncements(ks, { alerts: [], network: "ks", line: "ZKA S72", rail: true }).length, 1);
    assert.equal(tripAnnouncements(ks, { alerts: [], network: "ks", line: "S7", rail: true }).length, 0);
  });

  it("know who publishes any", () => {
    assert.equal(noticeOperator("bb", true), "MZK");
    assert.equal(noticeOperator("bb", false), "KB");
    assert.equal(hasOperatorNews("bb", noticeOperator("bb", false, { name: "Skibus" })), false);
    assert.equal(noticeOperator("gzm", false), null);
    assert.equal(hasOperatorNews("gzm", null), true);
    assert.equal(hasOperatorNews("rybnik", noticeOperator("rybnik", false, { name: "KM Rybnik" })), true);
    assert.equal(hasOperatorNews("rybnik", noticeOperator("rybnik", false, { name: "BKM Żory" })), false);
  });
});
