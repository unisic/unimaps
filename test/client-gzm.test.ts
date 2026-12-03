import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { tripAlertKey } from "../lib/client/alerts";
import { getTrip, HttpError, isWarming, tripWarming } from "../lib/client/api";
import {
  CITY,
  cityAt,
  cityOfId,
  cityToOffer,
  cityUrl,
  dropHiddenLink,
  namesHiddenCity,
  resolveCity,
  withCity,
} from "../lib/client/city";
import { fleetMarkers, PILL_MIN_ZOOM } from "../lib/client/fleetMarkers";
import { arrivedSecs, BRAND_GZM, BRAND_KB, BRAND_MZK, isMzk, operatorColor } from "../lib/client/format";
import { loadDay } from "../lib/client/timetable";
import { buildSearch, EMPTY_URL_STATE, parseUrlState } from "../lib/client/urlState";
import { gzmRowKey } from "../lib/shared/departures";

describe("GZM brand", () => {
  it("never classifies a GZM line as MZK, whatever its name", () => {
    assert.equal(isMzk("GZM", "1"), false);
    assert.equal(isMzk("GZM", "N1"), false);
    assert.equal(isMzk("GZM", "13W"), false);
  });

  it("colours GZM amber and leaves KB / MZK unchanged", () => {
    assert.equal(operatorColor("GZM", "1"), BRAND_GZM);
    assert.equal(operatorColor("MZK", "1"), BRAND_MZK);
    assert.equal(operatorColor("KB", "120"), BRAND_KB);
    assert.equal(operatorColor(undefined, "13"), BRAND_MZK);
  });
});

describe("fleet markers", () => {
  const box = { s: 49.5, w: 19, n: 50.5, e: 19.1 };
  const fleet = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i, lat: 49 + (i % 3), lon: 19.05 }));

  it("draws any fleet, small or dense, as dots zoomed out and as pills in the box zoomed in", () => {
    for (const n of [3, 252]) {
      const all = fleet(n);
      assert.deepEqual(fleetMarkers(all, PILL_MIN_ZOOM - 0.5, box), { dots: true, list: all });
      const near = fleetMarkers(all, PILL_MIN_ZOOM, box);
      assert.equal(near.dots, false);
      assert.deepEqual(new Set(near.list.map((v) => v.lat)), new Set([50]));
      assert.equal(near.list.length, Math.floor((n + 1) / 3));
    }
  });

  it("keeps full pills even when zoomed out if alwaysPills is set (selected line / journey)", () => {
    const all = fleet(6);
    const res = fleetMarkers(all, PILL_MIN_ZOOM - 3, box, Infinity, true);
    assert.equal(res.dots, false);
    assert.deepEqual(new Set(res.list.map((v) => v.lat)), new Set([50]));
    assert.equal(res.list.length, 2);
  });
});

