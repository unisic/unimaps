import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { startAlertWatchers, type Alert } from "../lib/client/alerts";

const NOW_MS = 1_800_000_000_000;
const alert = (over: Partial<Alert> = {}): Alert => ({
  key: "kb:e1#4",
  designator: "123",
  stopName: "Szczyrk Biła",
  line: "120",
  dest: "Bielsko-Biała",
  leadMin: 5,
  until: NOW_MS / 1000 + 60,
  ...over,
});

/* a window with localStorage and the listeners it holds */
function fakeWindow(stored: Alert[]) {
  const store = new Map<string, string>([["kb:alerts", JSON.stringify(stored)]]);
  const listeners = new Map<string, (e: unknown) => void>();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      },
      addEventListener: (t: string, fn: (e: unknown) => void) => void listeners.set(t, fn),
      removeEventListener: (t: string, fn: (e: unknown) => void) => {
        if (listeners.get(t) === fn) listeners.delete(t);
      },
    },
  });
  return { store, listeners };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

describe("alert watchers without a UI reading the list", () => {
  it("drop the alerts of a failing board past `until`; follow a removal in another tab; hold storage only while they run", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: NOW_MS });
    const w = fakeWindow([alert(), alert({ key: "kb:e2#4", designator: "456", until: NOW_MS / 1000 + 3600 })]);
    let aborted = false;
    t.mock.method(globalThis, "fetch", (url: string, init?: RequestInit) => {
      if (url.includes("/123/")) {
        // stop 123's board fails after its alert's deadline
        t.mock.timers.setTime(NOW_MS + 120_000);
        return Promise.reject(new TypeError("network down"));
      }
      // stop 456's board hangs until its poll is cancelled
      return new Promise((_, rej) =>
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          rej(init.signal?.reason);
        }),
      );
    });
    try {
      startAlertWatchers("bb");
      assert.ok(w.listeners.has("storage"), "the storage listener runs with the watchers");
      await flush();
      assert.deepEqual(
        (JSON.parse(w.store.get("kb:alerts")!) as Alert[]).map((a) => a.key),
        ["kb:e2#4"],
      );
      assert.equal(aborted, false);

      const onStorage = w.listeners.get("storage")!;
      w.store.set("kb:alerts", "[]");
      onStorage({ key: "kb:alerts" });
      await flush();
      assert.equal(aborted, true, "the board poll of the alert removed in another tab is cancelled");
      assert.equal(w.listeners.has("storage"), false, "released with the last watcher");
    } finally {
      Reflect.deleteProperty(globalThis, "window");
    }
  });
});
