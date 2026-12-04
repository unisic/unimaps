import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  fleetWatches,
  forgetFleetWatch,
  newsPushOn,
  setFleetWatch,
  setNewsPush,
} from "../lib/client/alerts";

describe("fleet watches", () => {
  it("keep a rybnik side apart from the same GZM side", () => {
    const later = Date.now() + 3_600_000;
    const store = new Map([["kb:fleetWatch", JSON.stringify({ "3_12": later, "123": later, "rybnik:3_12": later, "rybnik:3_JASTRZEBIE_7": later, "rybnik:9": 1 })]]);
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } },
    });
    try {
      assert.deepEqual([...fleetWatches("gzm")].sort(), ["123", "3_12"]);
      assert.deepEqual([...fleetWatches("rybnik")], ["3_12", "3_JASTRZEBIE_7"]);
      forgetFleetWatch("3_12", "rybnik");
      assert.deepEqual([...fleetWatches("rybnik")], ["3_JASTRZEBIE_7"]);
      assert.deepEqual([...fleetWatches("gzm")].sort(), ["123", "3_12"]);
    } finally {
      Reflect.deleteProperty(globalThis, "window");
    }
  });

  it("keep a watch whose unsubscribe the server refused", async (t) => {
    const store = new Map([["kb:fleetWatch", JSON.stringify({ "123": Date.now() + 3_600_000 })]]);
    const sub = { toJSON: () => ({ endpoint: "https://push.test/1" }) };
    let subscribed: typeof sub | null = sub;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } },
    });
    const prevNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => subscribed } }) } },
    });
    Object.defineProperty(globalThis, "Notification", { configurable: true, value: { permission: "granted" } });
    let status = 503;
    const fetchMock = t.mock.method(globalThis, "fetch", async () => new Response(null, { status }));
    try {
      assert.equal(await setFleetWatch("123", false, "gzm"), false);
      assert.deepEqual([...fleetWatches("gzm")], ["123"], "a 503 on DELETE: the server still pushes, the button stays on");
      status = 429;
      assert.equal(await setFleetWatch("123", false, "gzm"), false);
      assert.deepEqual([...fleetWatches("gzm")], ["123"]);
      status = 200;
      assert.equal(await setFleetWatch("123", false, "gzm"), true);
      assert.deepEqual([...fleetWatches("gzm")], [], "removed once the server confirmed");

      for (status of [400, 404]) {
        store.set("kb:fleetWatch", JSON.stringify({ "123": Date.now() + 3_600_000 }));
        assert.equal(await setFleetWatch("123", false, "gzm"), false);
        assert.deepEqual([...fleetWatches("gzm")], [], `a ${status} on DELETE: the server holds no watch`);
      }

      store.set("kb:fleetWatch", JSON.stringify({ "123": Date.now() + 3_600_000 }));
      subscribed = null;
      const calls = fetchMock.mock.callCount();
      assert.equal(await setFleetWatch("123", false, "gzm"), false);
      assert.deepEqual([...fleetWatches("gzm")], [], "no subscription, no server watch to keep");
      assert.equal(fetchMock.mock.callCount(), calls);
    } finally {
      Reflect.deleteProperty(globalThis, "window");
      Reflect.deleteProperty(globalThis, "Notification");
      if (prevNav) Object.defineProperty(globalThis, "navigator", prevNav);
      else Reflect.deleteProperty(globalThis, "navigator");
    }
  });
});

describe("setNewsPush silentReannounce", () => {
  it("preserves kb:newsPush when a silent re-announce gets a transient HTTP 500", async (t) => {
    const store = new Map<string, string>([["kb:newsPush", "1"]]);
    const fakeSub = { toJSON: () => ({ endpoint: "https://push.test/1" }) };
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        localStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => void store.set(k, v),
        },
        PushManager: function PushManager() {},
      },
    });
    const prevNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        serviceWorker: {
          ready: Promise.resolve({
            pushManager: { getSubscription: async () => fakeSub },
          }),
        },
      },
    });
    t.mock.method(globalThis, "fetch", async () => new Response("err", { status: 503 }));
    try {
      const ok = await setNewsPush("bb", true, { silentReannounce: true });
      assert.equal(ok, false);
      assert.equal(newsPushOn("bb"), true, "transient 5xx during silent re-announce must not wipe user preference");

      const disableOk = await setNewsPush("bb", false);
      assert.equal(disableOk, false);
      assert.equal(newsPushOn("bb"), true, "failed disable (HTTP 503) must preserve saved preference to match UI rollback");
    } finally {
      Reflect.deleteProperty(globalThis, "window");
      if (prevNav) Object.defineProperty(globalThis, "navigator", prevNav);
      else Reflect.deleteProperty(globalThis, "navigator");
    }
  });
});
