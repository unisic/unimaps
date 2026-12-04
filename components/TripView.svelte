<script lang="ts">
  import { onDestroy, untrack } from "svelte";

  import BottomSheet from "@/components/BottomSheet.svelte";
  import { useNow } from "@/components/hooks.svelte";
  import Icon from "@/components/Icon.svelte";
  import {
    ArrowRightIcon,
    ArrowsClockwiseIcon,
    ArrowsHorizontalIcon,
    BellIcon,
    CardsIcon,
    CaretLeftIcon,
    ClockIcon,
    CrosshairIcon,
    DotsThreeVerticalIcon,
    DropIcon,
    FlagIcon,
    LeafIcon,
    LightningIcon,
    SnowflakeIcon,
    TicketIcon,
    WarningCircleIcon,
    WheelchairIcon,
    XIcon,
    type IconDef,
  } from "@/components/icon-paths";
  import ErrorState from "@/components/ui/ErrorState.svelte";
  import IconButton from "@/components/ui/IconButton.svelte";
  import LineBadge from "@/components/ui/LineBadge.svelte";
  import ModeIcon from "@/components/ui/ModeIcon.svelte";
  import RequestStopTag from "@/components/ui/RequestStopTag.svelte";
  import ShareLink from "@/components/ui/ShareLink.svelte";
  import {
    ALERT_LEADS,
    MAX_ALERTS,
    addAlert,
    alertUntil,
    alerts,
    notify,
    removeAlert,
    tripAlertKey,
  } from "@/lib/client/alerts";
  import { currentInstallKind, IOS_INSTALL_HINT } from "@/lib/client/install";
  import { holdWakeLock } from "@/lib/client/wakeLock";
  import {
    clockActiveStop,
    computeEta,
    countdown,
    delayClass,
    delayRule,
    delayStatus,
    delayTxt,
    detectLoopStops,
    displayStopName,
    formatPlatform,
    formatPrzezLoop,
    isBusStation,
    isMzk,
    notStartedEta,
    nowSecs,
    operatorColor,
    secsFromHHMM,
    stopClock,
    stopDelay,
    stopVisitAt,
    stopVisitIndex,
    tripHeaderDelay,
    tripMark,
    untilSecs,
    wallElapsed,
    wrapDay,
    transitMode,
    tripTimeMatchesStop,
    withoutRequestTail,
  } from "@/lib/client/format";
  import { serverNowSec } from "@/lib/client/api";
  import { announceStop, announcer, endAnnouncement } from "@/lib/client/announcer";
  import { announcementsOf, hasOwnNews, tripAnnouncements, type TripAlerts } from "@/lib/client/announcements";
  import { CITY, cityOfId, getPageCity } from "@/lib/client/city";
  import { RAIL_NET } from "@/lib/client/railOverlay";
  import { isFleetCity } from "@/lib/client/fleet";
  import { trainLabel } from "@/lib/client/rail";
  import { findActiveStop, haversineMeters, type ActiveStopResult } from "@/lib/client/geo";
  import type {
    LatLng,
    Stop,
    TripTime,
    TripView as TripViewState,
    Vehicle,
    VehicleFeatures,
  } from "@/lib/client/types";
  import { stopToAnnounce, type Announced } from "@/lib/shared/announce";
  import { agencyStyle, lineAgency } from "@/lib/shared/cities";
  import { progressFromVehicle, stopAlongFor } from "@/lib/shared/trip-progress";

  let {
    trip,
    desktop,
    vehMeta,
    liveVeh,
    onBack,
    onClose,
    onFocusStop,
    onLocate,
    following,
    onToggleFollow,
    onRetry,
    onOpenVehicleCard,
    onShowToast,
    onOpenAlerts,
    initialSnap = "half",
  }: {
    trip: TripViewState;
    desktop: boolean;
    /** vehicle the trip was opened from (extra header context), if any */
    vehMeta: Vehicle | null;
    /** fresh live poll for this trip's vehicle (matched by exec id): advances the
     *  highlighted stop, the "pojazd na" line and the header delay in real time */
    liveVeh: Vehicle | null;
    /** present when the trip was opened from a stop panel: returns to it */
    onBack: (() => void) | null;
    onClose: () => void;
    onFocusStop: (s: Stop) => void;
    /** fly the map to the vehicle (`id` = its fleet track, whose drawn position wins over the raw fix) */
    onLocate: (v: { id: string | null; lat: number; lon: number }) => void;
    /** the map keeps the bus in view (MapApp ends it on a drag or when the trip changes) */
    following: boolean;
    onToggleFollow: () => void;
    onRetry: () => void;
    /** open the MZK vehicle card over the map (closing it returns to this trip) */
    onOpenVehicleCard: (side: string) => void;
    onShowToast: (text: string) => void;
    /** open "Utrudnienia" for this trip: its own alerts and its network's announcements */
    onOpenAlerts: (ctx: TripAlerts) => void;
    initialSnap?: "peek" | "half" | "full";
  } = $props();

  /* the features rendered as chips in the menu (ecoVehicle has none, so it must not open an empty row) */
  const SHOWN_FEATURES = [
    "electric",
    "hydrogen",
    "hybrid",
    "airCondition",
    "lowFloor",
    "longVehicle",
    "ticketMachine",
  ] as const satisfies readonly (keyof VehicleFeatures)[];

  /** Fraction [0..1] of a half-row rail the vehicle has covered; `x` = stop units travelled into that half */
  const railScale = (x: number) => Math.max(0, Math.min(1, x * 2));
  /** the travelled rail: opaque (it covers the line-coloured rail underneath) */
  const RAIL_DONE = "color-mix(in srgb, var(--color-tint) 16%, var(--color-surface))";
  const SAFE_PAD = "calc(env(safe-area-inset-bottom, 0px) + 1.25rem)";
  const alertsPlural = (n: number) => (n === 1 ? "powiadomienie" : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? "powiadomienia" : "powiadomień");

  let alive = true;
  onDestroy(() => {
    alive = false;
  });

  const clock = useNow();
  const now = $derived(clock.current);
  /* the epoch on `now`'s tick: an anchored course reads only this one value */
  const nowTs = $derived.by(() => {
    void now;
    return serverNowSec();
  });
  const alertByKey = $derived(new Map(alerts.current.map((a) => [a.key, a])));
  /** alert key of the stop row whose 3/5/10 min picker is open */
  let alertMenu = $state<string | null>(null);
  let alertTriggerEl: HTMLButtonElement | null = null;
  /* the ⋮ menu's anchor (viewport px) while it is open, flipped upward if near the bottom */
  let menuAt = $state.raw<{ top?: number; bottom?: number; right: number; maxH: number } | null>(null);
  let menuBtn: HTMLButtonElement | undefined = $state();
  let menuEl: HTMLDivElement | undefined = $state();
  let scrollEl: HTMLDivElement | undefined = $state();

  /** Mounts the fixed details menu on document.body so BottomSheet's translate3d does not trap its containing block. */
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return {
      destroy() {
        node.remove();
      },
    };
  }

  /* last-known live fix: when the vehicle drops off the 5 s feed mid-view
     (finished/stale/pruned) keep the freshest progress instead of regressing
     to the opening snapshot; reset whenever a different trip is shown */
  type Held = { gen: number; veh: Vehicle | null; vti: number | null };
  let held = $state.raw<Held | null>(null);
  $effect(() => {
    const lv = liveVeh;
    const g = trip.gen;
    if (!lv) return;
    untrack(() => {
      const prev = held && held.gen === g ? held : null;
      if (prev?.veh === lv) return;
      held = { gen: g, veh: lv, vti: lv.geo_seq ?? lv.current_stop_sequence ?? prev?.vti ?? null };
    });
  });
  const lastLive = $derived<Held>(
    liveVeh
      ? { gen: trip.gen, veh: liveVeh, vti: liveVeh.geo_seq ?? liveVeh.current_stop_sequence ?? (held?.gen === trip.gen ? held.vti : null) }
      : held && held.gen === trip.gen
        ? held
        : { gen: trip.gen, veh: null, vti: null },
  );

  const currentVeh = $derived(liveVeh ?? lastLive.veh ?? vehMeta);
  /* the zbiorkom city of the trip (its ids carry the slug); "bb" for KB/MZK */
  const zbCity = $derived(cityOfId(trip.execId) !== "bb" ? cityOfId(trip.execId) : cityOfId(trip.tripId));
  const tripOp = $derived(currentVeh?.operator ?? trip.operator ?? (zbCity !== "bb" ? "GZM" : undefined));
  const isMzkTrip = $derived(isMzk(tripOp, trip.line));
  const isGzmTrip = $derived(tripOp === "GZM");
  /* fleet card key: MZK side number; a fleet zbiorkom city's key from the vehicle id (GZM `<op>_<fleet>`: side_number is the bare fleet label) */
  const vehId = $derived(currentVeh?.id ?? trip.execId);
  const cardSide = $derived(
    isGzmTrip
      ? isFleetCity(zbCity) && vehId?.startsWith(`${zbCity}:`)
        ? vehId.slice(zbCity.length + 1)
        : null
      : isMzkTrip
        ? (currentVeh?.side_number ?? null)
        : null,
  );
  const tripAgency = $derived(isGzmTrip ? (trip.agency ?? lineAgency(zbCity, currentVeh?.agency, trip.line)) : undefined);
  /* a merged city's organiser of the trip (rybnik: KM Rybnik, MZK Jastrzębie-Zdrój, BKM Żory, a gmina) */
  const agency = $derived(isGzmTrip ? agencyStyle(zbCity, tripAgency) : null);
  /* a train of the rail network: on any page its colours, label and wording are that network's */
  const rail = $derived(isGzmTrip && CITY[zbCity].rail === true);
  const lineColor = $derived(operatorColor(tripOp, trip.line === "…" ? null : trip.line, isGzmTrip ? zbCity : undefined, tripAgency));
  const mode = $derived(rail ? "train" : transitMode(tripOp, currentVeh?.vehicle_type));
  /* reading the store keeps its poll running while a trip is open (lib/client/announcements.ts) */
  const ann = announcementsOf(getPageCity());
  const ownAlerts = $derived(trip.alerts ?? []);
  const alertsCtx = $derived<TripAlerts>({ alerts: ownAlerts, network: zbCity, line: trip.line, rail });
  const alertCount = $derived(ownAlerts.length + tripAnnouncements(ann.items, alertsCtx).length);
  const hasFeed = $derived(
    (zbCity === getPageCity() && hasOwnNews(zbCity)) || (zbCity === RAIL_NET && ann.rail),
  );
  /* the shared notes and ETA say "Pojazd"; a train's say "Pociąg" */
  const vehWord = (s: string): string => (rail ? s.replace(/^Pojazd\b/, "Pociąg").replace(/\bpojazd na:/, "pociąg na:") : s);
  const loading = $derived(trip.status === "loading");
  const failed = $derived(trip.status === "error");

  const hasLiveCoords = $derived(
    (currentVeh != null && Number.isFinite(currentVeh.lat) && Number.isFinite(currentVeh.lon)) ||
      (trip.vehicle != null && Number.isFinite(trip.vehicle.lat) && Number.isFinite(trip.vehicle.lon)),
  );
  const isLiveWithLoc = $derived(trip.isLive && hasLiveCoords);
  /* a train no vehicle reports: the operator's per stop predictions drive the times, nothing is on the map */
  const predicted = $derived(trip.predicted === true && !hasLiveCoords);
  /* MZK bus waiting at the first stop of a course that has not begun: OnTime's delay
     and per-stop times are a placeholder (now - scheduled start): show the schedule,
     "czeka na odjazd" and never a delay (backend/src/mzk_state.rs) */
  const notStarted = $derived(isLiveWithLoc && currentVeh?.not_started === true);
  /* a metro train placed by the timetable (`scheduled`): its position is no fix, so neither "Na żywo" nor the alight flag */
  const liveMark = $derived(tripMark(trip.canceled, currentVeh, isLiveWithLoc, predicted));

  /* time since the app got the shown position (in the ⋮ menu), ticking each second while the menu is open. A new
     `fix_at` (MZK: every ping, even a bus standing still; KB: only a changed position, upstream has no ping time)
     restarts it at 0; the first fix of an opened trip (the sheet is keyed by trip.gen) counts from `fix_at` itself,
     when it was taken. A timetable-placed metro train (`scheduled`) has no fix */
  let fixSeen = $state.raw<{ fix: number; at: number } | null>(null);
  $effect(() => {
    const f = currentVeh?.fix_at;
    if (typeof f !== "number" || !Number.isFinite(f)) return;
    untrack(() => {
      if (fixSeen?.fix !== f) fixSeen = { fix: f, at: fixSeen ? serverNowSec() : f };
    });
  });
  let nowEpoch = $state(0);
  $effect(() => {
    if (!isLiveWithLoc || !menuAt) return;
    const tick = () => (nowEpoch = serverNowSec());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  });
  const fixAge = $derived.by(() => {
    if (!isLiveWithLoc || currentVeh?.scheduled || !fixSeen) return null;
    return Math.max(0, Math.round(nowEpoch - fixSeen.at));
  });

  /* prefer the live poll's current stop over the snapshot; geo_seq (GPS, sent only while upstream's index is
     stale) beats current_stop_sequence: a stale hint puts a bus on the OUTBOUND leg of a loop */
  const liveVti = $derived(liveVeh?.geo_seq ?? liveVeh?.current_stop_sequence ?? lastLive.vti);

  /* own deriveds so the work below reruns only when these fields change, not on every new trip object */
  const rawTimes = $derived(trip.rawTimes);
  /** the visit of the stop row the course was opened from, -1 = none (the clock then guesses the day) */
  const anchorVisit = $derived(
    trip.stop && trip.stopPlanTs != null
      ? stopVisitAt(rawTimes, trip.stop, nowSecs(new Date(trip.stopPlanTs * 1000)))
      : -1,
  );
  const tripStops = $derived(trip.stops);
  const shapeId = $derived(trip.shapeId);
  const routed = $derived(trip.routed);

  /** schedule index → resolved physical stop (for fly-to on tap and coordinate lookup) */
  const stopByIndex = $derived.by(() => {
    const m = new Map<number, Stop>();
    for (const r of tripStops) m.set(r.t.index, r.s);
    return m;
  });

  /** along-route metres of every stop on the drawn road shape: the same projection the server stores,
   *  so the vehicle's `dist_m` can be read against it. Only when the drawn shape IS the server shape
   *  the vehicle reports (trip.shapeId === liveVeh.shape, checked below); KB only (MZK's index and
   *  odometer come straight from the operator). */
  const stopAlong = $derived.by(() => {
    if (isMzkTrip || !shapeId || !routed) return null;
    const refs = rawTimes.map((t): LatLng | null => {
      const s = stopByIndex.get(t.index);
      return s ? [s.lat, s.lon] : null;
    });
    return stopAlongFor(routed, refs);
  });

  /* Dynamically determine the active stop index (current stop the bus is at/approaching) */
  const activeStop = $derived.by((): ActiveStopResult => {
    const times = rawTimes;
    if (!times.length) return { index: 0, isAtStop: false };

    if (isLiveWithLoc && tripStops.length > 0) {
      const v = liveVeh ?? trip.vehicle;
      if (v && Number.isFinite(v.lat) && Number.isFinite(v.lon)) {
        // the server tracks the vehicle with continuity (twin stops of an out-and-back, a frozen upstream
        // index): its along-route distance says WHERE on the route the bus is, whatever upstream's index says
        const sp = progressFromVehicle(stopAlong, shapeId, liveVeh, liveVti ?? trip.vti);
        if (sp) return { index: sp.index, isAtStop: sp.at, progress: sp.progress };
        return findActiveStop(
          times.map((t) => {
            const s = stopByIndex.get(t.index);
            return s ? { lat: s.lat, lon: s.lon } : null;
          }),
          {
            lat: v.lat,
            lon: v.lon,
            at_stop: liveVeh?.at_stop,
            current_stop_sequence: liveVti ?? trip.vti,
          },
          liveVti ?? trip.vti,
        );
      }
    }

    // a cancelled course without a vehicle goes nowhere
    if (trip.canceled) return { index: 0, isAtStop: false, progress: 0 };
    // no live GPS fix: by the clock (a predicted train by its per-stop forecasts)
    const plan = trip.stopPlanTs;
    const anchor = plan != null && anchorVisit >= 0 ? { index: anchorVisit, elapsed: wallElapsed(plan, nowTs) } : undefined;
    return clockActiveStop(times, now, predicted, anchor);
  });

  const vti = $derived(activeStop.index);
  const isAtStop = $derived(activeStop.isAtStop);

  /* Stop announcements, GZM only (the recordings are ZTM's): `vti` is the stop being served while `isAtStop`, else
     the one being approached. Leaving the previous stop says "Następny przystanek" + `vti`; pulling into it (within
     ANNOUNCE_NEAR_M of the pole) or standing at it repeats its name alone (`stopToAnnounce`: each once per stop, so a
     poll that leaves `vti` alone or a fix jittering across the radius stays silent). The switch is in the settings
     (TopBar) and persists; switching it on applies the same rule at once. Unmount (the sheet is keyed by trip.gen)
     only ends the announcement in flight: the next live trip announces again while the switch is on */
  const ANNOUNCE_NEAR_M = 50;
  const canAnnounce = $derived(getPageCity() === "gzm" && zbCity === "gzm" && isLiveWithLoc && !notStarted);
  // shortcut: straight-line metres, so a stop beside an earlier part of a loop is repeated early; use stopAlong - dist_m if that bites
  const nearStop = $derived.by(() => {
    if (!canAnnounce || isAtStop) return isAtStop;
    const v = liveVeh ?? trip.vehicle;
    const s = stopByIndex.get(rawTimes[vti]?.index ?? -1);
    return !!v && !!s && haversineMeters(v.lat, v.lon, s.lat, s.lon) <= ANNOUNCE_NEAR_M;
  });
  let announced: Announced = { next: -1, name: -1 };
  $effect(() => {
    if (!announcer.current) return void (announced = { next: -1, name: -1 });
    const say = canAnnounce ? stopToAnnounce(announced, vti, isAtStop, nearStop) : null;
    if (!say) return;
    announced = say === "next" ? { ...announced, next: vti } : { next: Math.max(announced.next, vti), name: vti };
    const name = rawTimes[vti]?.stop_name;
    if (name) untrack(() => announceStop(name, say === "next"));
  });
  $effect(() => endAnnouncement);

  /* "Wysiadam tu": one notification when the bus stands at the stop before the chosen one or has left it.
     Page-only (needs the poll), so the screen stays on while armed; the sheet is keyed by trip.gen, a new
     trip starts clean. The effect below fires it once per arm */
  let alight = $state.raw<{ idx: number; name: string; fired: boolean } | null>(null);
  let alightSeq = 0;
  const armed = $derived(alight != null && !alight.fired);
  $effect(() => {
    const a = alight;
    if (!a || a.fired || !isLiveWithLoc || !(vti >= a.idx || (vti === a.idx - 1 && isAtStop))) return;
    alight = { ...a, fired: true };
    untrack(() => {
      void notify(`Wysiadasz: ${a.name}`, `Linia ${trip.line}, następn${rail ? "a stacja" : "y przystanek"}`, `alight:${trip.gen}`, `${location.pathname}${location.search}`);
      navigator.vibrate?.([300, 150, 300]);
      onShowToast(`${rail ? "Następna stacja" : "Następny przystanek"}: ${a.name}. Wysiadasz.`);
    });
  });
  $effect(() => {
    if (armed) return holdWakeLock();
  });
  /* runs from a tap, so the permission prompt is allowed; without permission the toast and vibration still fire */
  async function pickAlight(idx: number) {
    const seq = ++alightSeq;
    if (armed && alight?.idx === idx) {
      alight = null;
      return onShowToast("Alarm wysiadania wyłączony.");
    }
    const name = displayStopName(rawTimes[idx].stop_name);
    alight = { idx, name, fired: false };
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      try {
        await Notification.requestPermission();
      } catch {
        /* ignore permission errors */
      }
    }
    if (!alive || seq !== alightSeq || !armed || alight?.idx !== idx) return;
    onShowToast(`Powiadomię przed ${rail ? "stacją" : "przystankiem"} ${name}. Zostaw aplikację otwartą.`);
  }

  const activeProgress = $derived(Math.max(0, Math.min(1, activeStop.progress ?? (isAtStop ? 1 : 0.5))));
  /* the vehicle on the rail in stop units: k = at stop k, k + p = between stops k and k + 1 */
  const railPos = $derived(Math.min(rawTimes.length - 1, Math.max(-0.5, isAtStop ? vti : vti - 1 + activeProgress)));
  const rule = $derived(delayRule(currentVeh, isGzmTrip && !rail));
  const headerDelay = $derived(
    tripHeaderDelay(currentVeh, rawTimes[vti ?? -1]?.estimate?.time_diff, notStarted, trip.canceled),
  );
  const direction = $derived(trip.direction || vehMeta?.headsign);
  const loopStops = $derived(detectLoopStops(rawTimes));
  const eta = $derived(
    loading || failed || trip.canceled
      ? ""
      : vehWord(notStarted ? notStartedEta(trip, now) : computeEta(trip, now, vti, isAtStop, headerDelay, rule)),
  );

  /* the same visit of the opened stop as the header ETA's */
  const scrollTargetIdx = $derived.by(() => {
    if (vti == null) return -1;
    const tappedIdx = trip.stop ? stopVisitIndex(rawTimes, trip.stop, vti, trip.isLive) : -1;
    return tappedIdx >= 0 ? tappedIdx : vti;
  });

  /* centre the active row on open and while the user hasn't manually scrolled away: only scrolling input counts,
     a tap on a row, the bell or the flag does not */
  const SCROLL_KEYS = new Set(["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown"]);
  let userScrolled = false;
  $effect(() => {
    const box = scrollEl;
    if (!box) return;
    const mark = () => {
      userScrolled = true;
    };
    const onKey = (e: KeyboardEvent) => {
      if (SCROLL_KEYS.has(e.key)) mark();
    };
    // a press right of the content box is on the scrollbar
    const onDown = (e: PointerEvent) => {
      if (e.target === box && e.offsetX >= box.clientWidth) mark();
    };
    box.addEventListener("wheel", mark, { passive: true });
    box.addEventListener("touchmove", mark, { passive: true });
    box.addEventListener("keydown", onKey);
    box.addEventListener("pointerdown", onDown);
    return () => {
      box.removeEventListener("wheel", mark);
      box.removeEventListener("touchmove", mark);
      box.removeEventListener("keydown", onKey);
      box.removeEventListener("pointerdown", onDown);
    };
  });
  $effect(() => {
    // read before the ?. chain: a short-circuit while the list is still loading would drop the dependency
    const idx = scrollTargetIdx;
    const box = scrollEl;
    const row = box?.querySelector("ol")?.children[idx];
    if (!box || !row || userScrolled) return;
    const b = box.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    box.scrollTo({ top: box.scrollTop + r.top - b.top - (box.clientHeight - r.height) / 2, behavior: "smooth" });
  });

  /* close the ⋮ menu on a tap outside (including sheet drags), scroll, resize, or Escape */
  $effect(() => {
    if (!menuAt) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menuEl?.contains(t) && !menuBtn?.contains(t)) menuAt = null;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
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

  /* close the inline alert lead-time picker on Escape or outside click */
  $effect(() => {
    if (!alertMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      const trigger = alertTriggerEl;
      alertMenu = null;
      alertTriggerEl = null;
      if (trigger?.isConnected) trigger.focus();
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target?.closest?.("[data-alert-picker]")) {
        alertMenu = null;
        alertTriggerEl = null;
      }
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown);
    };
  });

  function menuPos(): { top?: number; bottom?: number; right: number; maxH: number } | null {
    const r = menuBtn?.getBoundingClientRect();
    if (!r) return null;
    const right = Math.max(12, window.innerWidth - r.right);
    const spaceBelow = window.innerHeight - r.bottom - 18;
    const spaceAbove = r.top - 18;
    // Flip upward when near the bottom (e.g. mobile peek snap) so the menu never clips off-screen
    if (spaceBelow < 220 && spaceAbove > spaceBelow) {
      return { bottom: window.innerHeight - r.top + 6, right, maxH: Math.max(160, spaceAbove) };
    }
    return { top: r.bottom + 6, right, maxH: Math.max(160, spaceBelow) };
  }
  function toggleMenu() {
    menuAt = menuAt ? null : menuPos();
  }

  const feats = $derived(currentVeh?.features);
  const locateFix = $derived(
    currentVeh && Number.isFinite(currentVeh.lat) && Number.isFinite(currentVeh.lon) ? currentVeh : trip.vehicle,
  );
  const hasDetails = $derived(!loading && !failed);

  /* runs from a tap, so the permission prompt is allowed (browsers drop it without a user gesture) */
  async function pickAlert(key: string, stop: Stop, planned: number, leadMin: number) {
    alertMenu = null;
    if (typeof Notification === "undefined")
      return onShowToast(
        currentInstallKind() === "ios"
          ? `Na iPhonie powiadomienia działają w zainstalowanej aplikacji: ${IOS_INSTALL_HINT}.`
          : "Ta przeglądarka nie obsługuje powiadomień.",
      );
    const perm = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    if (!alive) return;
    if (perm !== "granted") return onShowToast("Powiadomienia są zablokowane. Włącz je w ustawieniach przeglądarki.");
    const ok = addAlert({
      key,
      designator: stop.designator,
      stopName: displayStopName(stop.name),
      line: trip.line,
      dest: direction ? displayStopName(direction) : `Linia ${trip.line}`,
      leadMin,
      until: alertUntil(planned),
    });
    onShowToast(
      ok
        ? `Powiadomię ${leadMin} min przed odjazdem linii ${trip.line}.`
        : `Najwyżej ${MAX_ALERTS} ${alertsPlural(MAX_ALERTS)} naraz. Wyłącz któreś dzwonkiem.`,
    );
  }

  /** One stop row's figures (the tsx computed them inline in the list). */
  function rowOf(t: TripTime, idx: number) {
    const passed = idx < vti;
    const planned = secsFromHHMM(t.departure_time);
    const canceled = t.canceled === true || trip.canceled === true;
    /* passed: the recorded arrival; ahead: the live forecast, by the same rule as the header (`delayRule`) */
    const forecast = notStarted ? null : stopDelay(rule, t.estimate?.time_diff, headerDelay);
    const actual =
      !(isLiveWithLoc || predicted) || notStarted || planned == null
        ? null
        : passed
          ? (trip.arrived?.[idx] ?? null)
          : forecast != null
            ? planned + forecast
            : null;
    const rowDiff = actual != null && planned != null ? wrapDay(actual - planned) : null;
    const left = actual != null && !passed ? untilSecs(actual, now) : Infinity;
    const coord = stopByIndex.get(t.index);
    const selected = !!trip.stop && tripTimeMatchesStop(t, trip.stop);
    const last = idx === rawTimes.length - 1;
    /* the bell sits only on the stop the trip was opened from: the board there is what the alert watches.
       Not on the last stop: a loop ending where it started arrives there, it never departs */
    const ak = selected && trip.execId ? tripAlertKey(trip.execId, t.index, trip.tripId || currentVeh?.trip_id) : null;
    const al = ak ? alertByKey.get(ak) : undefined;
    const canAlert = al != null || (ak != null && !passed && !last && !canceled && planned != null);
    return {
      isCurrent: idx === vti,
      passed,
      planned,
      actual,
      rowDiff,
      bigDiff: rowDiff != null && Math.abs(rowDiff) > 60,
      clock: actual != null && planned != null && !canceled ? stopClock(planned, rowDiff) : t.departure_time,
      soon: !canceled && left < 3600 ? countdown(actual, now) : "",
      coord,
      plat: formatPlatform(t.platform, isBusStation(t.stop_name, coord), coord?.rail),
      canceled,
      status: canceled ? (rail && !trip.canceled ? "bez postoju" : "odwołany") : passed && rowDiff != null ? delayStatus(rowDiff) : "",
      selected,
      first: idx === 0,
      last,
      ak,
      al,
      canAlert,
      /* the alight flag on every stop still ahead of a live bus (the bell row keeps its bell) */
      canAlight: liveMark === "live" && !canceled && idx > vti && !(canAlert && ak),
      alighting: armed && alight?.idx === idx,
    };
  }
