<script module lang="ts">
  import { OP_DOT } from "@/components/topbar";
  import type { DayLoad, TtRow } from "@/lib/client/timetable";
  import type { DepartureRow } from "@/lib/client/types";
  import { boardExtension, warsawDayTs } from "@/lib/shared/departures";

  /** "arr": a rail station's arrivals, a live board like "live" */
  type Tab = "live" | "arr" | "tt";

  const TABS: readonly (readonly [Tab, string])[] = [
    ["live", "Odjazdy"],
    ["arr", "Przyjazdy"],
    ["tt", "Rozkład"],
  ];

  /** A timetable departure on the absolute time line, shaped as a board row so it sorts with the live ones. */
  interface SchedItem {
    trip_id: number | string;
    operator?: "KB" | "MZK" | "GZM";
    planTs: number;
    date: string;
    row: DepartureRow;
  }

  /** How far the live board is extended with timetable rows (`at` = horizon, epoch s). */
  interface Reveal {
    at: number | null;
    busy: boolean;
    err: boolean;
    /** tapped at least once: an empty answer then reads "none", not a silently vanished button */
    tried: boolean;
  }
  const REVEAL_IDLE: Reveal = { at: null, busy: false, err: false, tried: false };
  /** departures added per "Pokaż wcześniejsze / późniejsze" tap */
  const REVEAL_STEP = 10;

  /* per rows array (one array = one stop-day), so the Intl work runs once per loaded day */
  const schedCache = new WeakMap<readonly TtRow[], SchedItem[]>();
  /** the whole-stop board has no timetable around it: the timetable is this pole's, and of departures only */
  const NO_SCHED: readonly SchedItem[] = [];

  function schedOfDay(date: string, rows: readonly TtRow[]): SchedItem[] {
    const hit = schedCache.get(rows);
    if (hit) return hit;
    const out: SchedItem[] = [];
    for (const { dp, line, dir } of rows) {
      const planTs = warsawDayTs(date, dp.departure);
      if (planTs == null) continue;
      out.push({
        trip_id: dp.trip_id,
        operator: dp.operator,
        planTs,
        date,
        row: {
          operator: dp.operator,
          agency: dp.agency,
          line_name: line,
          trip_id: dp.trip_id,
          plan_ts: planTs,
          eta_ts: null,
          delay_sec: null,
          row_key: `tt:${date}:${dp.trip_id}:${dp.departure}`,
          platform: dp.platform,
          trip_name: dp.trip_name,
          direction: dir || undefined,
        },
      });
    }
    schedCache.set(rows, out);
    return out;
  }

  /** The board's timetable rows: today and tomorrow only (a day picked in the "Rozkład" tab never joins the board). */
  function schedOf(days: ReadonlyMap<string, DayLoad>, dates: readonly string[]): SchedItem[] {
    const out: SchedItem[] = [];
    for (const date of dates) {
      const d = days.get(date);
      if (d?.status === "ok") out.push(...schedOfDay(date, d.rows));
    }
    return out;
  }

  /** Line filter key: operator + line (a KB and an MZK line can share a name). */
  const lineKey = (row: DepartureRow) => `${row.operator ?? ""}:${row.line_name || row.symbol || "?"}`;
  const onLine = (row: DepartureRow, sel: string | null) => sel == null || lineKey(row) === sel;

  /* the stuck tabs ride this far into the scroller's top edge: of their 10 px top padding 8 stay under the bar */
  const TUCK = 2;
  /* the bar's round buttons: 20 px glyphs in the text colour, a pressed one (the starred stop) keeps its primary */
  const BAR_ICONS = "flex *:text-[20px] *:not-aria-pressed:text-text";
  /* a board row: the 62 px departure card of the grouped list */
  const ROW =
    "tap-row flex min-h-[62px] w-full min-w-0 items-center gap-3 rounded-[inherit] py-2 pl-3 pr-3.5 text-left hover:bg-tint/5 active:bg-tint/8";

  /** One minute of the "Rozkład" grid. `mark`: the legend letter of a course unlike its group (destination, stand). */
  interface TtCell {
    s: SchedItem;
    key: string;
    mark: string | null;
    label: string;
  }
  /** A line and direction of the "Rozkład" grid, an hour per row. */
  interface TtGroup {
    key: string;
    line: string;
    operator?: DepartureRow["operator"];
    agency?: string;
    dir: string;
    plat: string;
    rows: { hour: string; cells: TtCell[] }[];
    legend: string[];
  }

  type Ext = ReturnType<typeof boardExtension<SchedItem>>;

  /** Filtered AFTER boardExtension: which timetable rows the live board already lists must not depend on the filter. */
  function filterExt(ext: Ext, sel: string | null): Ext {
    if (sel == null) return ext;
    const f = (l: SchedItem[]) => l.filter((s) => onLine(s.row, sel));
    return { ...ext, earlier: f(ext.earlier), gaps: f(ext.gaps), later: f(ext.later) };
  }

  /** boardExtension at the server-aligned current instant; event handlers only, never in a derived. */
  function extensionNow(
    days: ReadonlyMap<string, DayLoad>,
    dates: readonly string[],
    live: readonly DepartureRow[] | null,
    skewSec: number,
    sel: string | null,
  ) {
    return filterExt(boardExtension(schedOf(days, dates), live ?? [], Date.now() / 1000 + skewSec), sel);
  }
</script>