describe("city resolution", () => {
  it("lets the URL decide first: city=gzm or a gzm: id means GZM", () => {
    assert.equal(resolveCity("?city=gzm", "bb"), "gzm");
    assert.equal(resolveCity("?stop=gzm%3A123", null), "gzm");
    assert.equal(resolveCity("?exec=gzm:1_234", "bb"), "gzm");
    assert.equal(resolveCity("?trip=gzm:abc", "bb"), "gzm");
  });

  it("reads any other app param as an old BB deep link, whatever is stored", () => {
    assert.equal(resolveCity("?stop=1234", "gzm"), "bb");
    assert.equal(resolveCity("?exec=mzk:1:2", "gzm"), "bb");
    assert.equal(resolveCity("?lines=120", "gzm"), "bb");
    assert.equal(resolveCity("?map=49.8,19.0,13", "gzm"), "bb");
  });

  it("falls back to the stored choice, and to the picker (null) without a valid one", () => {
    assert.equal(resolveCity("", "gzm"), "gzm");
    assert.equal(resolveCity("?utm=x", "bb"), "bb");
    assert.equal(resolveCity("", null), null);
    assert.equal(resolveCity("", "krk"), null);
    assert.equal(resolveCity("", "rybnik"), "rybnik");
    assert.equal(resolveCity("?city=rybnik", "bb"), "rybnik");
    assert.equal(resolveCity("?stop=rybnik%3Aabc", null), "rybnik");
    assert.equal(cityUrl("/api/stops", "krakow"), "/api/stops?city=krakow");
    assert.equal(withCity("?stop=x", "krakow"), "?stop=x&city=krakow");
  });

  it("shows the picker for a stored hidden city, whatever page city it then saves", () => {
    assert.equal(resolveCity("", "krakow"), null);
    assert.equal(resolveCity("?utm=x", "warsaw"), null);
    assert.equal(resolveCity("?city=gzm", "krakow"), "gzm");
  });

  it("opens ?city=<hidden> on the stored page city, else the picker, never BB", () => {
    assert.equal(resolveCity("?city=warsaw", "gzm"), "gzm");
    assert.equal(resolveCity("?city=warsaw", "bb"), "bb");
    assert.equal(resolveCity("?city=warsaw", null), null);
    assert.equal(resolveCity("?city=krakow", "warsaw"), null);
    assert.equal(resolveCity("?city=warsaw&stop=1234", null), null);
  });

  it("opens a hidden city's deep link on the stored page city, else the picker, never BB", () => {
    assert.equal(resolveCity("?stop=warsaw%3Aabc", "rybnik"), "rybnik");
    assert.equal(resolveCity("?stop=warsaw%3Aabc", null), null);
    assert.equal(resolveCity("?exec=krakow%3A1_2", null), null);
    assert.equal(resolveCity("?trip=krakow%3Aabc", "ks"), null);
    assert.equal(resolveCity("?trip=krakow%3Aabc&map=50.06,19.94,13", null), null);
    // a hidden city's id beats a page city's: the whole link is dropped
    assert.equal(resolveCity("?stop=warsaw%3Aabc&trip=gzm%3Ax", null), null);
    assert.equal(resolveCity("?city=gzm&trip=krakow%3Aabc", "rybnik"), "rybnik");
  });

  it("puts the hidden rule before the rail rule", () => {
    // a ks: id beside a hidden city's id: the picker, not the rail rule's GZM
    assert.equal(resolveCity("?trip=ks%3Ax&stop=krakow%3Ay", null), null);
    assert.equal(resolveCity("?trip=ks%3Ax&stop=krakow%3Ay", "rybnik"), "rybnik");
    // ?city=<hidden> beside a ks: id: the same
    assert.equal(resolveCity("?city=krakow&stop=ks%3A1", null), null);
    assert.equal(resolveCity("?city=krakow&stop=ks%3A1", "bb"), "bb");
  });

  it("tells a URL that names a hidden city, by ?city= or an id prefix", () => {
    assert.equal(namesHiddenCity("?map=50.06140,19.93660,13&city=krakow"), true);
    assert.equal(namesHiddenCity("?exec=krakow%3A1_25"), true);
    assert.equal(namesHiddenCity("?trip=krakow%3Aabc&city=gzm"), true);
    assert.equal(namesHiddenCity("?stop=warsaw%3Aabc"), true);
    assert.equal(namesHiddenCity("?city=ks&map=50.25,19.02,13"), false);
    assert.equal(namesHiddenCity("?trip=ks%3Aabc&stop=ks%3A1"), false);
    assert.equal(namesHiddenCity("?city=rybnik&trip=rybnik%3Aabc"), false);
    assert.equal(namesHiddenCity("?stop=1234&map=49.82,19.04,15"), false);
    assert.equal(namesHiddenCity("?city=nowhere"), false);
    assert.equal(namesHiddenCity(""), false);
  });

  it("drops a hidden city's link from the URL, so neither its map view nor its ids reach the map", () => {
    assert.equal(dropHiddenLink("?map=50.06140,19.93660,13&city=krakow"), "");
    assert.equal(dropHiddenLink("?exec=krakow%3A1_25&city=gzm"), "");
    assert.equal(dropHiddenLink("?trip=krakow%3Aabc&utm_source=x"), "?utm_source=x");
    // a kept ?lines=1 would open BB on a reload
    assert.equal(dropHiddenLink("?city=krakow&lines=1"), "");
    assert.deepEqual(parseUrlState(dropHiddenLink("?map=50.06140,19.93660,13&city=krakow&lines=1")), EMPTY_URL_STATE);
    // rail and page links stay as they are
    assert.equal(dropHiddenLink("?city=ks&map=50.25,19.02,13"), "?city=ks&map=50.25,19.02,13");
    assert.equal(dropHiddenLink("?trip=ks%3Aabc"), "?trip=ks%3Aabc");
    assert.equal(dropHiddenLink("?map=50.1,18.54,13&city=rybnik"), "?map=50.1,18.54,13&city=rybnik");
    assert.equal(dropHiddenLink("?stop=1234"), "?stop=1234");
    assert.equal(resolveCity("?city=ks&map=50.25,19.02,13", null), "gzm");
    assert.equal(resolveCity("?trip=ks%3Aabc", "bb"), "bb");
  });

  it("opens a rail network on the stored city, else GZM, and a stored rail network never beats a BB link", () => {
    assert.equal(resolveCity("?city=ks", "bb"), "bb");
    assert.equal(resolveCity("?city=ks", "ks"), "gzm");
    assert.equal(resolveCity("?stop=ks%3A1", "ks"), "gzm");
    assert.equal(resolveCity("", "ks"), "gzm");
    assert.equal(resolveCity("?stop=123", "ks"), "bb");
    assert.equal(resolveCity("?map=49.8,19.0,16", "ks"), "bb");
  });

  it("tells the city of an id", () => {
    assert.equal(cityOfId("gzm:1_234"), "gzm");
    assert.equal(cityOfId("mzk:1:2"), "bb");
    assert.equal(cityOfId("1234"), "bb");
    assert.equal(cityOfId(1234), "bb");
    assert.equal(cityOfId(null), "bb");
    assert.equal(cityOfId(undefined), "bb");
  });
});