</script>

<!-- Neutral vehicle-feature chip: a fact about the bus, so no colour of its own. -->
{#snippet feature(icon: IconDef, weight: "bold" | "fill", label: string, title?: string)}
  <span class="inline-flex items-center gap-1 rounded-full bg-tint/6 px-2 py-0.5 text-text-mute" {title}>
    <span class="text-[12px]"><Icon {icon} {weight} /></span>
    {label}
  </span>
{/snippet}

<!-- opens at half (2/4) screen so route & map vehicle are both visible; swipe up to 3/4 or down to peek -->
<BottomSheet {desktop} {onClose} ariaLabel={`Trasa linii ${trip.line}`} {initialSnap}>
  {#snippet header()}
    <header class="px-4 pb-3 pt-2 md:pt-4">
      <div class="flex items-center gap-2">
        {#if onBack}
          <IconButton label={rail ? "Wróć do stacji" : "Wróć do przystanku"} onClick={onBack}>
            <Icon icon={CaretLeftIcon} />
          </IconButton>
        {/if}
        <LineBadge
          line={trip.line}
          operator={isGzmTrip ? "GZM" : isMzkTrip ? "MZK" : "KB"}
          city={isGzmTrip ? zbCity : undefined}
          agency={tripAgency}
          big
        />
        <div class="min-w-0 flex-1 pl-0.5">
          <h2 class="line-clamp-2 text-[16px] font-semibold leading-tight tracking-tight text-balance wrap-break-word text-text">
            {loading ? "Wczytywanie…" : direction ? displayStopName(direction) : `Linia ${trip.line}`}
          </h2>
          <div class="mt-1 flex items-center gap-x-2 text-[12px] text-text-mute">
            {#if liveMark === "canceled"}
              <!-- the "Kurs odwołany" banner below says it all: no live, forecast or delay mark -->
            {:else if liveMark === "waiting"}
              <span class="inline-flex shrink-0 items-center gap-1.5 font-medium text-late">
                <span class="h-1.5 w-1.5 rounded-full bg-late" aria-hidden="true"></span>
                Czeka na odjazd
              </span>
            {:else if liveMark === "timetable"}
              <span class="shrink-0 text-text-faint">Z rozkładu</span>
            {:else if liveMark === "live"}
              <span class="inline-flex shrink-0 items-center gap-1.5 font-medium text-good">
                <span class="h-1.5 w-1.5 rounded-full bg-good" aria-hidden="true"></span>
                Na żywo
              </span>
            {:else if liveMark === "predicted"}
              <span class="shrink-0 font-medium text-good">Prognoza</span>
            {:else}
              <span class="shrink-0 text-text-faint">Rozkładowy</span>
            {/if}
            {#if (isLiveWithLoc || predicted) && headerDelay != null}
              <span class="shrink-0 font-semibold tabular-nums {delayClass(headerDelay)}">{delayTxt(headerDelay)}</span>
            {/if}
            {#if trip.tripName}<span class="truncate tabular-nums {rail ? 'font-medium text-text' : ''}"
                >{rail ? trainLabel(trip.tripName) : trip.tripName}</span
              >{/if}
            {#if trip.status === "routing"}
              <span
                class="inline-block h-3 w-3 animate-spin rounded-full border-[1.5px] border-text-faint border-t-text align-[-1px]"
                aria-hidden="true"
              ></span>
            {/if}
          </div>
        </div>
        <div class="flex shrink-0">
          {#if isLiveWithLoc && locateFix}
            {@const fix = locateFix}
            <IconButton
              label={following
                ? `Przestań śledzić ${rail ? "pociąg" : "pojazd"}`
                : `Śledź ${rail ? "pociąg" : "pojazd"} na mapie`}
              pressed={following}
              grouped
              onClick={() => {
                if (!following) onLocate({ id: currentVeh?.id ?? trip.execId, lat: fix.lat, lon: fix.lon });
                onToggleFollow();
              }}
            >
              <Icon icon={CrosshairIcon} weight={following ? "fill" : "bold"} />
            </IconButton>
          {/if}
          {#if hasDetails}
            <button
              bind:this={menuBtn}
              type="button"
              aria-label={ownAlerts.length ? `Szczegóły kursu, utrudnienia: ${ownAlerts.length}` : "Szczegóły kursu"}
              aria-haspopup="true"
              aria-expanded={menuAt != null}
              onclick={toggleMenu}
              class="tap relative grid h-11 w-11 shrink-0 place-items-center rounded-full text-[18px] after:absolute after:inset-x-0 after:-inset-y-0.5 max-md:h-10 max-md:w-10 pointer-fine:md:h-9 pointer-fine:md:w-9 {menuAt
                ? 'bg-tint/10 text-text'
                : 'text-text-mute hover:bg-tint/8 hover:text-text'}"
            >
              <Icon icon={DotsThreeVerticalIcon} weight="bold" />
              {#if ownAlerts.length}
                <span
                  class="absolute right-2 top-2 h-2 w-2 rounded-full bg-late ring-2 ring-surface max-md:right-1.5 max-md:top-1.5 pointer-fine:md:right-1.5 pointer-fine:md:top-1.5"
                  aria-hidden="true"
                ></span>
              {/if}
            </button>
          {/if}
          <IconButton label="Zamknij trasę" onClick={onClose} grouped>
            <Icon icon={XIcon} />
          </IconButton>
        </div>
      </div>
      {#if hasDetails && menuAt}
        <!-- portaled to body: BottomSheet's translate3d would otherwise become the fixed containing block and shift it off-screen -->
        <div
          use:portal
          bind:this={menuEl}
          role="presentation"
          onpointerdown={(e) => e.stopPropagation()}
          class="surface kb-scroll fixed z-[1050] w-[min(300px,calc(100vw-24px))] overflow-y-auto rounded-[20px] p-2 text-[13.5px] animate-drop {menuAt.bottom != null
            ? 'origin-bottom-right'
            : 'origin-top-right'}"
          style:top={menuAt.top != null ? `${menuAt.top}px` : undefined}
          style:bottom={menuAt.bottom != null ? `${menuAt.bottom}px` : undefined}
          style:right="{menuAt.right}px"
          style:max-height="calc({menuAt.maxH}px - env(safe-area-inset-bottom, 0px))"
        >
          <div class="flex items-center gap-2 pl-3">
            <span
              class="h-2 w-2 rounded-full {isGzmTrip ? 'bg-gzm' : isMzkTrip ? 'bg-mzk' : 'bg-kb'}"
              style:background={agency?.color ?? (rail ? CITY[zbCity].color : undefined)}
              aria-hidden="true"
            ></span>
            <span class="flex-1 text-[12px] font-medium text-text-faint">
              {isGzmTrip ? (agency?.name ?? CITY[zbCity].name) : isMzkTrip ? "MZK Bielsko-Biała" : "Komunikacja Beskidzka"}
            </span>
            <ShareLink title={`Linia ${trip.line}${direction ? ` → ${displayStopName(direction)}` : ""}`} />
          </div>
          {#if cardSide}
            {@const side = cardSide}
            <a
              href={`/brygady?${zbCity !== "bb" ? `city=${zbCity}&` : ""}tabor=${encodeURIComponent(side)}`}
              onclick={(e) => {
                // a modified click still opens the fleet page in a new tab
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                menuAt = null;
                onOpenVehicleCard(side);
              }}
              class="tap-row group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-text hover:bg-tint/5 active:bg-tint/8"
            >
              <Icon icon={CardsIcon} class="text-[17px] text-text-mute" />
              <span class="min-w-0 flex-1">
                <span class="block">Karta pojazdu</span>
                <span class="block truncate text-[12px] tabular-nums text-text-mute"
                  >{rail ? "" : "#"}{currentVeh?.side_number ?? side}{currentVeh?.model ? ` · ${currentVeh.model}` : ""}</span
                >
              </span>
              <Icon
                icon={ArrowRightIcon}
                class="text-[14px] text-text-faint transition-transform duration-200 group-hover:translate-x-0.5"
              />
            </a>
          {/if}
          {#if ownAlerts.length || hasFeed}
            <button
              type="button"
              onclick={() => {
                menuAt = null;
                onOpenAlerts(alertsCtx);
              }}
              class="tap-row flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-text hover:bg-tint/5 active:bg-tint/8"
            >
              <Icon icon={WarningCircleIcon} class="text-[17px] {ownAlerts.length ? 'text-late' : 'text-text-mute'}" />
              <span class="min-w-0 flex-1">Utrudnienia</span>
              {#if alertCount > 0}
                <span class="text-[12.5px] tabular-nums text-text-mute">{alertCount}</span>
              {/if}
            </button>
          {/if}
          {#if fixAge != null}
            <p class="flex items-center gap-3 px-3 py-2.5 text-text">
              <Icon icon={ClockIcon} class="text-[17px] text-text-mute" />
              <span class="min-w-0 flex-1 tabular-nums">
                Pozycja sprzed {fixAge < 60 ? `${fixAge} s` : `${Math.floor(fixAge / 60)} min`}
              </span>
            </p>
          {/if}
          {#if loopStops.length > 0}
            <p
              class="flex items-center gap-3 px-3 py-2.5 text-text"
              title={`Kurs realizowany przez pętlę: ${loopStops.map(displayStopName).join(", ")}`}
            >
              <Icon icon={ArrowsClockwiseIcon} class="text-[17px] text-text-mute" />
              <span class="min-w-0 flex-1">
                przez {loopStops.map((l) => formatPrzezLoop(displayStopName(l))).join(", ")}
              </span>
            </p>
          {/if}
          {#if feats && SHOWN_FEATURES.some((k) => feats[k])}
            <div class="mt-1 flex flex-wrap gap-1.5 border-t border-hairline px-3 pb-1.5 pt-3 text-[11.5px]">
              {#if feats.electric}{@render feature(LightningIcon, "fill", "Elektryczny")}{/if}
              {#if feats.hydrogen}{@render feature(DropIcon, "fill", "Wodorowy")}{/if}
              {#if feats.hybrid}{@render feature(LeafIcon, "fill", "Hybrydowy")}{/if}
              {#if feats.airCondition}{@render feature(SnowflakeIcon, "bold", "Klimatyzowany")}{/if}
              {#if feats.lowFloor}{@render feature(WheelchairIcon, "bold", "Niskopodłogowy")}{/if}
              {#if feats.longVehicle}
                {@render feature(ArrowsHorizontalIcon, "bold", "Przegubowy", "Pojazd przegubowy, 18 m")}
              {/if}
              {#if feats.ticketMachine}{@render feature(TicketIcon, "bold", "Biletomat", "Biletomat na pokładzie")}{/if}
            </div>
          {/if}
        </div>
      {/if}
      {#if trip.note}
        <p class="mt-2.5 inline-block rounded-full bg-late/10 px-2.5 py-0.5 text-[11.5px] font-medium text-late">
          {vehWord(trip.note)}
        </p>
      {/if}
      {#if trip.canceled}
        <p role="status" class="mt-2.5 flex items-center gap-2 rounded-xl bg-late/10 px-3 py-2 text-[12.5px] font-medium text-late">
          <Icon icon={WarningCircleIcon} class="shrink-0 text-[14px]" />
          Kurs odwołany
        </p>
      {/if}
      {#if eta}
        <p class="mt-1.5 text-[12px] tabular-nums text-text-mute" aria-live="polite">
          {eta}
        </p>
      {/if}
    </header>
  {/snippet}

  <div bind:this={scrollEl} class="kb-scroll h-full overflow-y-auto">
    {#if failed}
      <ErrorState {onRetry} message={trip.errorMsg} />
    {:else if loading}
      <div aria-hidden="true" class="px-5 pt-2" style:padding-bottom={SAFE_PAD}>
        {#each { length: 8 }, i (i)}
          <div class="flex items-center gap-4 py-3">
            <div class="skeleton h-3.5 w-10"></div>
            <div class="skeleton h-3 w-3 rounded-full"></div>
            <div class="skeleton h-3.5 flex-1"></div>
          </div>
        {/each}
      </div>
    {:else if rawTimes.length === 0}
      <p class="px-5 pb-6 pt-2 text-[13px] text-text-mute">
        {isLiveWithLoc
          ? `Przewoźnik nie podaje teraz kursu tego ${rail ? "pociągu" : "pojazdu"}: skończył kursy na dziś, jedzie do zajezdni albo ma przerwę. Pozycja na mapie jest na żywo.`
          : rail
            ? "Brak stacji tego kursu."
            : "Brak przystanków tego kursu."}
      </p>
    {:else}
      <ol class="flex flex-col px-4 pt-1" style:padding-bottom={SAFE_PAD}>
        {#each rawTimes as t, idx (`${t.index}-${idx}`)}
          {@const r = rowOf(t, idx)}
          <li>
            <div class="flex items-center rounded-xl {r.selected ? 'bg-primary-dim' : ''}">
              <button
                type="button"
                disabled={!r.coord}
                onclick={() => r.coord && onFocusStop(r.coord)}
                class="flex min-w-0 flex-1 items-stretch gap-3 rounded-xl text-left transition-colors focus-visible:-outline-offset-2 {r.coord
                  ? 'hover:bg-tint/5 active:bg-tint/8'
                  : ''}"
              >
                <!-- time: the plan struck through above the actual one when they differ -->
                <span class="w-12 shrink-0 self-center pl-1 text-right tabular-nums">
                  {#if r.bigDiff && !r.canceled}
                    <s class="block text-[11px] leading-tight text-text-faint">{t.departure_time}</s>
                  {/if}
                  <span
                    class="block text-[13px] font-semibold {r.canceled
                      ? 'text-text-faint line-through'
                      : r.passed
                        ? 'text-text-faint'
                        : r.rowDiff != null
                          ? delayClass(r.rowDiff)
                          : 'text-text'}"
                  >
                    {r.clock}
                  </span>
                </span>

                <!-- rail: the travelled part muted, the rest in the line colour; the live bus rides on it. Rows have no
                     gap, so the halves of two rows meet and the rail runs on unbroken -->
                <span class="relative w-6 shrink-0 self-stretch" aria-hidden="true">
                  {#if !r.first}
                    <span class="absolute left-1/2 top-0 h-1/2 w-1.5 -translate-x-1/2" style:background={lineColor}>
                      <span
                        class="absolute inset-0 origin-top transition-transform duration-200 ease-out-soft"
                        style:transform="scaleY({railScale(railPos - idx + 0.5)})"
                        style:background={RAIL_DONE}
                      ></span>
                    </span>
                  {/if}
                  {#if !r.last}
                    <span class="absolute bottom-0 left-1/2 h-1/2 w-1.5 -translate-x-1/2" style:background={lineColor}>
                      <span
                        class="absolute inset-0 origin-top transition-transform duration-200 ease-out-soft"
                        style:transform="scaleY({railScale(railPos - idx)})"
                        style:background={RAIL_DONE}
                      ></span>
                    </span>
                  {/if}
                  <span
                    class="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full {r.first || r.last
                      ? 'h-2.5 w-2.5'
                      : 'h-1.5 w-1.5'}"
                    style:background="var(--color-surface)"
                    style:box-shadow="0 0 0 {r.first || r.last ? 3 : 2}px {r.passed ? RAIL_DONE : lineColor}"
                  ></span>
                  {#if isLiveWithLoc && Math.round(railPos) === idx}
                    <span
                      class="absolute left-1/2 z-10 flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-[14px] text-white transition-[top] duration-300 ease-out-soft"
                      style:top="{50 + (railPos - idx) * 100}%"
                      style:background={lineColor}
                      style:box-shadow="0 0 0 3px var(--color-surface)"
                    >
                      <ModeIcon {mode} />
                    </span>
                  {/if}
                </span>

                <!-- name -->
                <span class="min-w-0 flex-1 self-center py-3">
                  <span class="flex min-w-0 items-center gap-1.5">
                    <span
                      class="truncate text-[13.5px] {r.canceled
                        ? 'text-text-faint line-through'
                        : r.isCurrent
                        ? 'font-semibold text-text'
                        : r.passed
                          ? 'text-text-faint'
                          : r.selected
                            ? 'font-semibold text-text'
                            : 'font-medium text-text'}"
                    >
                      {displayStopName(r.coord?.onRequest ? withoutRequestTail(t.stop_name) : t.stop_name)}
                    </span>
                    {#if r.coord?.onRequest}
                      <RequestStopTag dim={r.passed} />
                    {/if}
                  </span>
                  {#if r.status || r.plat}
                    <span class="mt-0.5 block truncate text-[12px] text-text-faint"
                      >{#if r.status}<span class={r.canceled ? "text-late" : r.rowDiff != null ? delayClass(r.rowDiff) : ""}>{r.status}</span
                        >{/if}{r.status && r.plat ? " · " : ""}{r.plat}</span
                    >
                  {/if}
                </span>
                {#if r.soon}
                  <span class="shrink-0 self-center pr-2 text-[12.5px] font-semibold tabular-nums text-text">
                    {r.soon}
                  </span>
                {/if}
              </button>
              {#if r.canAlert && r.ak}
                {@const ak = r.ak}
                {@const al = r.al}
                <button
                  type="button"
                  data-alert-picker
                  aria-label={al ? `Wyłącz powiadomienie ${al.leadMin} min przed` : "Powiadom przed odjazdem"}
                  aria-expanded={al ? undefined : alertMenu === ak}
                  onclick={(e) => {
                    if (al) {
                      removeAlert(ak);
                    } else if (alertMenu === ak) {
                      alertMenu = null;
                      alertTriggerEl = null;
                    } else {
                      alertTriggerEl = e.currentTarget;
                      alertMenu = ak;
                    }
                  }}
                  class="tap grid h-11 w-10 shrink-0 place-items-center rounded-xl text-[17px] hover:bg-tint/5 {al
                    ? 'text-primary'
                    : 'text-text-mute hover:text-text'}"
                >
                  <Icon icon={BellIcon} weight={al ? "fill" : "bold"} />
                </button>
              {/if}
              {#if r.canAlight}
                <button
                  type="button"
                  aria-pressed={r.alighting}
                  aria-label={r.alighting
                    ? "Wyłącz alarm wysiadania"
                    : `Powiadom przed ${rail ? "tą stacją" : "tym przystankiem"}`}
                  onclick={() => void pickAlight(idx)}
                  class="tap grid h-11 w-10 shrink-0 place-items-center rounded-xl text-[16px] hover:bg-tint/5 {r.alighting
                    ? 'text-primary'
                    : 'text-text-faint hover:text-text'}"
                >
                  <Icon icon={FlagIcon} weight={r.alighting ? "fill" : "bold"} />
                </button>
              {/if}
            </div>
            {#if r.ak && !r.al && alertMenu === r.ak && trip.stop && r.planned != null}
              {@const ak = r.ak}
              {@const stop = trip.stop}
              {@const planned = r.planned}
              <!-- aligned with the stop names, the rail runs on beside it -->
              <div data-alert-picker class="flex items-stretch gap-3">
                <span class="w-12 shrink-0" aria-hidden="true"></span>
                <span class="relative w-6 shrink-0" aria-hidden="true">
                  {#if !r.last}
                    <span class="absolute inset-y-0 left-1/2 w-1.5 -translate-x-1/2" style:background={lineColor}></span>
                  {/if}
                </span>
                <div
                  role="group"
                  aria-label="Powiadom przed odjazdem"
                  class="flex min-w-0 flex-1 flex-wrap items-center gap-2 py-2 text-[12px]"
                >
                  {#each ALERT_LEADS as m (m)}
                    <button
                      type="button"
                      onclick={() => void pickAlert(ak, stop, planned, m)}
                      class="tap min-h-10 rounded-full bg-tint/8 px-3 font-medium text-text hover:bg-tint/12"
                    >
                      {m} min przed
                    </button>
                  {/each}
                </div>
              </div>
            {/if}
          </li>
        {/each}
      </ol>
    {/if}
  </div>
</BottomSheet>
