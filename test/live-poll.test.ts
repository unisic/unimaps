import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { LIVE_FETCH_TIMEOUT_MS } from "../lib/client/live-poll";
import { createLivePoll } from "../lib/client/live-poll";
import { fetchJSON, getConnections, getTripsBatch, HttpError, vehiclesFetcher } from "../lib/client/api";
import { getAnnouncementsSnapshot, refreshAnnouncements } from "../lib/client/announcements";

/** Deterministic clock: timers fire in order as `advance` moves time; microtasks are flushed between them. */
class FakeClock {
  t = 1_000_000;
  private id = 0;
  timers = new Map<number, { at: number; fn: () => void }>();
  now = (): number => this.t;
  setTimer = (fn: () => void, ms: number): number => {
    const id = ++this.id;
    this.timers.set(id, { at: this.t + ms, fn });
    return id;
  };
  clearTimer = (h: unknown): void => {
    this.timers.delete(h as number);
  };
  async flush(): Promise<void> {
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  }
  async advance(ms: number): Promise<void> {
    const end = this.t + ms;
    for (;;) {
      let nextId = -1;
      let nextAt = Infinity;
      for (const [id, tm] of this.timers) if (tm.at <= end && tm.at < nextAt) [nextId, nextAt] = [id, tm.at];
      if (nextId < 0) break;
      const tm = this.timers.get(nextId)!;
      this.timers.delete(nextId);
      this.t = tm.at;
      tm.fn();
      await this.flush();
    }
    this.t = end;
    await this.flush();
  }
}

function harness(opts: { visible?: () => boolean; load?: (signal: AbortSignal, n: number) => Promise<string> } = {}) {
  const clock = new FakeClock();
  const calls: Array<{ at: number; signal: AbortSignal }> = [];
  const oks: Array<{ at: number; payload: string }> = [];
  const fails: Array<{ at: number; err: unknown }> = [];
  const starts: number[] = [];
  const poll = createLivePoll<string>({
    onStart: () => starts.push(clock.t),
    load: (signal) => {
      calls.push({ at: clock.t, signal });
      return opts.load ? opts.load(signal, calls.length) : Promise.resolve(`r${calls.length}`);
    },
    onOk: (payload, at) => oks.push({ at, payload }),
    onFail: (err, at) => fails.push({ at, err }),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    isVisible: opts.visible,
    rnd: () => 0.5, // no jitter
  });
  return { clock, calls, oks, fails, starts, poll };
}

/** start the loop and let the first (synchronous-start) request settle, like a real event loop would */
const boot = async (h: { poll: { start(): void }; clock: FakeClock }): Promise<void> => {
  h.poll.start();
  await h.clock.flush();
};

