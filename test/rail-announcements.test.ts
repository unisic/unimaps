import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";

import {
  getAnnouncementsSnapshot,
  hasOwnNews,
  refreshAnnouncements,
  setRailAnnouncements,
  tripAnnouncements,
  type SourcedAnnouncement,
} from "../lib/client/announcements";
import { LIVE_FETCH_TIMEOUT_MS } from "../lib/client/live-poll";
import { loadRegionStops, provideRegionStops, regionStopsNow } from "../lib/client/regionStops";
import type { Stop } from "../lib/client/types";

const HANG = Symbol("hang");

/* a fetch answering by the URL's city: a body, a thrown network error for a failing feed, or HANG: pending until
   its signal aborts */
function serve(bodies: Record<string, unknown>): () => string[] {
  const seen: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    seen.push(url);
    const city = /[?&]city=([a-z]+)/.exec(url)?.[1] ?? "bb";
    const b = bodies[city];
    if (b instanceof Error) throw b;
    if (b === HANG) return new Promise<Response>((_, rej) => init?.signal?.addEventListener("abort", () => rej(init.signal?.reason)));
    return Response.json(b);
  }) as typeof fetch;
  return () => seen;
}

describe("announcements with the rail overlay's alerts", () => {
  it("lists for a trip its network's notices, a rail notice only on the lines it names", () => {
    const item = (id: number, source: "bb" | "ks", lines?: string[]): SourcedAnnouncement => ({
      id,
      rev: 1,
      content_markdown: `n${id}`,
      source,
      lines,
    });
    const items = [item(1, "bb"), item(2, "ks", ["S1"]), item(3, "ks"), item(4, "ks", ["S1", "S17"]), item(5, "ks", [])];
    const ids = (network: "bb" | "ks", line: string) =>
      tripAnnouncements(items, { alerts: [], network, line, rail: network === "ks" }).map((a) => a.id);
    assert.deepEqual(ids("ks", "S17"), [3, 4, 5]);
    assert.deepEqual(ids("ks", "S1"), [2, 3, 4, 5]);
    assert.deepEqual(ids("bb", "S1"), [1]);
  });

  it("reads a GZM notice's lines from its 'Dotyczy linii' paragraph", () => {
    const gzm = (id: number, content_markdown: string): SourcedAnnouncement => ({ id, rev: 1, content_markdown, source: "gzm" });
    const items = [
      gzm(1, "**[GZM] Komunikat o bieżących utrudnieniach**\n\nAktualizacja: 04.12.2026 06:08"),
      gzm(2, "**[GZM] Katowice**\n\nDotyczy linii autobusowej M108, 274, 554 i 686 oraz autobusowej komunikacji zastępczej Z-54"),
      gzm(3, "**[GZM] Gliwice**\n\nDotyczy linii autobusowych Sz2, 32N i A4N"),
    ];
    const ids = (line: string) =>
      tripAnnouncements(items, { alerts: [], network: "gzm", line, rail: false }).map((a) => a.id);
    assert.deepEqual(ids("7"), [1]);
    assert.deepEqual(ids("M108"), [1, 2]);
    assert.deepEqual(ids("Z-54"), [1, 2]);
    assert.deepEqual(ids("Sz2"), [1, 3]);
    assert.deepEqual(ids("32N"), [1, 3]);
    assert.deepEqual(ids("32"), [1]);
  });

  it("knows which pages have a feed of their own", () => {
    assert.equal(hasOwnNews("bb"), true);
    assert.equal(hasOwnNews("gzm"), true);
    assert.equal(hasOwnNews("warsaw"), false);
  });

  // before the merge test: the store is module state, and the network's feed must not have loaded yet
  it("shows the page's list when the network's feed hangs or fails, and tells a failed feed from an empty one", async () => {
    const realFetch = globalThis.fetch;
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      setRailAnnouncements(true);
      const bb = { hash: "b1", announcements: [{ id: 1, rev: 1, content_markdown: "Objazd" }] };
      serve({ bb, ks: HANG });
      const pending = refreshAnnouncements();
      mock.timers.tick(LIVE_FETCH_TIMEOUT_MS);
      await pending;
      let snap = getAnnouncementsSnapshot();
      assert.equal(snap.status, "ready");
      assert.deepEqual(
        snap.items.map((a) => a.content_markdown),
        ["Objazd"],
      );
      assert.deepEqual(snap.failed, ["ks"]);

      serve({ bb, ks: new TypeError("503") });
      await refreshAnnouncements();
      snap = getAnnouncementsSnapshot();
      assert.equal(snap.status, "ready");
      assert.deepEqual(snap.failed, ["ks"]);

      // {} = upstream had nothing: loaded and empty, the sheet's empty state
      serve({ bb, ks: {} });
      await refreshAnnouncements();
      snap = getAnnouncementsSnapshot();
      assert.equal(snap.status, "ready");
      assert.deepEqual(snap.failed, []);
      assert.deepEqual(tripAnnouncements(snap.items, { alerts: [], network: "ks", line: "S1", rail: true }), []);
    } finally {
      mock.timers.reset();
      globalThis.fetch = realFetch;
      setRailAnnouncements(false);
    }
  });

  it("keeps a page without the network on its own hash, merges both feeds and keeps one when the other fails", async () => {
    const realFetch = globalThis.fetch;
    try {
      // the page's city in a test is BB (the store's default); the network has not joined
      let seen = serve({ bb: { hash: "b1", announcements: [{ id: 1, rev: 1, content_markdown: "Objazd" }] } });
      await refreshAnnouncements();
      let snap = getAnnouncementsSnapshot();
      assert.deepEqual(seen(), ["/api/announcements"]);
      assert.equal(snap.hash, "b1");
      assert.equal(snap.rail, false);

      // the network joins: both feeds, the page's first, each item knows its source
      setRailAnnouncements(true);
      seen = serve({
        bb: { hash: "b1", announcements: [{ id: 1, rev: 1, content_markdown: "Objazd" }] },
        ks: { hash: "k1", announcements: [{ id: 1, rev: 1, content_markdown: "Utrudnienia na linii S1\uFEFF" }] },
      });
      await refreshAnnouncements();
      snap = getAnnouncementsSnapshot();
      assert.equal(seen().length, 2);
      assert.equal(snap.status, "ready");
      assert.equal(snap.rail, true);
      assert.equal(snap.hash, "b1|k1");
      assert.deepEqual(
        snap.items.map((a) => [a.source, a.content_markdown]),
        [
          ["bb", "Objazd"],
          ["ks", "Utrudnienia na linii S1"],
        ],
      );

      // the network's feed fails: the page's new list shows, the network's last one stays
      serve({ bb: { hash: "b2", announcements: [{ id: 2, rev: 1, content_markdown: "Nowy objazd" }] }, ks: new TypeError("503") });
      await refreshAnnouncements();
      snap = getAnnouncementsSnapshot();
      assert.equal(snap.status, "ready");
      assert.equal(snap.hash, "b2|k1");
      assert.deepEqual(
        snap.items.map((a) => a.content_markdown),
        ["Nowy objazd", "Utrudnienia na linii S1"],
      );

      // both fail: stale-while-error, nothing changes
      serve({ bb: new TypeError("down"), ks: new TypeError("down") });
      await refreshAnnouncements();
      assert.equal(getAnnouncementsSnapshot(), snap);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("provideRegionStops", () => {
  it("lets the connection search reuse a list the page loaded, without fetching it", async () => {
    const realFetch = globalThis.fetch;
    const seen = serve({ gzm: { stops: [] } });
    try {
      const st: Stop = { id: "ks:1", designator: "ks:1", name: "Katowice", lat: 50.26, lon: 19.02, rail: true };
      provideRegionStops("ks", [st]);
      assert.deepEqual(
        regionStopsNow("bb").map((e) => e.label),
        ["Katowice"],
      );
      assert.equal(regionStopsNow("bb")[0].s, st);
      await loadRegionStops("bb");
      // only the list nobody provided is fetched
      assert.deepEqual(seen(), ["/api/stops?city=gzm"]);
      // a city outside the region provides nothing
      provideRegionStops("warsaw", [st]);
      assert.equal(regionStopsNow("bb").length, 1);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