describe("city by location", () => {
  it("finds the city a position lies in", () => {
    assert.equal(cityAt(49.822, 19.046), "bb");
    assert.equal(cityAt(50.2615, 19.0273), "gzm");
    assert.equal(cityAt(50.2049, 19.2749), "gzm"); // Jaworzno
    assert.equal(cityAt(50.2945, 18.6714), "gzm"); // Gliwice
    assert.equal(cityAt(50.0447, 18.6996), "rybnik"); // Żory
    assert.equal(cityAt(55.2, 17.0), null); // the Baltic
  });

  it("never finds a hidden city: Warsaw and Kraków lie in no page city's reach", () => {
    assert.equal(cityAt(52.2297, 21.0122), null);
    assert.equal(cityAt(50.0614, 19.9366), null);
  });

  // every page city's reach is 30 km (zoom 11)
  it("finds Bielsko-Biała in Żywiec (18.5 km from its centre) and nothing in Cieszyn (30.8 km, Rybnik 32.5 km)", () => {
    assert.equal(cityAt(49.6853, 19.1924), "bb");
    assert.equal(cityAt(49.7497, 18.6321), null);
  });

  it("offers another page city only outside the open one's reach, never a hidden one", () => {
    assert.equal(cityToOffer(50.0614, 19.9366, "bb"), null); // Kraków: 69 km from BB and GZM, hidden itself
    assert.equal(cityToOffer(49.6853, 19.1924, "bb"), null); // Żywiec: KB runs there
    assert.equal(cityToOffer(49.6853, 19.1924, "gzm"), "bb");
    assert.equal(cityToOffer(49.7497, 18.6321, "gzm"), null); // Cieszyn
    assert.equal(cityToOffer(50.0447, 18.6996, "bb"), "rybnik"); // Żory
    assert.equal(cityToOffer(49.822, 19.046, "bb"), null);
    assert.equal(cityToOffer(55.2, 17.0, "bb"), null);
  });

  it("never picks a rail network by location", () => {
    assert.equal(CITY.ks.rail, true);
    // Koleje Śląskie reaches wider than GZM from the same centre: without the skip it wins in Gliwice
    assert.equal(cityAt(50.2576, 19.0174), "gzm"); // Katowice
    assert.equal(cityAt(50.2945, 18.6714), "gzm"); // Gliwice
    for (const [lat, lon] of [[50.2576, 19.0174], [50.2945, 18.6714], [50.5, 19.1], [49.822, 19.046], [50.0614, 19.9366]]) {
      assert.notEqual(cityAt(lat, lon), "ks");
      assert.notEqual(cityToOffer(lat, lon, "bb"), "ks");
    }
    assert.equal(cityToOffer(50.2576, 19.0174, "bb"), "gzm");
  });
});