const abortable = (signal: AbortSignal): Promise<never> =>
  new Promise((_, rej) => signal.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError"))));

describe("createLivePoll — cadence", () => {
  it("polls immediately, then every 10 s (4 polls in 35 s)", async () => {
    const h = harness();
    await boot(h);
    await h.clock.flush();
    assert.equal(h.calls.length, 1);
    await h.clock.advance(35_000);
    assert.equal(h.calls.length, 4);
    assert.deepEqual(h.calls.map((c) => c.at - 1_000_000), [0, 10_000, 20_000, 30_000]);
    h.poll.stop();
  });

  it("start() twice does not double the chain", async () => {
    const h = harness();
    await boot(h);
    h.poll.start();
    await h.clock.flush();
    await h.clock.advance(25_000);
    assert.equal(h.calls.length, 3);
    h.poll.stop();
  });
});

describe("createLivePoll — onStart", () => {
  it("fires once per request, right before it is sent", async () => {
    const h = harness();
    await boot(h);
    await h.clock.advance(10_001);
    assert.equal(h.starts.length, 2);
    assert.equal(h.starts.length, h.calls.length);
    h.poll.stop();
  });
});

describe("createLivePoll — no pile-ups", () => {
  it("never overlaps: a slow request delays the next poll instead of stacking another one", async () => {
    let release: (v: string) => void = () => {};
    const h = harness({ load: (_s, n) => (n === 1 ? new Promise<string>((r) => (release = r)) : Promise.resolve("ok")) });
    await boot(h);
    await h.clock.advance(9_000); // still the first request in flight
    h.poll.kick(); // visibility catch-up must not start a second one
    h.poll.refreshNow(); // neither must the manual button
    h.poll.tick();
    await h.clock.advance(2_000);
    assert.equal(h.calls.length, 1);
    release("slow");
    await h.clock.flush();
    assert.equal(h.oks.length, 1);
    await h.clock.advance(10_001); // next poll is armed AFTER settle: 10 s later
    assert.equal(h.calls.length, 2);
    h.poll.stop();
  });

  it("a hung request is aborted after the timeout and counts as a failure (backoff 20 s)", async () => {
    const h = harness({ load: (s, n) => (n === 1 ? abortable(s) : Promise.resolve("ok")) });
    await boot(h);
    await h.clock.advance(LIVE_FETCH_TIMEOUT_MS + 1);
    assert.equal(h.calls[0].signal.aborted, true);
    assert.equal(h.fails.length, 1);
    assert.equal(h.poll.stats().failures, 1);
    const failedAt = h.fails[0].at;
    await h.clock.advance(19_000);
    assert.equal(h.calls.length, 1); // still backing off
    await h.clock.advance(2_000);
    assert.equal(h.calls.length, 2);
    assert.equal(h.calls[1].at - failedAt, 20_000);
    h.poll.stop();
  });
});

describe("createLivePoll — failures and recovery", () => {
  it("backs off 20 / 30 / 30 s and resets to 10 s after a success", async () => {
    let failing = true;
    const h = harness({ load: () => (failing ? Promise.reject(new Error("502")) : Promise.resolve("ok")) });
    await boot(h);
    await h.clock.advance(200_000);
    const gaps = h.calls.slice(1).map((c, i) => c.at - h.calls[i].at);
    assert.deepEqual(gaps.slice(0, 4), [20_000, 30_000, 30_000, 30_000]);
    failing = false;
    await h.clock.advance(30_001); // next attempt succeeds
    const n = h.calls.length;
    await h.clock.advance(10_001);
    assert.equal(h.calls.length, n + 1); // back on the 10 s cadence
    assert.equal(h.poll.stats().failures, 0);
    h.poll.stop();
  });
});

describe("createLivePoll — visibility", () => {
  it("hidden page: stays armed but does not fetch; becoming visible catches up at once", async () => {
    let visible = false;
    const h = harness({ visible: () => visible });
    await boot(h);
    await h.clock.advance(60_000);
    assert.equal(h.calls.length, 0);
    visible = true;
    h.poll.kick();
    await h.clock.flush();
    assert.equal(h.calls.length, 1);
    h.poll.stop();
  });

  it("kick() right after a fresh success is ignored (< 5 s old), but not once it is old enough", async () => {
    const h = harness();
    await boot(h);
    await h.clock.advance(1_000);
    h.poll.kick();
    await h.clock.flush();
    assert.equal(h.calls.length, 1);
    await h.clock.advance(5_000);
    h.poll.kick();
    await h.clock.flush();
    assert.equal(h.calls.length, 2);
    h.poll.stop();
  });
});

describe("createLivePoll — watchdog and stop", () => {
  it("re-arms a chain whose timer was lost (OS freeze / throttling), once it is overdue", async () => {
    const h = harness();
    await boot(h);
    await h.clock.advance(1_000);
    h.clock.timers.clear(); // the timer vanished, as after an iOS suspend
    h.clock.t += 60_000; // time passes
    h.poll.tick();
    await h.clock.flush();
    assert.equal(h.calls.length, 2);
    h.poll.stop();
  });

  it("watchdog leaves a healthy chain alone", async () => {
    const h = harness();
    await boot(h);
    await h.clock.advance(4_000);
    h.poll.tick();
    await h.clock.advance(4_000);
    h.poll.tick();
    await h.clock.flush();
    assert.equal(h.calls.length, 1);
    h.poll.stop();
  });

  it("stop() aborts the in-flight request, ignores its late result and arms nothing", async () => {
    let release: (v: string) => void = () => {};
    const h = harness({ load: () => new Promise<string>((r) => (release = r)) });
    await boot(h);
    await h.clock.flush();
    h.poll.stop();
    assert.equal(h.calls[0].signal.aborted, true);
    release("late");
    await h.clock.advance(60_000);
    assert.equal(h.oks.length, 0);
    assert.equal(h.calls.length, 1);
    assert.equal(h.clock.timers.size, 0);
  });

  it("stop() then start() mid-request: the aborted request is not a failure and the restart polls at once", async () => {
    const h = harness({ load: (s, n) => (n === 1 ? abortable(s) : Promise.resolve("ok")) });
    await boot(h);
    h.poll.stop();
    h.poll.start();
    await h.clock.flush();
    assert.equal(h.fails.length, 0);
    assert.equal(h.calls.length, 2);
    assert.equal(h.oks.length, 1);
    assert.equal(h.poll.stats().failures, 0);
    await h.clock.advance(10_001); // healthy 10 s cadence, not a 20 s backoff
    assert.equal(h.calls.length, 3);
    h.poll.stop();
  });
});

describe("getConnections — a failed search is not an empty result", () => {
  it("rejects on HTTP 502 instead of resolving [] (the modal shows its error/retry state)", async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response("bad gateway", { status: 502 });
    try {
      await assert.rejects(getConnections("1", "2"), (e: unknown) => e instanceof HttpError && e.status === 502);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("getConnections: a refusal that passes by itself is asked again", () => {
  /** answers with `statuses` in turn (the last one repeats); every wait runs at once */
  const server = (t: { mock: typeof import("node:test").mock }, ...statuses: number[]) => {
    const waits: number[] = [];
    t.mock.method(globalThis, "setTimeout", ((fn: () => void, ms: number) => {
      // the deadline of each request never fires here
      if (ms < LIVE_FETCH_TIMEOUT_MS) {
        waits.push(ms);
        queueMicrotask(fn);
      }
      return 0;
    }) as unknown as typeof setTimeout);
    let n = 0;
    t.mock.method(globalThis, "fetch", async () => {
      const status = statuses[Math.min(n++, statuses.length - 1)];
      return status === 200 ? Response.json({ count: 1, connections: [{ legs: [] }] }) : new Response("{}", { status });
    });
    return { waits, calls: () => n };
  };

  it("a 429 (search budget spent) and a 503 (a network still loading) end in the answer", async (t) => {
    const s = server(t, 429, 503, 503, 200);
    assert.equal((await getConnections("21071", "ks:katowice")).connections.length, 1);
    assert.equal(s.calls(), 4);
  });

  it("gives up after its retries with the server's status, and asks a 400 or a 500 once", async (t) => {
    const s = server(t, 429);
    await assert.rejects(getConnections("1", "2"), (e: unknown) => e instanceof HttpError && e.status === 429);
    assert.equal(s.calls(), s.waits.length + 1);
    for (const status of [400, 500]) {
      t.mock.restoreAll();
      const one = server(t, status);
      await assert.rejects(getConnections("1", "2"), (e: unknown) => e instanceof HttpError && e.status === status);
      assert.equal(one.calls(), 1);
    }
  });

  it("an abort during the wait ends it: the closed dialog asks no more", async (t) => {
    let calls = 0;
    t.mock.method(globalThis, "fetch", async () => (calls++, new Response("{}", { status: 429 })));
    const own = new AbortController();
    const search = getConnections("1", "2", undefined, own.signal);
    setTimeout(() => own.abort(new DOMException("closed", "AbortError")), 30);
    await assert.rejects(search, (e: unknown) => e instanceof DOMException && e.name === "AbortError");
    assert.equal(calls, 1);
  });
});

describe("swr fetchers: a hung socket never wedges the poll chain", () => {
  it("gives vehiclesFetcher and a signal-less fetchJSON a timeout, follows a caller's own signal", async () => {
    const realFetch = globalThis.fetch;
    const seen: (AbortSignal | null | undefined)[] = [];
    globalThis.fetch = async (_u: string | URL | Request, init?: RequestInit) => {
      seen.push(init?.signal);
      return Response.json({ vehicles: [] });
    };
    try {
      const own = new AbortController();
      await vehiclesFetcher("/api/vehicles");
      await fetchJSON("/api/stops");
      assert.ok(seen[0] instanceof AbortSignal);
      assert.ok(seen[1] instanceof AbortSignal);
      // aborted before the request: the request starts aborted with the caller's reason
      own.abort();
      await fetchJSON("/api/line", { signal: own.signal });
      assert.ok(seen[2]?.aborted);
      assert.equal(seen[2]?.reason, own.signal.reason);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  /* pending until its signal aborts, rejecting with the signal's reason like fetch */
  const hang = async (_u: string | URL | Request, init?: RequestInit): Promise<Response> =>
    new Promise((_, rej) => init?.signal?.addEventListener("abort", () => rej(init.signal?.reason)));

  it("a caller's own signal still gets the deadline; timeoutMs sets a longer one", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    t.mock.method(globalThis, "fetch", hang);
    const own = new AbortController();
    const removed = t.mock.method(own.signal, "removeEventListener");
    const trip = fetchJSON("/api/trip_execution/1", { signal: own.signal });
    const status = fetchJSON("/api/status", { timeoutMs: 60_000 });
    let statusDone = false;
    status.catch(() => {}).finally(() => (statusDone = true));
    t.mock.timers.tick(LIVE_FETCH_TIMEOUT_MS);
    await assert.rejects(trip, (e: unknown) => e instanceof DOMException && e.name === "TimeoutError");
    assert.equal(own.signal.aborted, false, "the caller's controller is not aborted by the deadline");
    assert.equal(removed.mock.callCount(), 1, "the abort listener is released when the request settles");
    await new Promise((r) => setImmediate(r));
    assert.equal(statusDone, false);
    t.mock.timers.tick(60_000 - LIVE_FETCH_TIMEOUT_MS);
    await assert.rejects(status, (e: unknown) => e instanceof DOMException && e.name === "TimeoutError");
  });

  it("the caller's abort still cancels at once, with its reason", async (t) => {
    t.mock.method(globalThis, "fetch", hang);
    const own = new AbortController();
    const p = fetchJSON("/api/geocode?q=a", { signal: own.signal });
    own.abort();
    await assert.rejects(p, (e: unknown) => e instanceof DOMException && e.name === "AbortError");
  });
});

describe("announcements — stale-while-error", () => {
  it("a failed refresh after a successful one keeps status 'ready' and the items (the unread dot stays)", async () => {
    const realFetch = globalThis.fetch;
    try {
      globalThis.fetch = async () =>
        Response.json({ hash: "h1", announcements: [{ content_markdown: "Objazd" }] });
      await refreshAnnouncements();
      assert.equal(getAnnouncementsSnapshot().status, "ready");
      globalThis.fetch = async () => {
        throw new TypeError("network down");
      };
      await refreshAnnouncements();
      const snap = getAnnouncementsSnapshot();
      assert.equal(snap.status, "ready");
      assert.equal(snap.items.length, 1);
      assert.equal(snap.hash, "h1");
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("getTripsBatch — throttled batch", () => {
  it("a 429 on /api/trips does not fan out into one /api/trip request per id", async () => {
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      return new Response("slow down", { status: 429 });
    };
    try {
      const res = await getTripsBatch(["t429-a", "t429-b"]);
      assert.equal(calls, 1);
      assert.equal(res.size, 0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("a timed-out batch does not fan out either", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let calls = 0;
    t.mock.method(globalThis, "fetch", (_u: string | URL | Request, init?: RequestInit) => {
      // only the batch hangs: a per-id fan-out fails fast on `calls` instead of waiting for its own deadlines
      if (++calls > 1) return Promise.reject(new TypeError("network"));
      return new Promise((_, rej) => init?.signal?.addEventListener("abort", () => rej(init.signal?.reason)));
    });
    const p = getTripsBatch(["tslow-a", "tslow-b"]);
    t.mock.timers.tick(LIVE_FETCH_TIMEOUT_MS);
    const res = await p;
    assert.equal(calls, 1);
    assert.equal(res.size, 0);
  });
});