<script lang="ts">
  import { onDestroy, untrack } from "svelte";

  import BottomSheet from "@/components/BottomSheet.svelte";
  import Icon from "@/components/Icon.svelte";
  import {
    CalendarBlankIcon,
    CaretDownIcon,
    CaretUpIcon,
    CheckIcon,
    DotsThreeVerticalIcon,
    PathIcon,
    PersonSimpleWalkIcon,
    RssSimpleIcon,
    ShareNetworkIcon,
    WarningCircleIcon,
    WheelchairIcon,
    XIcon,
  } from "@/components/icon-paths";
  import { chip, CHIP, CHIP_OFF } from "@/components/ui";
  import EmptyState from "@/components/ui/EmptyState.svelte";
  import ErrorState from "@/components/ui/ErrorState.svelte";
  import IconButton from "@/components/ui/IconButton.svelte";
  import ChipStrip from "@/components/ui/ChipStrip.svelte";
  import LineBadge from "@/components/ui/LineBadge.svelte";
  import LiveMark from "@/components/ui/LiveMark.svelte";
  import RequestStopTag from "@/components/ui/RequestStopTag.svelte";
  import { share } from "@/components/ui/ShareLink.svelte";
  import SkeletonRows from "@/components/ui/SkeletonRows.svelte";
  import StarIcon from "@/components/ui/StarIcon.svelte";
  import { fetchJSON, isWarming } from "@/lib/client/api";
  import { CITY, cityOfId, GZM_LOADING } from "@/lib/client/city";
  import { favorites } from "@/lib/client/favorites";
  import {
    delayClass,
    delayTxt,
    displayStopName,
    formatDayLabel,
    formatPlatform,
    isBusStation,
    offsetDateISO,
    operatorColor,
    withoutRequestTail,
  } from "@/lib/client/format";
  import { formatWalk } from "@/lib/client/geo";
  import { createLivePoll, LIVE_STALE_MS, type LivePoll } from "@/lib/client/live-poll";
  import { isReplacementBus, trainLabel, viaText } from "@/lib/client/rail";
  import { loadDay, NO_WARNINGS, type Warnings } from "@/lib/client/timetable";
  import type { DeparturesResponse, Stop, Vehicle } from "@/lib/client/types";
  import { indexVehicles, rowVehicle } from "@/lib/client/vehicleIndex";
  import {
    AUTO_AHEAD_SEC,
    autoLaterHorizon,
    compareLines,
    delayMinutes,
    etaClock,
    etaLabel,
    hhmm,
    isGone,
    nextEarlierHorizon,
    nextLaterHorizon,
    resolveTiming,
    schedTiming,
    schedVehicle,
    sortBoard,
    uniqueKeys,
    warsawDateISO,
    type BoardItem,
    type Timing,
  } from "@/lib/shared/departures";
  import { agencyStyle } from "@/lib/shared/cities";
  import { gzmStopKey } from "@/lib/shared/gzm-stop-key";

  let {
    stop,
    desktop,
    vehicles,
    onClose,
    onShowLive,
    onShowStatic,
    onPlanRoute,
    walkM,
    onBoardVehicles,
  }: {
    stop: Stop;
    desktop: boolean;
    vehicles?: Vehicle[];
    onClose: () => void;
    onShowLive: (execId: string, tripId: string | number | null) => void;
    /** `planTs`: the tapped row's planned departure at this stop (epoch s) */
    onShowStatic: (tripId: string | number, planTs: number) => void;
    onPlanRoute?: (s: Stop) => void;
    /** straight-line distance from the user's location, rounded to 10 m; null = unknown or too far */
    walkM?: number | null;
    /** the live buses of the board's departures still ahead: the only fleet the map draws while this stop is open */
    onBoardVehicles?: (stopId: string, ids: ReadonlySet<string>) => void;
  } = $props();

  let tab = $state<Tab>("live");
  const tabs = $derived(TABS.filter(([key]) => key !== "arr" || stop.rail));
  const arrivals = $derived(tab === "arr");
  /** a live board is shown: departures or arrivals */
  const onBoard = $derived(tab !== "tt");
  /** "odjazdów" / "przyjazdów" of the notes */
  const calls = $derived(arrivals ? "przyjazdów" : "odjazdów");

  const vix = $derived(indexVehicles(vehicles));

  /* a string: a new stop object for the same stop must not restart the poll or the timetable loads */
  const designator = $derived(stop.designator);

  let liveRows = $state.raw<DepartureRow[] | null>(null);
  /* "warming": the server is still loading the GZM data (503); the poll keeps retrying */
  let liveErr = $state<false | "error" | "warming">(false);
  let liveWarn = $state.raw<Warnings>(NO_WARNINGS);
  /* "Cały przystanek": the board of every same-name pole nearby (the server says how many there are) */
  let wholeStop = $state(false);
  let poles = $state(0);
  /* "now" on the SERVER's clock (epoch s): every row time is an absolute instant, so there is no
     seconds-of-day / midnight arithmetic left, and a wrong device clock cannot shift the countdowns.
     skew = server_ts - device clock, refreshed by every successful fetch. */
  let skew = 0;
  let nowTs = $state(Date.now() / 1000);
  /* server clock (epoch s) of the last SUCCESSFUL fetch: a list whose rows have all aged out while
     refetches keep failing must read as "no fresh data", not as "no departures" */
  let fetchedTs = $state(0);
  /* device clock (ms) of the last successful fetch + a 5 s tick: drives the "data is old" stamp */
  let lastOkMs = $state(0);
  let nowMs = $state(Date.now());
  /* the .stagger entrance animation must play ONCE: a keyed reorder re-inserts DOM nodes and would
     replay it on every row that moves */
  let fresh = $state(true);
  /* module-level store: the palette's favorites section updates live too */
  const fav = $derived(favorites.isFav(stop.designator));
  const isStation = $derived(isBusStation(stop.name, stop));
  /* the stop's network: a rail station's lines take that network's colours on any page */
  const stopCity = $derived(cityOfId(stop.designator));
  /* the title and its post badge: a zbiorkom pole's number is the tail of its name, a BB stop's is its symbol */
  const head = $derived.by(() => {
    const raw = stop.onRequest ? withoutRequestTail(stop.name) : stop.name;
    if (stop.operator !== "GZM" || stop.rail) return { name: displayStopName(raw), post: stop.symbol ?? "" };
    const key = gzmStopKey(raw);
    return { name: displayStopName(key), post: raw.slice(key.length).trim() };
  });

  /* the list has scrolled under the stuck tabs: the bar takes the tabs' tone (an observer on the list's top edge, no
     scroll handler) */
  let topEl: HTMLDivElement | undefined = $state();
  let collapsed = $state(false);
  $effect(() => {
    const root = scrollEl;
    const el = topEl;
    if (!root || !el) return;
    const io = new IntersectionObserver(([e]) => (collapsed = !e.isIntersecting), {
      root,
      rootMargin: `${TUCK}px 0px 0px 0px`,
    });
    io.observe(el);
    return () => io.disconnect();
  });

  /* the ⋮ menu's anchor (viewport px) while it is open, flipped upward if near the bottom */
  let menuAt = $state.raw<{ top?: number; bottom?: number; right: number; maxH: number } | null>(null);
  let menuBtn: HTMLButtonElement | undefined = $state();
  let menuEl: HTMLDivElement | undefined = $state();
  /** the menu's share row copied the link (no share sheet) */
  let copied = $state(false);

  /** Mounts the fixed menu on document.body so BottomSheet's translate3d does not trap its containing block. */
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return {
      destroy() {
        node.remove();
      },
    };
  }

  /* close the ⋮ menu on a tap outside (including sheet drags), resize, or Escape (claimed: the sheet stays open) */
  $effect(() => {
    if (!menuAt) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menuEl?.contains(t) && !menuBtn?.contains(t)) menuAt = null;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      menuAt = null;
      menuBtn?.focus();
    };
    const onDismiss = () => (menuAt = null);
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onDismiss);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onDismiss);
    };
  });

  function menuPos(): { top?: number; bottom?: number; right: number; maxH: number } | null {
    const r = menuBtn?.getBoundingClientRect();
    if (!r) return null;
    const right = Math.max(12, window.innerWidth - r.right);
    const spaceBelow = window.innerHeight - r.bottom - 18;
    const spaceAbove = r.top - 18;
    // at the peek snap the button sits near the bottom: open upward so the menu never clips off-screen
    if (spaceBelow < 220 && spaceAbove > spaceBelow) {
      return { bottom: window.innerHeight - r.top + 6, right, maxH: Math.max(160, spaceAbove) };
    }
    return { top: r.bottom + 6, right, maxH: Math.max(160, spaceBelow) };
  }

  /* live departures: poll controller (lib/client/live-poll), 10 s cadence while visible, per-request timeout,
     backoff, immediate catch-up on visibility/pageshow/focus/online, never two requests in flight, a failing
     refresh never wipes a list we show. The component is keyed by stop.designator in MapApp. */
  let poll: LivePoll | null = null;
  $effect(() => {
    if (!onBoard) return;
    const url = `/api/stop/${encodeURIComponent(designator)}/${arrivals ? "arrivals" : "departures"}${wholeStop ? "?all=1" : ""}`;
    /* restarts on the stop, the board and the whole-stop switch only: nothing below may subscribe */
    return untrack(() => {
      const p = createLivePoll<DeparturesResponse>({
        load: (signal) => fetchJSON<DeparturesResponse>(url, { cache: "no-store", signal }),
        onOk: (d) => {
          if (typeof d.server_ts === "number") skew = d.server_ts - Date.now() / 1000;
          const t = Date.now() / 1000 + skew;
          nowTs = t;
          fetchedTs = t;
          lastOkMs = Date.now();
          liveRows = d.rows ?? [];
          liveWarn = d.warnings ?? [];
          poles = d.poles ?? 0;
          liveErr = false;
        },
        // the error sheet only when there is nothing to show; with a list on screen the next poll retries
        onFail: (err) => {
          if (liveRows === null) liveErr = cityOfId(designator) !== "bb" && isWarming(err) ? "warming" : "error";
        },
        isVisible: () => !document.hidden,
      });
      poll = p;
      p.start();
      const kick = () => p.kick();
      document.addEventListener("visibilitychange", kick);
      window.addEventListener("pageshow", kick);
      window.addEventListener("focus", kick);
      window.addEventListener("online", kick);
      /* 5 s UI tick: countdowns on the server clock + freshness stamp + poll watchdog */
      const id = setInterval(() => {
        nowTs = Date.now() / 1000 + skew;
        nowMs = Date.now();
        p.tick();
      }, 5000);
      return () => {
        p.stop();
        poll = null;
        clearInterval(id);
        document.removeEventListener("visibilitychange", kick);
        window.removeEventListener("pageshow", kick);
        window.removeEventListener("focus", kick);
        window.removeEventListener("online", kick);
      };
    });
  });

  /* the other board is not this one: show the skeleton until it loads */
  function clearBoard() {
    liveRows = null;
    liveErr = false;
    liveWarn = NO_WARNINGS;
  }
  function toggleWhole() {
    clearBoard();
    wholeStop = !wholeStop;
  }
  /** `liveRows` holds arrivals; "Rozkład" keeps the board it was opened from */
  let rowsArrive = false;
  function selectTab(next: Tab) {
    if (next === tab) return;
    if (next !== "tt" && rowsArrive !== (next === "arr")) {
      rowsArrive = next === "arr";
      clearBoard();
    }
    // the lines of the arrivals are not those of the departures
    if (next === "arr" || tab === "arr") selectLine(null);
    tab = next;
  }

  function retryLive() {
    liveErr = false;
    liveRows = null;
    poll?.refreshNow();
  }

  const hasRows = $derived(liveRows !== null);
  $effect(() => {
    if (!hasRows) return;
    const t = setTimeout(() => (fresh = false), 900);
    return () => clearTimeout(t);
  });

  /* the timetable tab has no 5 s tick: keep "now" (and so today's date) moving past midnight there too */
  $effect(() => {
    if (onBoard) return;
    const id = setInterval(() => (nowTs = Date.now() / 1000 + skew), 60_000);
    return () => clearInterval(id);
  });

  /* the stop's timetable per date: today (Warsaw date on the server clock, so a sheet left open rolls over
     at midnight) feeds the earlier/later rows of the live board, tomorrow only once "later" runs past
     today's last departure; the "Rozkład" tab loads the day it shows (today, tomorrow or a picked date).
     Loads live for the whole sheet (one AbortController), so switching tabs never drops a fetch half way. */
  const day0 = $derived(warsawDateISO(nowTs));
  const day1 = $derived(offsetDateISO(day0, 1));
  let days = $state.raw<ReadonlyMap<string, DayLoad>>(new Map());
  const dayLoads = new Map<string, Promise<DayLoad>>();
  const dayAborts = new Map<string, AbortController>();
  const lifeAc = new AbortController();
  onDestroy(() => {
    lifeAc.abort();
    for (const ac of dayAborts.values()) ac.abort();
    dayAborts.clear();
    dayLoads.clear();
  });

  function putDay(date: string, v: DayLoad | null) {
    const next = new Map(days);
    if (v) next.set(date, v);
    else next.delete(date);
    days = next;
  }

  /** Deduped: one request per date while it is in flight or loaded; a failed day is fetched again on the next call. */
  function ensureDay(date: string): Promise<DayLoad> {
    const hit = dayLoads.get(date);
    if (hit) return hit;
    if (lifeAc.signal.aborted) return Promise.resolve({ status: "error" });
    const ac = new AbortController();
    dayAborts.set(date, ac);
    /* a day dropped by pickDate while in flight must not come back */
    const current = () => !lifeAc.signal.aborted && !ac.signal.aborted && dayLoads.get(date) === p;
    const p: Promise<DayLoad> = loadDay(designator, date, ac.signal, () => {
      if (current()) putDay(date, { status: "trips" });
    }).then((res) => {
      if (dayAborts.get(date) === ac) dayAborts.delete(date);
      if (!current()) return res;
      if (res.status === "error") dayLoads.delete(date);
      putDay(date, res);
      return res;
    });
    dayLoads.set(date, p);
    return p;
  }

  /* today loads with the sheet on either tab: the live board fills the courses OnTime leaves out
     (it lists only those with a tracked bus) from it; one request, cached 15 min server-side.
     ensureDay reads only the date and the designator synchronously (its state writes come after an await). */
  $effect(() => {
    void ensureDay(day0);
  });

  /* the day shown in the "Rozkład" tab; null = today, following midnight */
  let ttDate = $state<string | null>(null);
  const ttDay = $derived(ttDate ?? day0);
  $effect(() => {
    void ensureDay(ttDay);
  });
  /* keeps at most today, tomorrow and the picked day (a busy hub is ~450 rows per day) */
  function pickDate(date: string | null) {
    ttDate = date;
    ttShowAll = false;
    const keep = new Set([day0, day1, date ?? day0]);
    for (const [k, ac] of dayAborts) {
      if (!keep.has(k)) {
        ac.abort();
        dayAborts.delete(k);
      }
    }
    for (const k of dayLoads.keys()) if (!keep.has(k)) dayLoads.delete(k);
    if ([...days.keys()].some((k) => !keep.has(k))) days = new Map([...days].filter(([k]) => keep.has(k)));
  }

  const ttLoad = $derived(days.get(ttDay));
  const tt = $derived(ttLoad?.status === "ok" ? ttLoad.rows : null);
  const ttWarn = $derived(ttLoad?.status === "ok" ? ttLoad.warnings : NO_WARNINGS);
  const ttOffline = $derived(ttLoad?.status === "ok" && ttLoad.offline === true);

  /* one line at a time, for both tabs; not remembered (a new sheet starts with every line) */
  let lineSel = $state<string | null>(null);
  let revealSeq = 0;
  function selectLine(next: string | null) {
    if (lineSel === next) return;
    lineSel = next;
    revealSeq++;
    earlier = REVEAL_IDLE;
    later = REVEAL_IDLE;
    ttShowAll = false;
  }
  const lines = $derived.by(() => {
    const m = new Map<string, { line: string; operator?: DepartureRow["operator"]; agency?: string }>();
    const add = (row: DepartureRow) => {
      const line = row.line_name || row.symbol;
      const k = lineKey(row);
      if (line && line !== "?" && !m.has(k)) m.set(k, { line, operator: row.operator, agency: row.agency });
    };
    if (arrivals || !rowsArrive) for (const r of liveRows ?? []) add(r);
    if (!arrivals)
      for (const date of new Set([day0, ttDay])) {
        const d = days.get(date);
        if (d?.status === "ok") for (const s of schedOfDay(date, d.rows)) add(s.row);
      }
    return [...m].sort(([ka, a], [kb, b]) => compareLines(a.line, b.line) || (ka < kb ? -1 : ka > kb ? 1 : 0));
  });

  /** the board goes on into the timetable: this pole's departures */
  const extended = $derived(!wholeStop && !arrivals);
  const sched = $derived(!extended ? NO_SCHED : schedOf(days, [day0, day1]));
  const ext = $derived(filterExt(boardExtension(sched, liveRows ?? [], nowTs), lineSel));
  let earlier = $state.raw<Reveal>(REVEAL_IDLE);
  let later = $state.raw<Reveal>(REVEAL_IDLE);

  /* the extension as of NOW, for the tap handlers: re-read after every await */
  const extNow = () => extensionNow(days, [day0, day1], liveRows, skew, lineSel);

  async function showEarlier() {
    const seq = revealSeq;
    const from = earlier.at;
    earlier = { at: from, busy: true, err: false, tried: true };
    const day = await ensureDay(day0);
    if (lifeAc.signal.aborted || seq !== revealSeq) return;
    const at = day.status === "ok" ? nextEarlierHorizon(extNow().earlier, from, REVEAL_STEP) : null;
    earlier = { at: at ?? from, busy: false, err: day.status !== "ok", tried: true };
  }

  async function showLater() {
    const seq = revealSeq;
    const prev = later.at;
    /* continue from what the board shows now, auto-filled rows included */
    const until = laterUntil;
    later = { at: prev, busy: true, err: false, tried: true };
    let ok = (await ensureDay(day0)).status === "ok";
    if (lifeAc.signal.aborted || seq !== revealSeq) return;
    let next = extNow().later;
    if (ok && next.filter((s) => until == null || s.planTs > until).length < REVEAL_STEP) {
      // today's timetable runs out: continue into tomorrow's
      ok = (await ensureDay(day1)).status === "ok";
      if (lifeAc.signal.aborted || seq !== revealSeq) return;
      next = extNow().later;
    }
    const at = nextLaterHorizon(next, until, REVEAL_STEP);
    later = { at: at ?? prev, busy: false, err: !ok && at == null, tried: true };
  }

  const earlierShown = $derived.by(() => {
    const from = earlier.at;
    if (from == null) return [];
    return ext.earlier
      .filter((s) => s.planTs >= from)
      .map((s) => {
        const veh = schedVehicle(s, vix.bySched, nowTs);
        return { s, veh, timing: schedTiming(s.planTs, veh) };
      });
  });
  const earlierKeys = $derived(uniqueKeys(earlierShown.map((e) => e.s.row)));
  /* nothing left to reveal: the earliest/latest timetable row is already on screen (or there is none) */
  const earliestTs = $derived(ext.earlier.length ? ext.earlier[0].planTs : null);
  const latestTs = $derived(ext.later.length ? ext.later[ext.later.length - 1].planTs : null);
  const dayLabel = (date: string) => (date === day0 ? null : formatDayLabel(date, day0));

  /* ONE canonical ETA per row (lib/shared/departures): the countdown on screen and the order of the
     list come from the same number, nearest departure first, as displayed. Timetable rows join the
     same order: the courses the live board misses (OnTime lists only tracked ones), then departures
     past its end up to an hour ahead / its last live row and until it holds AUTO_MIN_ROWS, further
     after "Pokaż późniejsze". A timetable row whose bus is on the road carries that bus's delay. */
  const boardState = $derived.by(() => {
    type Entry = BoardItem<DepartureRow> & { veh: Vehicle | null; sched: SchedItem | null };
    const items: Entry[] = (liveRows ?? [])
      .filter((row) => onLine(row, lineSel))
      .map((row) => {
        const veh = rowVehicle(row, vix);
        return { row, veh, timing: resolveTiming(row, veh), sched: null };
      });
    const addSched = (s: SchedItem) => {
      const veh = schedVehicle(s, vix.bySched, nowTs);
      items.push({ row: s.row, veh, timing: schedTiming(s.planTs, veh), sched: s });
    };
    for (const s of ext.gaps) addSched(s);
    const shown = items.filter((it) => !isGone(it.timing, nowTs)).length;
    const auto = autoLaterHorizon(ext.later, shown, Math.max(nowTs + AUTO_AHEAD_SEC, ext.liveEnd ?? 0));
    const until = auto == null ? later.at : later.at == null ? auto : Math.max(auto, later.at);
    if (until != null) {
      for (const s of ext.later) {
        if (s.planTs > until) break;
        addSched(s);
      }
    }
    const sorted = sortBoard(items, nowTs);
    const keys = uniqueKeys(sorted.map((it) => it.row));
    return { board: sorted.map((it, i) => ({ ...it, key: keys[i] })), laterUntil: until };
  });
  const board = $derived(boardState.board);
  $effect(() => {
    const ids = new Set<string>();
    for (const it of board) if (it.veh && !isGone(it.timing, nowTs)) ids.add(it.veh.id);
    onBoardVehicles?.(stop.id, ids);
  });
  const laterUntil = $derived(boardState.laterUntil);
  const earlierDone = $derived(
    days.get(day0)?.status === "ok" && (earliestTs == null || (earlier.at != null && earliestTs >= earlier.at)),
  );
  const laterDone = $derived(
    days.get(day1)?.status === "ok" && (latestTs == null || (laterUntil != null && latestTs <= laterUntil)),
  );
  /* an empty live board is not "no departures" until today's timetable has had its say */
  const ttPending = $derived(!arrivals && (days.get(day0) === undefined || days.get(day0)?.status === "trips"));

  const liveLoading = $derived(liveRows === null && !liveErr);

  const staleEmpty = $derived(
    liveRows !== null &&
      liveRows.some((r) => onLine(r, lineSel)) &&
      !board.some((it) => it.sched === null) &&
      nowTs - fetchedTs > 90,
  );

  /* "Rozkład" tab: the picked day by hour, windowed on huge hubs (>120 rows) so low-end phones don't mount 500+ rows at once */
  const TT_WINDOW_THRESHOLD = 120;
  const TT_WINDOW_HOURS = 5;
  let ttShowAll = $state(false);
  const ttItems = $derived(
    tt ? schedOfDay(ttDay, tt).filter((s) => onLine(s.row, lineSel)).sort((a, b) => a.planTs - b.planTs) : null,
  );
  const ttKeys = $derived(uniqueKeys((ttItems ?? []).map((s) => s.row)));
  const ttHours = $derived.by(() => {
    const out: { hour: string; from: number; items: SchedItem[] }[] = [];
    (ttItems ?? []).forEach((s, i) => {
      const hour = hhmm(s.planTs).slice(0, 2);
      const last = out[out.length - 1];
      if (last?.hour === hour) last.items.push(s);
      else out.push({ hour, from: i, items: [s] });
    });
    return out;
  });
  const ttAnchorHourIdx = $derived.by(() => {
    if (ttDay !== day0 || !ttHours.length) return 0;
    const nextItem = ttItems?.find((s) => s.planTs >= nowTs);
    if (!nextItem) return ttHours.length - 1;
    const h = hhmm(nextItem.planTs).slice(0, 2);
    const idx = ttHours.findLastIndex((x) => x.hour === h);
    return idx >= 0 ? idx : 0;
  });
  const ttWindowed = $derived(!ttShowAll && (ttItems?.length ?? 0) > TT_WINDOW_THRESHOLD && ttHours.length > TT_WINDOW_HOURS);
  const ttVisibleHours = $derived.by(() => {
    if (!ttWindowed) return ttHours;
    const start = Math.max(0, Math.min(ttAnchorHourIdx, ttHours.length - TT_WINDOW_HOURS));
    return ttHours.slice(start, start + TT_WINDOW_HOURS);
  });
  const ttHiddenCount = $derived(ttWindowed ? (ttItems?.length ?? 0) - ttVisibleHours.reduce((n, h) => n + h.items.length, 0) : 0);

  /* the grid of a bus stop's day (a rail station keeps its list: trains carry numbers and platforms) */
  const ttGroups = $derived.by((): TtGroup[] => {
    const items = ttItems;
    const first = ttVisibleHours[0];
    const last = ttVisibleHours[ttVisibleHours.length - 1];
    if (!items || stop.rail || !first || !last) return [];
    const platOf = (s: SchedItem) => formatPlatform(s.row.platform, isStation);
    const counts = new Map<string, Map<string, number>>();
    for (const s of items) {
      const lk = lineKey(s.row);
      const d = s.row.direction ?? "";
      const m = counts.get(lk) ?? new Map<string, number>();
      counts.set(lk, m.set(d, (m.get(d) ?? 0) + 1));
    }
    const main = new Map<string, [string, number]>();
    for (const [lk, m] of counts) for (const [d, n] of m) if (n > (main.get(lk)?.[1] ?? 0)) main.set(lk, [d, n]);
    /* ponytail: a direction with under a third of its line's busiest one is a short working, a letter in that one's
       grid ("kurs do X"); any other gets a grid of its own. The feeds carry no direction id: per-trip stop patterns
       would tell a variant from the opposite way */
    const groupDir = (lk: string, d: string) => {
      const [md, mn] = main.get(lk) ?? [d, 0];
      return (counts.get(lk)?.get(d) ?? 0) * 3 < mn ? md : d;
    };
    const plats = new Map<string, Map<string, number>>();
    for (const s of items) {
      const lk = lineKey(s.row);
      const gk = `${lk}|${groupDir(lk, s.row.direction ?? "")}`;
      const p = platOf(s);
      const m = plats.get(gk) ?? new Map<string, number>();
      plats.set(gk, m.set(p, (m.get(p) ?? 0) + 1));
    }
    const groups = new Map<string, TtGroup & { n: number; marks: Map<string, string> }>();
    for (let i = first.from; i < last.from + last.items.length; i++) {
      const s = items[i];
      const lk = lineKey(s.row);
      const d = s.row.direction ?? "";
      const gd = groupDir(lk, d);
      const gk = `${lk}|${gd}`;
      let g = groups.get(gk);
      if (!g) {
        const plat = [...(plats.get(gk) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
        g = {
          key: gk,
          line: s.row.line_name || "?",
          operator: s.row.operator,
          agency: s.row.agency,
          dir: gd,
          plat,
          rows: [],
          legend: [],
          n: counts.get(lk)?.get(gd) ?? 0,
          marks: new Map(),
        };
        groups.set(gk, g);
      }
      const p = platOf(s);
      const note = [d !== gd && d ? `kurs do ${displayStopName(d)}` : null, p !== g.plat && p ? p : null]
        .filter(Boolean)
        .join(", ");
      let mark: string | null = null;
      if (note) {
        mark = g.marks.get(note) ?? null;
        if (mark == null) {
          mark = (g.marks.size + 10).toString(36);
          g.marks.set(note, mark);
          g.legend.push(`${mark}: ${note}`);
        }
      }
      const time = hhmm(s.planTs);
      const cell: TtCell = { s, key: ttKeys[i], mark, label: note ? `${time}, ${note}` : time };
      const row = g.rows[g.rows.length - 1];
      if (row?.hour === time.slice(0, 2)) row.cells.push(cell);
      else g.rows.push({ hour: time.slice(0, 2), cells: [cell] });
    }
    return [...groups.values()].sort((a, b) => compareLines(a.line, b.line) || b.n - a.n || (a.key < b.key ? -1 : 1));
  });
  const ttPast = (s: SchedItem) => ttDay === day0 && s.planTs < nowTs;
  /** the group's next departure today (the highlighted minute) */
  const ttNext = (g: TtGroup) => {
    if (ttDay !== day0) return null;
    for (const r of g.rows) for (const c of r.cells) if (c.s.planTs >= nowTs) return c.key;
    return null;
  };

  let scrollEl: HTMLDivElement | undefined = $state();
  let segH = $state(0);
  /* scrolls when switching tabs, day or line; never when the clock ticks */
  const ttScroll = $derived(tab === "tt" && ttItems !== null ? `${ttDay}|${lineSel}|${ttWindowed ? "w" : "a"}` : null);
  $effect(() => {
    const box = scrollEl;
    if (!box) return;
    void tab;
    if (onBoard) {
      box.scrollTop = 0;
      return;
    }
    if (ttScroll == null) return;
    untrack(() => {
      const a = ttWindowed ? null : box.querySelector<HTMLElement>("[data-anchor]");
      if (!a) {
        box.scrollTop = 0;
        return;
      }
      /* the hour before the next departure (else its line's header) stays in sight, just under the stuck tabs */
      const t =
        a.dataset.anchor === "row" ? (a.previousElementSibling ?? a.parentElement?.previousElementSibling ?? a) : a;
      box.scrollTop += t.getBoundingClientRect().top - box.getBoundingClientRect().top - (segH - TUCK);
    });
  });

  const chipsShown = $derived(!onBoard || lines.length > 1 || poles > 1);

  function onTabKeyDown(e: KeyboardEvent) {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const at = tabs.findIndex(([key]) => key === tab);
      const step = e.key === "ArrowRight" ? 1 : -1;
      const to = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : (at + step + tabs.length) % tabs.length;
      const next = tabs[to][0];
      selectTab(next);
      const root = (e.currentTarget as HTMLElement).parentElement;
      root?.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus();
    }
  }
</script>

<!-- a zbiorkom city's or agency's full name truncates, the KB / MZK tag never does -->
{#snippet operatorTag(op: keyof typeof OP_DOT, label: string, color?: string)}
  <span class="inline-flex items-center gap-1.5 {op === 'gzm' ? 'min-w-0' : 'shrink-0'}">
    <span class="h-2 w-2 shrink-0 rounded-full {OP_DOT[op]}" style:background={color} aria-hidden="true"></span>
    <span class="truncate">{label}</span>
  </span>
{/snippet}

<!--
  Right column of a board row: the big text (countdown or clock), with a live mark and in its delay's colour when the
  time comes from the bus, under it the clock when the big text is a countdown, and the delay. A cancelled row strikes
  its big text and shows its plan under it. `note` replaces the clock line of a row without a live time ("w trasie").
  A `past` row's big text is muted.
-->
{#snippet timeCell(timing: Timing, big: string, note: string | null, past = false)}
  {@const est = timing.estimated && !timing.canceled}
  {@const clock = etaClock(timing)}
  {@const clockLine = clock && clock !== big ? clock : null}
  {@const dm = est && timing.delaySec != null ? delayMinutes(timing.delaySec) : 0}
  {@const waiting = !est && !timing.canceled && timing.source === "waiting"}
  {@const small = timing.canceled
    ? timing.planTs != null
      ? hhmm(timing.planTs)
      : null
    : est
      ? clockLine
      : waiting
        ? "czeka na odjazd"
        : (note ?? clockLine)}
  <div class="shrink-0 text-right">
    <p
      class="flex items-center justify-end gap-1 text-[17px] font-[650] tabular-nums tracking-[-0.02em] {timing.canceled
        ? 'text-text-faint line-through'
        : past
          ? 'text-text-mute'
          : est
            ? delayClass(timing.delaySec)
            : 'text-text'}"
    >
      {#if est}<LiveMark />{/if}
      {big}
    </p>
    {#if small || dm !== 0}
      <p class="mt-0.5 text-[12.5px] tabular-nums {waiting ? 'font-medium text-late' : 'text-text-mute'}">
        {small}{#if dm !== 0}{small ? " " : ""}<span class={delayClass(timing.delaySec)}
            >{dm > 0 ? "+" : ""}{dm}<span class="sr-only"> min</span></span
          >{/if}
      </p>
    {/if}
  </div>
{/snippet}

<!-- drawn 32 px high like a chip, its ::after fills the wrapper's padding: a 40 px hit area -->
{#snippet moreButton(dir: "earlier" | "later", busy: boolean, err: boolean, onClick: () => void)}
  <div class="flex justify-center px-4 py-1">
    <button
      type="button"
      onclick={onClick}
      disabled={busy}
      aria-busy={busy}
      class="tap relative inline-flex h-8 items-center gap-1.5 rounded-full px-4 text-[12.5px] font-medium after:absolute after:inset-x-0 after:-inset-y-1 hover:bg-tint/5 {err
        ? 'text-late'
        : 'text-text-mute hover:text-text'}"
    >
      <Icon icon={dir === "earlier" ? CaretUpIcon : CaretDownIcon} class="text-[12px]" />
      {busy
        ? "Wczytywanie rozkładu…"
        : err
          ? "Nie udało się wczytać rozkładu, ponów"
          : dir === "earlier"
            ? "Pokaż wcześniejsze"
            : "Pokaż późniejsze"}
    </button>
  </div>
{/snippet}

<!--
  A rail station's row (of an arrival: the station the train comes from and the ones on its way here), board style: the planned time (struck when the train runs late, the live one beside
  it), the line, destination, train, platform and the stations it runs through; the delay or "odwołany" under the time.
-->
{#snippet railRow(row: DepartureRow, timing: Timing, past: boolean, day: string | null, onOpen: () => void)}
  {@const line = row.line_name || row.symbol || "?"}
  {@const plan = timing.planTs != null ? hhmm(timing.planTs) : (row.time ?? "")}
  {@const live = timing.estimated && !timing.canceled ? etaClock(timing) : ""}
  {@const late = live !== "" && live !== plan}
  {@const sub = [
    day,
    isReplacementBus(line, row.platform) ? "autobus zastępczy" : null,
    row.trip_name ? trainLabel(row.trip_name) : null,
    formatPlatform(row.platform, isStation, true),
  ]
    .filter(Boolean)
    .join(" · ")}
  {@const via = viaText(row.via)}
  {@const dest = row.origin ?? row.direction}
  <button type="button" onclick={onOpen} class={ROW}>
    <!-- rail-board style: the status under the time, so the text column keeps the row's width -->
    <span class="flex w-[5.75rem] shrink-0 flex-col self-start tabular-nums">
      <span class="flex items-baseline gap-1.5">
        <span
          class={timing.canceled || late
            ? "text-[12.5px] text-text-faint line-through"
            : `text-[17px] font-[650] tracking-[-0.02em] ${past ? "text-text-mute" : "text-text"}`}>{plan}</span
        >
        {#if late}<span class="text-[17px] font-[650] tracking-[-0.02em] {delayClass(timing.delaySec)}">{live}</span>{/if}
      </span>
      {#if timing.canceled}
        <span class="mt-0.5 text-[12.5px] font-semibold text-late">odwołany</span>
      {:else if live}
        <span class="mt-0.5 flex items-center gap-1 text-[12.5px] font-semibold {delayClass(timing.delaySec)}"
          ><LiveMark />{delayTxt(timing.delaySec)}</span
        >
      {/if}
    </span>
    <LineBadge {line} big operator={row.operator} city={stopCity} agency={row.agency} />
    <span class="min-w-0 flex-1">
      <span
        class="block truncate text-[15px] font-[560] {timing.canceled
          ? 'text-text-faint line-through decoration-[1.5px]'
          : past
            ? 'text-text-mute'
            : 'text-text'}"
        >{#if row.origin}<span class="font-normal text-text-mute">z:{" "}</span>{/if}{dest ? displayStopName(dest) : `Linia ${line}`}</span
      >
      {#if sub}<span class="mt-0.5 block truncate text-[12.5px] tabular-nums text-text-mute">{sub}</span>{/if}
      {#if via}<span class="mt-0.5 line-clamp-2 text-[12.5px] text-text-mute">{via}</span>{/if}
    </span>
  </button>
{/snippet}

<!-- The bus is low-floor (MZK fleet data; KB and GZM boards carry no vehicle features). -->
{#snippet lowFloorMark()}
  <span class="flex shrink-0 text-[13px]" role="img" aria-label="Niskopodłogowy"><Icon icon={WheelchairIcon} /></span>
{/snippet}

<!-- An upstream source failed: the list is incomplete, not empty (a failed MZK fetch used to look like "no MZK buses"). -->
{#snippet sourceWarning(sources: Warnings)}
  <p role="status" class="mx-4 mt-3 flex items-center gap-2 rounded-2xl bg-late/10 px-3 py-2 text-[12px] text-late">
    <Icon icon={WarningCircleIcon} class="shrink-0 text-[14px]" />
    Brak danych z {sources.map((s) => s.toUpperCase()).join(" i ")}, lista może być niepełna.
  </p>
{/snippet}

<!--
  A timetable departure the live board does not list. Its bus on the road (matched by trip): the plan
  + the bus's current delay, opens the live trip; otherwise the planned time, opens the static trip.
-->
{#snippet scheduleRow(item: SchedItem, veh: Vehicle | null, timing: Timing, past: boolean)}
  {@const row = item.row}
  {@const line = row.line_name || veh?.line || "?"}
  {@const vehDetails = veh?.side_number ? `#${veh.side_number}${veh.model ? ` · ${veh.model}` : ""}` : null}
  {@const sub = [dayLabel(item.date), veh && past ? "w trasie" : null, row.trip_name, formatPlatform(row.platform, isStation, stop.rail), vehDetails]
    .filter(Boolean)
    .join(" · ")}
  {@const dest = row.direction || veh?.headsign}
  {@const lowFloor = !!veh?.features?.lowFloor}
  <!-- a countdown to a departure already behind us means nothing: past rows print the clock time -->
  {@const timeText = veh && !past ? etaLabel(timing, nowTs) : etaClock(timing)}
  {#if stop.rail}
    {@render railRow(row, timing, past, dayLabel(item.date), () =>
      veh ? onShowLive(veh.id, item.trip_id) : onShowStatic(item.trip_id, item.planTs),
    )}
  {:else}
    <button
      type="button"
      onclick={() => (veh ? onShowLive(veh.id, item.trip_id) : onShowStatic(item.trip_id, item.planTs))}
      class={ROW}
    >
      <LineBadge {line} big operator={row.operator} city={stopCity} agency={row.agency} />
      <div class="min-w-0 flex-1">
        <p class="truncate text-[15px] font-[560] {past ? 'text-text-mute' : 'text-text'}">
          {dest ? displayStopName(dest) : `Linia ${line}`}
        </p>
        {#if sub || lowFloor}
          <p class="mt-0.5 flex min-w-0 items-center gap-1 text-[12.5px] tabular-nums text-text-mute">
            {#if lowFloor}{@render lowFloorMark()}{/if}
            {#if sub}<span class="min-w-0 truncate">{sub}</span>{/if}
          </p>
        {/if}
      </div>
      {@render timeCell(timing, timeText, veh && !past ? "w trasie" : null, past)}
    </button>
  {/if}
{/snippet}

<BottomSheet {desktop} {onClose} ariaLabel={`Odjazdy z${stop.rail ? "e stacji" : " przystanku"} ${displayStopName(stop.name)}`} initialSnap="half">
  {#snippet header()}
    <!-- the name and the close share one row, close last (as in every other sheet); a long name wraps and the
         buttons stay at its first line -->
    <div class="relative flex items-start gap-1 pl-[18px] pr-2 pt-1 md:mt-2">
      <!-- the collapsed bar's tone, reaching up under the handle (the sheet's corners clip it); -z keeps the handle and
           the buttons above it inside the sheet's stacking context -->
      <span
        class="absolute inset-x-0 -top-[18px] bottom-0 -z-[1] bg-surface-2 transition-opacity duration-200 md:-top-2 {collapsed
          ? ''
          : 'opacity-0'}"
        aria-hidden="true"
      ></span>
      <div class="min-w-0 flex-1 self-center py-1.5 pr-1">
        <h2
          class="line-clamp-2 text-[21px] font-[650] leading-[1.2] tracking-[-0.02em] text-balance wrap-break-word text-text"
        >
          {head.name}{#if head.post}<span class="sr-only"> {head.post}</span>{/if}
          {#if stop.onRequest}<RequestStopTag />{/if}
        </h2>
        {#if head.post || stop.rail || isStation || walkM != null}
          <p class="flex items-center gap-1.5 pt-[3px] text-[13.5px] text-text-mute">
            {#if head.post}
              <span
                class="grid h-5 shrink-0 place-items-center rounded-md bg-surface-3 px-1.5 text-[11.5px] font-[650] text-text"
                aria-hidden="true">{head.post}</span
              >
            {/if}
            {#if stop.rail || isStation}
              <span class="min-w-0 truncate">{stop.rail ? "Stacja kolejowa" : "Dworzec autobusowy"}</span>
            {/if}
            {#if walkM != null}
              {#if head.post || stop.rail || isStation}<span aria-hidden="true">·</span>{/if}
              <Icon icon={PersonSimpleWalkIcon} class="shrink-0 text-[15px]" />
              <span class="shrink-0 tabular-nums"
                >{formatWalk(walkM).replace(/^~| pieszo$/g, "")}<span class="sr-only"> pieszo</span></span
              >
            {/if}
          </p>
        {/if}
      </div>
      <span class={BAR_ICONS}>
        <IconButton
          label={fav ? "Usuń z ulubionych" : "Dodaj do ulubionych"}
          onClick={() => favorites.toggle(stop.designator)}
          pressed={fav}
          grouped
        >
          <StarIcon filled={fav} />
        </IconButton>
      </span>
      <button
        bind:this={menuBtn}
        type="button"
        aria-label="Więcej opcji przystanku"
        aria-haspopup="true"
        aria-expanded={menuAt != null}
        onclick={() => {
          copied = false;
          menuAt = menuAt ? null : menuPos();
        }}
        class="tap relative grid h-11 w-11 shrink-0 place-items-center rounded-full text-[20px] text-text after:absolute after:inset-x-0 after:-inset-y-0.5 max-md:h-10 max-md:w-10 pointer-fine:md:h-9 pointer-fine:md:w-9 {menuAt
          ? 'bg-tint/10'
          : 'hover:bg-tint/8'}"
      >
        <Icon icon={DotsThreeVerticalIcon} weight="bold" />
      </button>
      <span class="{BAR_ICONS} ml-1 {collapsed ? '' : '*:bg-surface-2'}">
        <IconButton label="Zamknij panel przystanku" onClick={onClose} grouped>
          <Icon icon={XIcon} />
        </IconButton>
      </span>
    </div>
    {#if menuAt}
      <!-- portaled to body: BottomSheet's translate3d would otherwise become the fixed containing block and shift it off-screen -->
      <div
        use:portal
        bind:this={menuEl}
        role="presentation"
        onpointerdown={(e) => e.stopPropagation()}
        class="surface kb-scroll fixed z-[1050] w-[min(300px,calc(100vw-24px))] overflow-y-auto rounded-[20px] p-2 text-[13.5px] animate-drop {menuAt.bottom !=
        null
          ? 'origin-bottom-right'
          : 'origin-top-right'}"
        style:top={menuAt.top != null ? `${menuAt.top}px` : undefined}
        style:bottom={menuAt.bottom != null ? `${menuAt.bottom}px` : undefined}
        style:right="{menuAt.right}px"
        style:max-height="calc({menuAt.maxH}px - env(safe-area-inset-bottom, 0px))"
      >
        <div class="flex min-w-0 items-center gap-2.5 px-3 py-2 text-[12px] font-medium text-text-faint">
          {#if stop.operator === "BOTH"}
            {@render operatorTag("kb", "KB")}
            {@render operatorTag("mzk", "MZK")}
          {:else if stop.operator === "MZK"}
            {@render operatorTag("mzk", "MZK")}
          {:else if stop.operator === "GZM"}
            {@const ag = agencyStyle(stopCity, stop.agency)}
            {@render operatorTag(
              "gzm",
              ag?.name ?? CITY[stopCity].name,
              ag?.color ?? (stop.rail ? (CITY[stopCity].color ?? undefined) : undefined),
            )}
          {:else if !stop.agency}
            {@render operatorTag("kb", "KB")}
          {/if}
          {#if stop.skibus}
            {@render operatorTag("ski", "Skibus")}
          {/if}
        </div>
        <!-- copied to the clipboard (no share sheet): the row says so and the menu stays open -->
        <button
          type="button"
          onclick={async () => {
            const title = `${stop.rail ? "Stacja" : "Przystanek"} ${displayStopName(stop.name)}`;
            copied = await share(title, window.location.href);
            if (!copied) menuAt = null;
          }}
          class="tap-row flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-text hover:bg-tint/5 active:bg-tint/8"
        >
          {#if copied}
            <Icon icon={CheckIcon} class="text-[17px] text-primary animate-pop" />
            Skopiowano link
          {:else}
            <Icon icon={ShareNetworkIcon} class="text-[17px] text-text-mute" />
            Udostępnij {stop.rail ? "stację" : "przystanek"}
          {/if}
        </button>
        {#if onPlanRoute}
          <button
            type="button"
            onclick={() => {
              menuAt = null;
              onPlanRoute?.(stop);
            }}
            class="tap-row flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-text hover:bg-tint/5 active:bg-tint/8"
          >
            <Icon icon={PathIcon} class="text-[17px] text-text-mute" />
            Wyznacz trasę stąd
          </button>
        {/if}
      </div>
    {/if}
  {/snippet}

  <div bind:this={scrollEl} class="kb-scroll relative h-full overflow-y-auto pb-4">
    <div bind:this={topEl}></div>

    <!-- the tabs stick under the bar; stuck, they take the bar's tone (`collapsed`) and keep 8 px of it above them -->
    <div
      bind:offsetHeight={segH}
      class="sticky z-[11] pb-3 pt-2.5 transition-[background-color,box-shadow] duration-200 {collapsed
        ? 'bg-surface-2 shadow-[0_1px_0_var(--color-hairline),0_6px_14px_-10px_rgba(0,0,0,0.3)]'
        : 'bg-surface'}"
      style:top="-{TUCK}px"
    >
      <div
        class="mx-4 flex h-10 rounded-[20px] p-[3px] transition-colors duration-200 {collapsed
          ? 'bg-surface-3'
          : 'bg-surface-2'}"
        role="tablist"
        aria-label="Widok przystanku"
      >
        {#each tabs as [key, label] (key)}
          {@const on = tab === key}
          <!-- ::after fills the track's padding: a 40 px hit area -->
          <button
            type="button"
            role="tab"
            data-tab={key}
            tabindex={on ? 0 : -1}
            aria-selected={on}
            onclick={() => selectTab(key)}
            onkeydown={onTabKeyDown}
            class="relative flex flex-1 items-center justify-center gap-1.5 rounded-[17px] text-[14px] font-semibold transition-[background-color,color,box-shadow] duration-200 after:absolute after:inset-x-0 after:-inset-y-[3px] {on
              ? collapsed
                ? 'bg-surface text-primary shadow-[0_1px_3px_rgba(0,0,0,0.12)]'
                : 'bg-primary-dim text-primary'
              : 'text-text-mute hover:text-text'}"
          >
            {#if on}<Icon icon={CheckIcon} class="shrink-0 text-[16px]" />{/if}
            {label}
          </button>
        {/each}
      </div>
    </div>

    {#if chipsShown}
      <!-- the day chip takes the whole-stop chip's place on a tab switch: the row starts at its first chip again -->
      <ChipStrip reset={tab}>
        {#if !onBoard}
          <!-- the picker covers the chip's 40 px hit area and sits above its ::after: a tap lands on the input itself -->
          <label
            class="{chip(ttDay !== day0)} cursor-pointer select-none overflow-x-clip focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary"
          >
            <Icon icon={CalendarBlankIcon} class="shrink-0 text-[16px]" />
            {formatDayLabel(ttDay, day0)}
            <input
              type="date"
              aria-label="Wybierz dzień rozkładu"
              min={day0}
              value={ttDay}
              onclick={(e) => {
                try {
                  e.currentTarget.showPicker();
                } catch {
                  /* no picker API: the native control still opens on tap */
                }
              }}
              onchange={(e) => {
                const v = e.currentTarget.value;
                if (v) pickDate(v === day0 ? null : v);
              }}
              class="absolute inset-x-0 -top-1 z-[1] h-[calc(100%+0.5rem)] w-full min-w-0 cursor-pointer opacity-0"
            />
          </label>
        {/if}
        {#if onBoard && poles > 1}
          <button type="button" aria-pressed={wholeStop} onclick={toggleWhole} class={chip(wholeStop)}>
            {#if wholeStop}<Icon icon={CheckIcon} class="shrink-0 text-[16px]" />{/if}
            Cały przystanek
          </button>
        {/if}
        {#if lines.length > 1}
          <div role="group" aria-label="Pokaż jedną linię" class="flex shrink-0 gap-1.5">
            <button
              type="button"
              aria-pressed={lineSel == null}
              onclick={() => selectLine(null)}
              class={chip(lineSel == null)}
            >
              {#if lineSel == null}<Icon icon={CheckIcon} class="shrink-0 text-[16px]" />{/if}
              Wszystkie
            </button>
            {#each lines as [k, l] (k)}
              {@const on = lineSel === k}
              {@const color = operatorColor(l.operator, l.line, stopCity, l.agency)}
              <!-- the picked line fills with its own colour, a check in place of its swatch -->
              <button
                type="button"
                aria-pressed={on}
                onclick={() => selectLine(on ? null : k)}
                class="{CHIP} tabular-nums {on ? 'rounded-xl pl-2 pr-3 text-white' : `px-3 ${CHIP_OFF}`}"
                style:background={on ? color : undefined}
              >
                {#if on}
                  <Icon icon={CheckIcon} class="shrink-0 text-[16px]" />
                {:else}
                  <span class="size-[9px] shrink-0 rounded-[3px]" style:background={color} aria-hidden="true"></span>
                {/if}
                {l.line}
              </button>
            {/each}
          </div>
        {/if}
      </ChipStrip>
    {/if}

    {#if onBoard ? liveWarn.length > 0 && !liveErr : ttWarn.length > 0}
      {@render sourceWarning(onBoard ? liveWarn : ttWarn)}
    {/if}
    {#if !onBoard && ttOffline}
      <p role="status" class="mx-4 mt-3 rounded-2xl bg-tint/6 px-3 py-2 text-[12px] text-text-mute">
        Bez sieci: zapisany rozkład.
      </p>
    {/if}
    {#if onBoard}
      {#if liveErr || staleEmpty}
        <ErrorState message={liveErr === "warming" ? GZM_LOADING : undefined} onRetry={retryLive} />
      {:else if liveLoading}
        <SkeletonRows />
      {:else}
        <!-- "Pokaż wcześniejsze" brings its own air: the first departures stay above the half snap -->
        <div
          class={chipsShown ? (extended && !earlierDone ? "pt-1" : "pt-3") : ""}
          style:padding-bottom="calc(env(safe-area-inset-bottom, 0px) + 1.25rem)"
        >
          {#if lastOkMs > 0 && nowMs - lastOkMs > LIVE_STALE_MS}
            <p class="mx-4 mb-2 text-[12px] text-late" role="status">
              Dane sprzed {Math.round((nowMs - lastOkMs) / 1000)} s.
              <button
                type="button"
                class="inline-flex min-h-10 items-center font-medium underline underline-offset-2"
                onclick={() => poll?.refreshNow()}
              >
                Odśwież
              </button>
            </p>
          {/if}
          {#if extended}
            {#if earlierDone}
              {#if earlier.tried}
                <p class="px-4 py-2.5 text-center text-[12px] text-text-faint">Brak wcześniejszych odjazdów dziś</p>
              {/if}
            {:else}
              {@render moreButton("earlier", earlier.busy, earlier.err, showEarlier)}
            {/if}
          {/if}
          {#if earlierShown.length > 0}
            <ul class="grouped mx-3" aria-label="Wcześniejsze odjazdy z rozkładu">
              {#each earlierShown as { s, veh, timing }, i (earlierKeys[i])}
                <li>{@render scheduleRow(s, veh, timing, true)}</li>
              {/each}
            </ul>
            <div class="mx-4 my-2.5 border-t border-hairline" aria-hidden="true"></div>
          {/if}
          {#if board.length === 0}
            {#if ttPending}
              <SkeletonRows />
            {:else}
              <EmptyState text={`Brak ${calls}${lineSel ? " tej linii" : ""} w najbliższych godzinach.`} />
            {/if}
          {:else}
            <ul class="{fresh ? 'stagger ' : ''}grouped mx-3">
              {#each board as { row, veh, timing, key, sched: s } (key)}
                {#if s}
                  <li>{@render scheduleRow(s, veh, timing, false)}</li>
                {:else}
                  {@const line = row.line_name || row.symbol || "?"}
                  {@const plat = formatPlatform(row.platform, isStation, stop.rail)}
                  {@const sideNum = row.side_number || veh?.side_number}
                  {@const vehModel = row.model || veh?.model}
                  {@const vehDetails = sideNum ? `#${sideNum}${vehModel ? ` · ${vehModel}` : ""}` : null}
                  {@const pole =
                    wholeStop && row.pole
                      ? `${cityOfId(stop.designator) === "bb" ? "kier." : "słupek"} ${row.pole}`
                      : null}
                  {@const sub = [
                    timing.canceled ? "kurs odwołany" : null,
                    pole,
                    row.trip_name,
                    plat,
                    vehDetails,
                    row.from_prev ? "z poprzedniego kursu" : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  {@const lowFloor = !!(row.features ?? veh?.features)?.lowFloor}
                  <!-- KB boards carry only direction_id; the server resolves it through the board's
                       `directions` map, the live vehicle's headsign is the fallback -->
                  {@const dest = row.direction || veh?.headsign}
                  {@const destText = dest ? displayStopName(dest) : `Linia ${line}`}
                  <!-- a row matched to its bus by trip carries no exec id: that bus is the exec, so the trip opens live, on it -->
                  {#if stop.rail}
                    <li>
                      {@render railRow(row, timing, false, null, () =>
                        onShowLive(row.trip_execution_id || veh?.id || "", row.trip_id ?? null),
                      )}
                    </li>
                  {:else}
                    <li>
                      <button
                        type="button"
                        onclick={() => onShowLive(row.trip_execution_id || veh?.id || "", row.trip_id ?? null)}
                        class={ROW}
                      >
                        <LineBadge {line} big operator={row.operator} city={stopCity} agency={row.agency} />
                        <div class="min-w-0 flex-1">
                          <p
                            class="truncate text-[15px] font-[560] {timing.canceled
                              ? 'text-text-mute line-through decoration-[1.5px]'
                              : 'text-text'}"
                          >
                            {destText}
                          </p>
                          {#if sub || lowFloor}
                            <p class="mt-0.5 flex min-w-0 items-center gap-1 text-[12.5px] tabular-nums text-text-mute">
                              {#if lowFloor}{@render lowFloorMark()}{/if}
                              {#if sub}<span class="min-w-0 truncate">{sub}</span>{/if}
                            </p>
                          {/if}
                        </div>
                        {@render timeCell(timing, etaLabel(timing, nowTs, row.time ?? ""), null)}
                      </button>
                    </li>
                  {/if}
                {/if}
              {/each}
            </ul>
          {/if}
          {#if extended}
            {#if laterDone}
              <p class="px-4 py-2.5 text-center text-[12px] text-text-faint">Brak dalszych odjazdów w rozkładzie</p>
            {:else}
              {@render moreButton("later", later.busy, later.err, showLater)}
            {/if}
          {/if}
          {#if board.length > 0}
            <p class="flex items-center justify-center gap-1 px-4 pt-1 text-[11.5px] text-text-faint">
              <Icon icon={RssSimpleIcon} class="shrink-0 text-[0.75em]" />
              na żywo {stop.rail ? "z prognozy przewoźnika" : "z GPS pojazdu"}, pozostałe według rozkładu
            </p>
          {/if}
        </div>
      {/if}
    {:else if ttLoad?.status === "error"}
      <ErrorState
        message={ttLoad.warming ? GZM_LOADING : undefined}
        onRetry={() => {
          putDay(ttDay, null);
          void ensureDay(ttDay);
        }}
      />
    {:else if ttItems === null}
      <p class="px-4 pt-3 text-center text-[12px] text-text-faint" role="status">
        {ttLoad?.status === "trips" ? "Wczytywanie tras linii…" : "Pobieranie rozkładu…"}
      </p>
      <SkeletonRows />
    {:else if ttItems.length === 0}
      <EmptyState text={`Brak odjazdów${lineSel ? " tej linii" : ""} ${ttDay === day0 ? "dziś" : "w tym dniu"}.`} />
    {:else}
      <div style:padding-bottom="calc(env(safe-area-inset-bottom, 0px) + 1.25rem)">
        {#if ttWindowed && ttAnchorHourIdx > 0}
          <div class="flex justify-center px-4 pt-2">
            <button
              type="button"
              onclick={() => (ttShowAll = true)}
              class="tap inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-[12.5px] font-medium text-text-mute hover:bg-tint/5 hover:text-text"
            >
              <Icon icon={CaretUpIcon} class="text-[12px]" />
              Pokaż cały dzień ({ttItems.length})
            </button>
          </div>
        {/if}
        {#if stop.rail}
          {#each ttVisibleHours as { hour, from, items }, hi (`${hour}:${from}`)}
            <section data-anchor={!ttWindowed && ttDay === day0 && hi === ttAnchorHourIdx ? "section" : undefined}>
              <h3
                class="sticky z-[1] bg-surface px-[18px] pb-2 pt-3.5 text-[14px] font-semibold tabular-nums text-text-mute"
                style:top="{segH - TUCK}px"
              >
                {hour}:00
              </h3>
              <ul class="grouped mx-3">
                {#each items as s, j (ttKeys[from + j])}
                  {@const line = s.row.line_name || "?"}
                  {@const dir = s.row.direction}
                  {@const plat = [s.row.trip_name ? trainLabel(s.row.trip_name) : null, formatPlatform(s.row.platform, isStation, true)]
                    .filter(Boolean)
                    .join(" · ")}
                  {@const past = ttPast(s)}
                  <li>
                    <button type="button" onclick={() => onShowStatic(s.trip_id, s.planTs)} class={ROW}>
                      <span
                        class="w-12 shrink-0 text-[17px] font-[650] tabular-nums tracking-[-0.02em] {past
                          ? 'text-text-mute'
                          : 'text-text'}"
                      >
                        {hhmm(s.planTs)}
                      </span>
                      <LineBadge {line} big operator={s.row.operator} city={stopCity} agency={s.row.agency} />
                      <div class="min-w-0 flex-1">
                        <p class="truncate text-[15px] font-[560] {past ? 'text-text-mute' : 'text-text'}">
                          {dir ? displayStopName(dir) : `Linia ${line}`}
                        </p>
                        {#if plat}<p class="mt-0.5 truncate text-[12.5px] text-text-mute">{plat}</p>{/if}
                      </div>
                    </button>
                  </li>
                {/each}
              </ul>
            </section>
          {/each}
        {:else}
          {#each ttGroups as g (g.key)}
            {@const nx = ttNext(g)}
            <section>
              <h3 class="flex items-center gap-2.5 px-[18px] pb-2 pt-3.5 text-[14px] font-semibold text-text">
                <LineBadge line={g.line} operator={g.operator} city={stopCity} agency={g.agency} />
                <span class="min-w-0 truncate">{g.dir ? displayStopName(g.dir) : `Linia ${g.line}`}</span>
                <span class="shrink-0 font-medium text-text-mute"
                  >· {formatDayLabel(ttDay, day0).toLowerCase()}{g.plat ? ` · ${g.plat}` : ""}</span
                >
              </h3>
              <ul class="grouped mx-3">
                {#each g.rows as r (r.cells[0].key)}
                  {@const rowPast = r.cells.every((c) => ttPast(c.s))}
                  <!-- the hour of the next departure anchors the scroll: the hour before it stays in sight -->
                  <li
                    class="flex items-start gap-1 py-[7px] pr-3"
                    data-anchor={nx != null && r.cells.some((c) => c.key === nx) ? "row" : undefined}
                  >
                    <span
                      class="grid h-[30px] w-[50px] shrink-0 place-items-center text-[16px] font-[650] tabular-nums {rowPast
                        ? 'text-text-faint'
                        : 'text-text'}">{r.hour}</span
                    >
                    <span class="flex min-w-0 flex-1 flex-wrap gap-1">
                      {#each r.cells as c (c.key)}
                        <button
                          type="button"
                          aria-label={c.label}
                          aria-current={c.key === nx ? "time" : undefined}
                          onclick={() => onShowStatic(c.s.trip_id, c.s.planTs)}
                          class="tap relative grid h-[30px] w-11 place-items-center rounded-[10px] text-[15px] tabular-nums {c.key ===
                          nx
                            ? 'bg-primary-dim font-bold text-primary'
                            : `font-medium hover:bg-tint/5 ${ttPast(c.s) ? 'text-text-faint' : 'text-text'}`}"
                        >
                          {hhmm(c.s.planTs).slice(3)}{#if c.mark}<sup
                              class="absolute right-1 top-0.5 text-[9.5px] font-medium leading-none text-text-mute"
                              >{c.mark}</sup
                            >{/if}
                        </button>
                      {/each}
                    </span>
                  </li>
                {/each}
              </ul>
              {#if g.legend.length}
                <div class="px-[18px] py-2.5 text-[12.5px] text-text-mute">
                  {#each g.legend as l (l)}<p>{l}</p>{/each}
                </div>
              {/if}
            </section>
          {/each}
        {/if}
        {#if ttWindowed && ttHiddenCount > 0}
          <div class="flex justify-center px-4 py-2">
            <button
              type="button"
              onclick={() => (ttShowAll = true)}
              class="tap inline-flex h-10 items-center gap-1.5 rounded-full bg-tint/6 px-4 text-[12.5px] font-medium text-text hover:bg-tint/10"
            >
              <Icon icon={CaretDownIcon} class="text-[12px]" />
              Pokaż cały dzień (jeszcze {ttHiddenCount})
            </button>
          </div>
        {/if}
      </div>
    {/if}
  </div>
</BottomSheet>