describe("city URLs: BB stays byte-identical", () => {
  it("withCity leaves BB untouched and marks GZM once", () => {
    assert.equal(withCity("", "bb"), "");
    assert.equal(withCity("?stop=1234&map=49.8,19.0,13", "bb"), "?stop=1234&map=49.8,19.0,13");
    assert.equal(withCity("", "gzm"), "?city=gzm");
    assert.equal(withCity("?stop=gzm%3A1", "gzm"), "?stop=gzm%3A1&city=gzm");
    assert.equal(withCity("?city=gzm&stop=gzm%3A1", "gzm"), "?city=gzm&stop=gzm%3A1");
  });

  it("round-trips a GZM deep link through the URL codec", () => {
    const search = withCity(buildSearch({ ...EMPTY_URL_STATE, stop: "gzm:123" }), "gzm");
    assert.equal(parseUrlState(search).stop, "gzm:123");
    assert.equal(resolveCity(search, null), "gzm");
  });

  it("cityUrl adds the API param only for GZM", () => {
    assert.equal(cityUrl("/api/vehicles", "bb"), "/api/vehicles");
    assert.equal(cityUrl("/api/vehicles", "gzm"), "/api/vehicles?city=gzm");
    assert.equal(cityUrl("/api/stops?x=1", "gzm"), "/api/stops?x=1&city=gzm");
  });

  it("polls GZM vehicles every 5 s and BB every 4 s", () => {
    assert.equal(CITY.gzm.vehiclesRefreshMs, 5000);
    assert.equal(CITY.bb.vehiclesRefreshMs, 4000);
  });
});

describe("GZM trip alerts", () => {
  it("key on the raw static trip id and the stop_sequence, never on the vehicle", () => {
    assert.equal(tripAlertKey("gzm:1_234", 7, "gzm:T42"), gzmRowKey("T42", 7));
    assert.equal(tripAlertKey("gzm:1_234", 7, "T42"), "gzm:T42#7");
    assert.equal(tripAlertKey("gzm:9_999", 7, "gzm:T42"), tripAlertKey("gzm:1_234", 7, "gzm:T42"));
  });

  it("cannot be keyed without a trip id", () => {
    assert.equal(tripAlertKey("gzm:1_234", 7), null);
    assert.equal(tripAlertKey("gzm:1_234", 7, null), null);
    assert.equal(tripAlertKey("gzm:1_234", 7, ""), null);
  });

  it("leave the KB and MZK keys unchanged", () => {
    assert.equal(tripAlertKey("mzk:55:300", 3, "mzk:55:9"), "mzk:55#3");
    assert.equal(tripAlertKey("e1", 4, "999"), "e1#4");
  });
});

describe("GZM recorded arrivals", () => {
  it("reads the server's arrival log; estimates (upcoming stops only) are never a passed stop's time", () => {
    const trip = {
      operator: "GZM" as const,
      times: [
        { departure_time: "10:00", estimate: { time_diff: 60 } },
        { departure_time: "10:05", estimate: { time_diff: 120 } },
        { departure_time: "10:10", estimate: { time_diff: 0 } },
      ],
    } as unknown as Parameters<typeof arrivedSecs>[0]["trip"];
    // 2026-07-06 10:01 and 10:07 Warsaw (UTC+2)
    const e = Date.UTC(2026, 6, 6, 8, 1) / 1000;
    assert.deepEqual(arrivedSecs({ trip, arrived: [e, e + 360], vehicle_trip_index: 2 }), [36_060, 36_420]);
    assert.equal(arrivedSecs({ trip, vehicle_trip_index: 2 }), null);
  });
});

describe("GZM data still loading (503)", () => {
  const realFetch = globalThis.fetch;
  const answer = (status: number, body: unknown = {}) => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })) as typeof fetch;
  };
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("is told apart from other HTTP failures", () => {
    assert.equal(isWarming(new HttpError(503, "/api/stops?city=gzm")), true);
    assert.equal(isWarming(new HttpError(502, "/api/stops")), false);
    assert.equal(isWarming(new HttpError(404, "/api/stop/gzm:x/departures")), false);
    assert.equal(isWarming(new Error("network")), false);
    assert.equal(isWarming(null), false);
  });

  it("marks a trip as loading, never caches the failure and clears the mark on the next answer", async () => {
    answer(503, { error: "Data is loading" });
    assert.equal(await getTrip("gzm:warm1"), null);
    assert.equal(tripWarming("gzm:warm1"), true);
    answer(200, { times: [{ departure_time: "10:00" }] });
    const tr = await getTrip("gzm:warm1");
    assert.equal(tr?.times?.length, 1);
    assert.equal(tripWarming("gzm:warm1"), false);
  });

  it("does not mark a plain failure as loading", async () => {
    answer(502);
    assert.equal(await getTrip("gzm:warm2"), null);
    assert.equal(tripWarming("gzm:warm2"), false);
  });

  it("flags a GZM timetable day as loading, a BB one never", async () => {
    answer(503, { error: "Data is loading" });
    const ctl = new AbortController();
    assert.deepEqual(await loadDay("gzm:warm3", "2026-10-28", ctl.signal, () => {}), { status: "error", warming: true });
    assert.deepEqual(await loadDay("1234", "2026-10-28", ctl.signal, () => {}), { status: "error" });
  });
});
