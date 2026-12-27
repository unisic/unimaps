<script module lang="ts">
  import type { FleetCurrentCourse, FleetVehicleDetail } from "@/lib/shared/fleet";

  /* "Nietypowy przydział" needs this many courses held, and the current line under this share of them */
  const UNUSUAL_MIN = 30;
  const UNUSUAL_SHARE = 0.03;

  const CARD_TABS = [
    { key: "dzis", label: "Dziś" },
    { key: "historia", label: "Historia kursów" },
    { key: "tech", label: "Dane techniczne" },
  ] as const;
  type CardTab = (typeof CARD_TABS)[number]["key"];

  /** "Karta drogowa" lists this many courses, the newest, until asked for the rest: a GZM vehicle runs 20+ a day */
  const LOG_HEAD = 5;

  /** stop ticks on the progress bar: past this many they merge into a solid band */
  const MAX_TICKS = 60;
  const km1 = new Intl.NumberFormat("pl-PL", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select,textarea,summary,[tabindex]:not([tabindex="-1"])';

  /** Opens a live course on the map in place (the card sits over the map); without it the link navigates. */
  type ShowOnMap = (execId: string) => void;

  /** The map's exec id of the running course: a zbiorkom city keys a live vehicle by its side alone. */
  function liveExec(v: FleetVehicleDetail, c: FleetCurrentCourse, city: string): string | null {
    if (v.operator === "GZM") return `${city}:${v.sideNumber}`;
    return c.courseLoid === undefined ? null : `mzk:${c.courseLoid}:${v.sideNumber}`;
  }

  /** "Wikipedia" for a Wikipedia article, else the source's host */
  function sourceName(page: string): string {
    let host = page;
    try {
      host = new URL(page).hostname.replace(/^www\./, "");
    } catch {
      /* not a URL: show it as it is */
    }
    return host.endsWith("wikipedia.org") ? "Wikipedia" : host;
  }

  /** "69/1" when the course has a brigade (GZM). */
  function brigadeOf(c: { lineName: string; brigade?: string }): string | null {
    return c.brigade ? `${c.lineName}/${c.brigade}` : null;
  }

  /** Reject javascript: or non-HTTP(S) URLs on external source links. */
  function safeHttpUrl(raw: string | undefined): string | null {
    if (!raw) return null;
    try {
      const u = new URL(raw);
      return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
    } catch {
      return null;
    }
  }
</script>

<script lang="ts">
  import { onMount, tick, untrack } from "svelte";

  import { useNow } from "@/components/hooks.svelte";
  import Icon from "@/components/Icon.svelte";
  import { rubberband, settleMs } from "@/components/sheet";
  import {
    ArrowRightIcon,
    BellIcon,
    CaretDownIcon,
    CaretLeftIcon,
    CaretRightIcon,
    InfoIcon,
    MapTrifoldIcon,
    WarningCircleIcon,
    XIcon,
  } from "@/components/icon-paths";
  import IconButton from "@/components/ui/IconButton.svelte";
  import KsLogo from "@/components/ui/KsLogo.svelte";
  import LineBadge from "@/components/ui/LineBadge.svelte";
  import ShareLink from "@/components/ui/ShareLink.svelte";
  import { cityOfSide, isNotFound, type FleetCity, type FleetSummaryItem } from "@/lib/client/fleet";
  import { fleetWatches, forgetFleetWatch, setFleetWatch } from "@/lib/client/alerts";
  import { NATIVE } from "@/lib/client/native";
  import { useVehicleDetail, useVehicleHistory } from "@/lib/client/fleet.svelte";
  import { prefersReducedMotion } from "@/lib/client/motion";
  import { isXmasFleet, xmasLightsSvg } from "@/lib/client/festive";
  import { trainLabel } from "@/lib/client/rail";
  import type { PredictedNextCourse, VehicleCourseRecord } from "@/lib/shared/fleet";
  import { agencyOfCompany, agencyStyle, lineAgency, sideAgency } from "@/lib/shared/cities";
  import { MYTABOR_PAGE } from "@/lib/mytabor";

  import Block from "./Block.svelte";
  import type { DelayColumn, GanttCourse } from "./charts";
  import {
    accentOf,
    clockFromEpoch,
    featureList,
    FLEET_CITY,
    fmtAgo,
    fmtDelay,
    fmtDelayMin,
    fmtCars,
    fmtKm,
    fmtMetres,
    FUEL_LABEL,
    isRailFleet,
    lengthLabel,
    mapHref,
    MORE_BUTTON,
    pluralPl,
    SERIES_FILL,
    TRACTION_LABEL,
  } from "./common";
  import CourseDelayColumns from "./CourseDelayColumns.svelte";
  import CourseGantt from "./CourseGantt.svelte";
  import DelayBadge from "./DelayBadge.svelte";
  import GanttLegend from "./GanttLegend.svelte";
  import { useEpochNow } from "./hooks.svelte";
  import VehicleHistory from "./VehicleHistory.svelte";

  /** Modal sheet: bottom sheet on phones, centred dialog from md up. Without `city` it follows from the side number. */
  let {
    side,
    city: cityProp,
    seed,
    onClose,
    onShowOnMap,
    prev,
    next,
    onStep,
  }: {
    side: string;
    city?: FleetCity;
    seed?: FleetSummaryItem;
    onClose: () => void;
    onShowOnMap?: ShowOnMap;
    /** the neighbours in the list the card was opened from; the sheet stays open and swaps the vehicle */
    prev?: string;
    next?: string;
    onStep?: (side: string) => void;
  } = $props();

  const uid = $props.id();
  const titleId = `${uid}-title`;
  let panel: HTMLDivElement | undefined = $state();
  let prevBtn: HTMLButtonElement | undefined = $state();
  let nextBtn: HTMLButtonElement | undefined = $state();
  const city = $derived(cityProp ?? cityOfSide(side));
  const brand = $derived(FLEET_CITY[city]);
  /* a train: stations, its train number instead of a brigade, its printed number without "#" */
  const rail = $derived(isRailFleet(city));
  const hash = $derived(rail ? "" : "#");
  /** "KŚ 40124 Rawa" of a train's course, null for a bus */
  const trainOf = (c: { tripName?: string }) => (rail && c.tripName ? trainLabel(c.tripName) : null);
  let cardTab = $state<CardTab>("dzis");
  const detail = useVehicleDetail(() => side, () => city);
  const vehicle = $derived(detail.data?.vehicle);
  // Defer history fetch until the user opens the Historia tab or the vehicle is actively running (for "Nietypowy przydział")
  const history = useVehicleHistory(() => (cardTab === "historia" || vehicle?.status === "active" ? side : null), () => city);
  let scroller: HTMLDivElement | undefined = $state();

  onMount(() => {
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const openerSide = prevFocus?.dataset.side;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (!panel) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab") return;
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === panel || !panel.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !panel.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      // the page behind is still inert in this flush (BrigadesApp drops it after the sheet): focus a frame later
      requestAnimationFrame(() => {
        // a live refresh can re-render the opener tile elsewhere (a vehicle that changed shelf): focus its new tile
        const el = prevFocus?.isConnected
          ? prevFocus
          : openerSide
            ? document.querySelector<HTMLElement>(`[data-side="${CSS.escape(openerSide)}"]`)
            : null;
        // the tile left the view (a shelf it no longer sorts into, a closed search): the list's panel, not an input
        (el ?? document.querySelector<HTMLElement>("[data-focus-fallback]"))?.focus({ preventScroll: true });
      });
    };
  });

  /* phone (< md): it enters like the map's sheets. Pull the handle or the header down to close (past 120 px, or a
     flick past 30 px): it travels out at the finger's speed, then closes; a short slow pull springs back, a pull up
     gives at most 24 px */
  const phone = !window.matchMedia("(min-width: 768px)").matches;
  let pull = $state.raw<{ id: number; y: number; t: number; from: number } | null>(null);
  let pullY = $state(0);
  /** below the screen: entering (until two frames are painted) or leaving after a dismissing pull */
  const slides = phone && !prefersReducedMotion();
  /* the scrim fades with `away` by a transition, not an entrance animation: Chrome starts no transition on a property
     whose animation is removed in the same style change, so a throw mid-entrance would cut the scrim to 0 */
  let away = $state<"enter" | "leave" | null>(slides ? "enter" : null);
  let travelMs = $state(350);
  let leaveTimer: ReturnType<typeof setTimeout> | undefined;
  onMount(() => {
    if (!away) return;
    let raf = requestAnimationFrame(() => {
      raf = requestAnimationFrame(() => {
        if (away === "enter") away = null;
      });
    });
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(leaveTimer);
    };
  });
  function leave() {
    if (leaveTimer === undefined) return;
    clearTimeout(leaveTimer);
    leaveTimer = undefined;
    onClose();
  }
  function onPullStart(e: PointerEvent) {
    if (pull || !e.isPrimary || e.pointerType === "mouse") return;
    if (window.matchMedia("(min-width: 768px)").matches) return;
    if ((e.target as HTMLElement).closest("button,a")) return;
    // caught mid-travel (entering, springing back, leaving): the pull carries on from where the sheet is
    clearTimeout(leaveTimer);
    leaveTimer = undefined;
    const tr = panel ? getComputedStyle(panel).transform : "none";
    const from = tr === "none" ? 0 : new DOMMatrixReadOnly(tr).m42;
    away = null;
    pullY = from;
    pull = { id: e.pointerId, y: e.clientY, t: e.timeStamp, from };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onPullMove(e: PointerEvent) {
    if (pull?.id !== e.pointerId) return;
    const y = pull.from + e.clientY - pull.y;
    pullY = y >= 0 ? y : -Math.min(24, rubberband(-y, window.innerHeight, 0.3));
  }
  function onPullEnd(e: PointerEvent) {
    if (pull?.id !== e.pointerId) return;
    // this pull's distance and average speed in px/ms: a flick closes a short pull too
    const d = pullY - pull.from;
    const v = d / Math.max(1, e.timeStamp - pull.t);
    pull = null;
    if (e.type === "pointerup" && (d > 120 || (d > 30 && v > 0.11))) {
      if (!panel || prefersReducedMotion()) return onClose();
      // translate(100%) is the panel's own height
      travelMs = settleMs(panel.offsetHeight - pullY, v * 1000);
      away = "leave";
      leaveTimer = setTimeout(leave, travelMs + 50);
    } else {
      travelMs = 250;
      pullY = 0;
    }
  }

  const notFound = $derived(isNotFound(detail.error));
  const rawModel = $derived(vehicle?.model ?? seed?.model);
  // MZK's stand-in for a vehicle outside its fleet table ("MZK Bielsko-Biała #262") is no model, as in the gallery (knownModels)
  const model = $derived(rawModel?.endsWith(`#${side}`) ? "" : rawModel);
  const company = $derived(vehicle?.company ?? seed?.company);
  const agency = $derived(agencyOfCompany(city, company));
  const agencyColor = $derived(agency ? agencyStyle(city, agency)?.color : undefined);
  /* the owner is the card's accent, a line badge its line's organiser (rybnik: a BKM bus on MZK's 300) */
  const zbAgency = $derived(sideAgency(city, side));
  const xmas = $derived(isXmasFleet(city, side));
  const lineAg = (line?: string | null) => lineAgency(city, zbAgency, line);
  // GZM shows the printed fleet number, not the "<company>_<fleet>" key (MZK: the side number itself)
  const label = $derived(vehicle?.label ?? seed?.label ?? side.slice(side.lastIndexOf("_") + 1));
  // this vehicle's own year from phototrans before the model's range from the fleet table
  const headYear = $derived(vehicle?.tech?.built ?? vehicle?.year ?? seed?.built ?? seed?.year);
  /** "rocznik 2016 · w taborze od 2016" (the carrier heads the card); the fleet table's "2008-2010" is the model's range */
  const idLine = $derived(
    [
      headYear ? `${typeof headYear === "number" || /^\d{4}$/.test(headYear) ? "rocznik" : "roczniki"} ${headYear}` : null,
      vehicle?.tech?.since ? `w taborze od ${vehicle.tech.since}` : null,
    ]
      .filter(Boolean)
      .join(" · "),
  );
  const tags = $derived(
    vehicle && rail
      ? [vehicle.tech?.traction && TRACTION_LABEL[vehicle.tech.traction], vehicle.tech?.cars && fmtCars(vehicle.tech.cars)].filter(
          (t): t is string => Boolean(t),
        )
      : vehicle
        ? [
          vehicle.fuelType && FUEL_LABEL[vehicle.fuelType],
          vehicle.lengthCategory && lengthLabel(vehicle.lengthCategory, vehicle.model),
          ...featureList(vehicle.features),
        ].filter((t): t is string => Boolean(t))
        : [],
  );

  async function showTab(key: CardTab) {
    cardTab = key;
    await tick();
    // the bar is sticky: a tab picked deep in another panel opens at its top, not at that panel's scroll offset
    const bar = document.getElementById(`${uid}-tab-${key}`);
    const panelEl = document.getElementById(`${uid}-panel`);
    if (!scroller || !bar || !panelEl) return;
    const hidden = bar.getBoundingClientRect().bottom - panelEl.getBoundingClientRect().top;
    if (hidden > 0) scroller.scrollTop -= hidden;
  }
  function onCardTabsKey(e: KeyboardEvent) {
    const n = CARD_TABS.length;
    const i = CARD_TABS.findIndex((t) => t.key === cardTab);
    let next = i;
    if (e.key === "ArrowRight") next = (i + 1) % n;
    else if (e.key === "ArrowLeft") next = (i - 1 + n) % n;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = n - 1;
    else return;
    e.preventDefault();
    void showTab(CARD_TABS[next].key);
    document.getElementById(`${uid}-tab-${CARD_TABS[next].key}`)?.focus();
  }

  const CARD = "flex flex-col gap-3 rounded-2xl border border-hairline bg-surface p-3.5";
  const PILL = "inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-[13px] font-semibold transition-colors";

  /* ── vehicle body ── */

  const nowSecs = useNow(30_000);
  const nowEpoch = useEpochNow(30_000);
  // keyed by the side: a vehicle reached with prev/next starts with every course folded
  let open = $state.raw<{ side: string; ids: ReadonlySet<string>; all: boolean }>({ side: "", ids: new Set(), all: false });
  const expanded = $derived(open.side === side ? open.ids : new Set<string>());
  /** "Karta drogowa" unfolded past LOG_HEAD */
  const fullLog = $derived(open.side === side && open.all);

  /* "Powiadom, gdy wyjedzie": the sides this browser watches, and why the last try failed */
  // localStorage is not reactive: bumped after each change of the watches
  let watchRev = $state(0);
  const watched = $derived.by(() => {
    void watchRev;
    return fleetWatches(city);
  });
  let watchHint = $state.raw<{ side: string; text: string } | null>(null);
  /** a request (or the permission prompt) is open: a second tap would send a second subscription */
  let watchBusy = $state(false);

  async function toggleWatch() {
    if (watchBusy) return;
    watchBusy = true;
    const s = side;
    const on = !watched.has(s);
    watchHint = null;
    let ok = false;
    try {
      if (on && typeof Notification !== "undefined" && Notification.permission === "default") await Notification.requestPermission();
      ok = await setFleetWatch(s, on, city);
    } finally {
      watchBusy = false;
    }
    watchRev++;
    // setFleetWatch keeps the stored watch when the request threw (offline): it is still on
    if (!on && watched.has(s)) watchHint = { side: s, text: "Nie udało się anulować powiadomienia. Sprawdź połączenie i spróbuj ponownie." };
    else if (on && !ok)
      watchHint = {
        side: s,
        text:
          typeof Notification !== "undefined" && Notification.permission === "denied"
            ? "Powiadomienia są zablokowane w ustawieniach przeglądarki."
            : "Nie udało się włączyć powiadomienia. Na iPhonie dodaj aplikację do ekranu początkowego.",
      };
  }

  // the server dropped the watch when it pushed: the vehicle runs a begun course
  $effect(() => {
    if (vehicle?.status === "active" && !vehicle.currentCourse?.notStarted && untrack(() => watched).has(side)) {
      forgetFleetWatch(side, city);
      watchRev++;
    }
  });

  async function step(to: string, from: HTMLButtonElement | undefined) {
    onStep?.(to);
    scroller?.scrollTo({ top: 0 });
    await tick();
    // the end of the list disables the arrow that had focus: hand focus to the other one, else to the card
    if (from?.disabled) {
      const other = from === prevBtn ? nextBtn : prevBtn;
      (other && !other.disabled ? other : panel)?.focus({ preventScroll: true });
    }
  }

  /** "Nietypowy przydział": the line it runs now took under UNUSUAL_SHARE of its courses on the days held */
  const unusual = $derived.by(() => {
    const line = vehicle?.status === "active" ? vehicle.currentCourse?.lineName : undefined;
    const days = history.data?.days;
    if (!line || !days) return null;
    let total = 0;
    let onLine = 0;
    for (const d of days)
      for (const c of d.courses) {
        total++;
        if (c.lineName === line) onLine++;
      }
    return total >= UNUSUAL_MIN && onLine / total < UNUSUAL_SHARE ? { line, onLine, total, days: days.length } : null;
  });

  /** Deduplicated today courses excluding the live course id (guards against race between current & completed). */
  const pastCourses = $derived.by((): VehicleCourseRecord[] => {
    if (!vehicle) return [];
    const seen = new Set<string>(vehicle.currentCourse ? [vehicle.currentCourse.id] : []);
    const out: VehicleCourseRecord[] = [];
    for (const c of vehicle.todayCourses) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c);
    }
    return out;
  });

  const ganttCourses = $derived.by((): GanttCourse[] => {
    if (!vehicle) return [];
    const cur = vehicle.currentCourse;
    const out: GanttCourse[] = pastCourses.map((course) => ({ course, live: false }));
    if (cur) out.push({ course: cur, live: true, notStarted: cur.notStarted });
    return out;
  });

  const delayColumns = $derived.by((): DelayColumn[] => {
    if (!vehicle) return [];
    const cur = vehicle.currentCourse;
    const measured: { c: VehicleCourseRecord; live: boolean }[] = pastCourses
      .filter((c) => c.status === "completed")
      .map((c) => ({ c, live: false }));
    if (cur && !cur.notStarted) measured.push({ c: cur, live: true });
    return measured
      .sort((a, b) => a.c.startSecs - b.c.startSecs)
      .map(({ c, live }) => ({
        id: c.id,
        label: c.startTime,
        lineName: c.lineName,
        delaySec: c.delaySec,
        live,
        title: `Linia ${c.lineName}, ${c.startTime}–${c.endTime}: ${fmtDelay(c.delaySec)}${live ? " (w trakcie)" : ""}`,
      }));
  });

  const roadLog = $derived.by((): { c: VehicleCourseRecord | FleetCurrentCourse; live: boolean }[] =>
    vehicle
      ? [...(vehicle.currentCourse ? [{ c: vehicle.currentCourse, live: true }] : []), ...pastCourses.map((c) => ({ c, live: false }))]
      : [],
  );

  const SOURCE_LABEL: Record<PredictedNextCourse["source"], string> = {
    schedule: "rozkład brygady",
    history: "z historii",
    timetable: "rozkład linii",
    estimate: "szacunek",
  };
  const CONFIDENCE_LABEL: Record<PredictedNextCourse["confidence"], string> = { high: "pewne", medium: "prawdopodobne", low: "możliwe" };

  function toggle(id: string) {
    const ids = new Set(expanded);
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    open = { side, ids, all: fullLog };
  }

  /** inner stops of the running course as % of the bar: by the per-segment distances (a missing one counts 0, as in the
   *  server's progressPct), else evenly */
  const stopTicks = $derived.by((): number[] => {
    const stops = vehicle?.currentCourse?.stops;
    if (!stops || stops.length < 3 || stops.length > MAX_TICKS) return [];
    const total = stops.reduce((sum, st) => sum + (st.distanceMeters ?? 0), 0);
    const byDistance = total > 0;
    let run = 0;
    const at = stops.map((st, i) => (byDistance ? ((run += st.distanceMeters ?? 0) / total) * 100 : (i / (stops.length - 1)) * 100));
    return at.slice(1, -1);
  });

  // a course picked in the day chart may sit past LOG_HEAD
  function reveal(id: string) {
    open = { side, ids: new Set(expanded).add(id), all: true };
    requestAnimationFrame(() =>
      document.getElementById(`${uid}-course-${id}`)?.scrollIntoView({
        block: "nearest",
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      }),
    );
  }
</script>

{#snippet sheetSkeleton()}
  <div aria-label="Ładowanie karty pojazdu" class="space-y-4">
    <div class="skeleton h-28 w-full rounded-2xl"></div>
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {#each [0, 1, 2, 3] as i (i)}
        <div class="skeleton h-16 rounded-xl"></div>
      {/each}
    </div>
    <div class="skeleton h-24 w-full rounded-2xl"></div>
    <div class="skeleton h-40 w-full rounded-2xl"></div>
  </div>
{/snippet}

{#snippet kpi(label: string, value: string, note: string, danger = false)}
  <div class="rounded-xl border border-hairline bg-surface px-3 py-2.5">
    <dt class="text-[11.5px] font-medium text-text-mute">{label}</dt>
    <dd class="mt-0.5 text-[18px] font-bold text-text tabular-nums">{value}</dd>
    <dd class="text-[11.5px] text-text-faint">
      {#if danger}<span class="text-danger">{note}</span>{:else}{note}{/if}
    </dd>
  </div>
{/snippet}

{#snippet statusBlock(v: FleetVehicleDetail)}
  {#if v.currentCourse && v.status === "active"}
    {@const c = v.currentCourse}
    {@const exec = liveExec(v, c, city)}
    {@const brigade = brigadeOf(c)}
    {@const train = trainOf(c)}
    {@const driven = c.drivenMeters !== undefined ? c.drivenMeters / 1000 : null}
    {@const length = c.lengthMeters !== undefined ? c.lengthMeters / 1000 : null}
    {@const next = c.stops?.[c.currentStopIndex + 1]}
    <section aria-label="Stan teraz" class={CARD}>
      <div class="flex items-center gap-2">
        <p class="flex items-center gap-1.5 text-[13px] font-semibold {c.notStarted ? 'text-text-mute' : 'text-good'}">
          <span aria-hidden="true" class="h-2 w-2 rounded-full {c.notStarted ? 'bg-text-faint' : 'bg-good'}"></span>
          {c.notStarted ? "Czeka na odjazd" : "W trasie"}
        </p>
        <span class="ml-auto text-[12px] text-text-faint tabular-nums">dane z {clockFromEpoch(c.fixAt ?? v.lastSeenAt)}</span>
      </div>

      <div class="flex min-w-0 items-center gap-2">
        <LineBadge line={c.lineName} operator={v.operator} {city} agency={lineAg(c.lineName)} big />
        <p class="flex min-w-0 flex-1 items-center gap-1 text-[16px] font-semibold text-text">
          <Icon icon={ArrowRightIcon} size="0.88em" class="shrink-0" /><span class="sr-only">kierunek</span>
          <span class="truncate">{c.direction}</span>
        </p>
        {#if !c.notStarted}
          <DelayBadge sec={c.delaySec} size="md" />
        {/if}
      </div>

      <dl class="grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-1 text-[13px]">
        <dt class="text-text-mute">Kurs</dt>
        <dd class="text-text tabular-nums">{train ? `${train}, ` : null}z {c.firstStopName}, {c.startTime}–{c.endTime}{brigade ? `, brygada ${brigade}` : null}</dd>
        {#if !c.notStarted}
          <!-- currentStopName is the last stop served: between stops the vehicle is past it -->
          <dt class="text-text-mute">Teraz</dt>
          <dd class="text-text">
            {#if rail}
              {c.atStop ? "na stacji" : c.nextStopName ? "za stacją" : "ostatnia stacja:"}
            {:else}
              {c.atStop ? "na przystanku" : c.nextStopName ? "za przystankiem" : "ostatni przystanek:"}
            {/if}
            <span class="font-semibold">{c.currentStopName}</span>
          </dd>
          {#if c.nextStopName}
            <dt class="text-text-mute">Następny</dt>
            <dd class="text-text tabular-nums">{c.nextStopName}{next?.name === c.nextStopName ? `, ${next.plannedTime}` : null}</dd>
          {/if}
        {/if}
      </dl>

      {#if c.notStarted}
        <p class="rounded-xl bg-tint/6 px-3 py-2.5 text-[13px] text-text">
          Czeka na odjazd o <span class="font-semibold tabular-nums">{c.startTime}</span> {rail ? "ze stacji" : "z przystanku"} {c.firstStopName}.
        </p>
      {:else}
        <div class="flex flex-col gap-1.5">
          <p class="flex flex-wrap justify-between gap-x-3 text-[12px] text-text-mute tabular-nums">
            <span>Postęp kursu {Math.round(c.progressPct)}%</span>
            {#if c.stopsCount > 0}<span>
              {rail ? "stacja" : "przystanek"} {c.currentStopIndex + 1} z {c.stopsCount}{driven !== null && length !== null && length > 0
                ? ` · ${km1.format(driven)} z ${fmtKm(length)}`
                : null}
            </span>{/if}
          </p>
          <div
            class="relative h-1.5 overflow-hidden rounded-full bg-surface-3"
            role="progressbar"
            aria-label="Postęp kursu"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(c.progressPct)}
          >
            <div class="h-full rounded-full" style:width="{Math.min(100, Math.max(0, c.progressPct))}%" style:background={SERIES_FILL}></div>
            <!-- a tick on the fill is a notch in the card's surface, on the track a faint mark -->
            {#each stopTicks as at, i (i)}
              <span
                aria-hidden="true"
                class="absolute inset-y-0 w-px {at <= c.progressPct ? 'bg-surface' : 'bg-text-faint'}"
                style:left="{at}%"
              ></span>
            {/each}
          </div>
        </div>
      {/if}

      {#if unusual && unusual.line === c.lineName}
        <div class="flex flex-col gap-0.5 rounded-xl bg-tint/6 px-3 py-2.5">
          <p class="text-[13px] font-semibold text-late">Nietypowy przydział</p>
          <p class="text-[12.5px] leading-[1.45] text-text-mute">
            Linia {unusual.line} to {unusual.onLine} z {unusual.total}
            {pluralPl(unusual.total, "kursu", "kursów", "kursów")} tego {brand.vehGen} z ostatnich {unusual.days}
            {pluralPl(unusual.days, "dnia", "dni", "dni")}.
          </p>
        </div>
      {/if}

      {#if exec}
        <div class="flex flex-wrap gap-2">
          <a
            href="/?exec={encodeURIComponent(exec)}"
            onclick={(e) => {
              // a modified click still opens a new tab
              if (!onShowOnMap || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              onShowOnMap(exec);
            }}
            class="{PILL} bg-brand text-on-brand hover:bg-brand-hi"
          >
            <Icon icon={MapTrifoldIcon} size={15} />
            Pokaż na mapie
          </a>
        </div>
      {/if}
    </section>
  {:else}
    {@const loc = v.lastKnownLocation}
    {@const hasCoords = loc && Math.abs(loc.lat) > 1 && Math.abs(loc.lon) > 1}
    {@const on = watched.has(v.sideNumber)}
    <section aria-label="Stan teraz" class={CARD}>
      <div class="flex flex-col gap-1">
        <p class="flex items-center gap-1.5 text-[13px] font-semibold text-text-mute">
          <span aria-hidden="true" class="h-2 w-2 rounded-full bg-text-faint"></span>
          Nie kursuje
        </p>
        <p class="text-[13px] text-text-mute">
          {#if v.lastSeenAt > 0}
            Ostatnio w trasie {fmtAgo(v.lastSeenAt, nowEpoch.current)}{loc?.name ? `. ${loc.name}` : ""}
          {:else}
            Dziś nie {rail ? "wyruszył w kurs" : "wyjechał na trasę"}.
          {/if}
        </p>
      </div>
      <div class="flex flex-wrap gap-2">
        {#if !NATIVE}
          <button
            type="button"
            onclick={toggleWatch}
            aria-pressed={on}
            aria-disabled={watchBusy}
            class="{PILL} aria-disabled:opacity-60 {on ? 'bg-primary-dim text-primary' : 'bg-surface-3 text-text hover:bg-tint/12'}"
          >
            <Icon icon={BellIcon} size={15} />
            {on ? "Powiadomię, gdy wyjedzie" : "Powiadom, gdy wyjedzie"}
          </button>
        {/if}
        {#if v.lastSeenAt > 0 && hasCoords && loc}
          <a
            href={mapHref(city, loc.lat, loc.lon)}
            class="{PILL} bg-surface-3 text-text hover:bg-tint/12"
          >
            <Icon icon={MapTrifoldIcon} size={15} />
            Ostatnia pozycja na mapie
          </a>
        {/if}
      </div>
      {#if !NATIVE}
        <p class="text-[12px] text-text-faint">
          {watchHint?.side === v.sideNumber
            ? watchHint.text
            : on
              ? "Dotknij, aby anulować. Powiadomienie wygasa po 24 godzinach."
              : "Jedno powiadomienie, gdy ruszy w najbliższy kurs, także przy zamkniętej stronie."}
        </p>
      {/if}
    </section>
  {/if}
{/snippet}

{#snippet predictionCard(p: NonNullable<FleetVehicleDetail["predictedNextCourse"]>, operator: FleetVehicleDetail["operator"])}
  <!-- only a same-line layover guess is a guess: the rest names a source (brigade schedule, history, timetable) -->
  {@const guess = p.source === "estimate"}
  <section
    aria-label={guess ? "Następny kurs, szacunek" : "Następny kurs"}
    class="rounded-2xl border p-3.5 {guess ? 'border-dashed border-tint/15' : 'border-hairline bg-surface'}"
  >
    <div class="mb-2 flex items-center justify-between gap-3">
      <h3 class="text-[15px] font-semibold text-text">{guess ? "Następny kurs (szacunek)" : "Następny kurs"}</h3>
      <span class="rounded-full bg-tint/6 px-2 py-0.5 text-[11.5px] font-medium text-text-mute">
        {rail && p.source === "schedule" ? "rozkład" : SOURCE_LABEL[p.source]}{p.seen ? `, ${p.seen.days} z ${p.seen.of} dni` : ""}
      </span>
    </div>
    <div class="flex items-center gap-2.5">
      <LineBadge line={p.lineName} {operator} {city} agency={lineAg(p.lineName)} />
      <p class="min-w-0 flex-1 text-[13.5px] text-text">
        <span class="font-medium">{p.direction}</span><span class="block text-[12.5px] text-text-mute tabular-nums">
          {guess
            ? `ok. ${p.departureTime} z ${p.fromStopName}, postój ok. ${p.pauseMinutes} min`
            : `${p.departureTime} z ${p.fromStopName}, postój ${p.pauseMinutes} min`}
        </span>
      </p>
      {#if !guess && p.confidence !== "high"}
        <span class="shrink-0 text-[11.5px] text-text-faint">{CONFIDENCE_LABEL[p.confidence]}</span>
      {/if}
    </div>
    <p class="mt-2.5 text-[12px] leading-snug text-text-faint">{p.reason}</p>
    {#if p.later && p.later.length > 0}
      <h4 class="mt-3 mb-1 text-[12px] font-medium text-text-mute">Potem</h4>
      <ol class="-mx-1 divide-y divide-hairline">
        {#each p.later as l, i (i)}
          <li class="flex min-h-10 items-center gap-2.5 px-1 py-1.5">
            <span class="w-11 shrink-0 text-[12.5px] text-text-mute tabular-nums">{l.departureTime}</span>
            <LineBadge line={l.lineName} {operator} {city} agency={lineAg(l.lineName)} />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[13px] text-text">{l.direction}</span>
              <span class="block truncate text-[11.5px] text-text-faint">z {l.fromStopName}</span>
            </span>
            {#if l.confidence !== "high"}
              <span class="shrink-0 text-[11.5px] text-text-faint">{CONFIDENCE_LABEL[l.confidence]}</span>
            {/if}
          </li>
        {/each}
      </ol>
    {/if}
  </section>
{/snippet}

{#snippet courseRow(c: VehicleCourseRecord | FleetCurrentCourse, live: boolean, operator: FleetVehicleDetail["operator"])}
  {@const open = expanded.has(c.id)}
  {@const panelId = `${uid}-${c.id}`}
  {@const brigade = brigadeOf(c)}
  {@const train = trainOf(c)}
  {@const notStarted = live && "notStarted" in c && Boolean(c.notStarted)}
  {@const cancelled = c.status === "cancelled"}
  {@const km = c.drivenMeters !== undefined ? c.drivenMeters / 1000 : null}
  {@const extra = [train, brigade ? `brygada ${brigade}` : null, km !== null && km > 0 ? fmtKm(km) : null].filter(Boolean).join(", ")}
  {@const expandable = (c.stops?.length ?? 0) > 0 || (cancelled && Boolean(c.cancelledReason))}
  <!-- a past GZM course keeps no stop list: such a row has nothing to expand -->
  <li id="{uid}-course-{c.id}" class="scroll-mt-16">
    {#snippet head()}
      <!-- a phone has no room for a time column: the time leads the second line there -->
      <span class="hidden w-[5.5rem] shrink-0 text-[12.5px] text-text-mute tabular-nums sm:block">
        {c.startTime}–{c.endTime}
      </span>
      <LineBadge line={c.lineName} {operator} {city} agency={lineAg(c.lineName)} />
      <span class="min-w-0 flex-1">
        <span class="line-clamp-2 text-[13px] text-text">
          {c.firstStopName} <Icon icon={ArrowRightIcon} size="0.88em" class="inline-block align-[-0.1em]" /><span class="sr-only">do</span> {c.lastStopName}
        </span>
        <span class="block text-[11.5px] text-text-faint tabular-nums">
          <span class="text-text-mute sm:hidden">{c.startTime}–{c.endTime}{extra ? ", " : ""}</span>{extra}
        </span>
      </span>
      {#if cancelled}
        <span class="shrink-0 rounded-md bg-danger/12 px-1.5 py-0.5 text-[12px] font-semibold text-danger">Przerwany</span>
      {:else if notStarted}
        <span class="shrink-0 rounded-md bg-tint/6 px-1.5 py-0.5 text-[12px] font-medium text-text-mute">Czeka</span>
      {:else}
        <span class="flex shrink-0 items-center gap-1.5">
          {#if live}
            <span class="text-[11.5px] font-medium text-good">teraz</span>
          {/if}
          <DelayBadge sec={c.delaySec} />
        </span>
      {/if}
      {#if expandable}
        <Icon icon={CaretDownIcon} size={16} class="shrink-0 text-text-faint transition-transform {open ? 'rotate-180' : ''}" />
      {/if}
    {/snippet}
    {#if !expandable}
      <div class="flex min-h-12 w-full items-center gap-3 px-1 py-2">{@render head()}</div>
    {:else}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onclick={() => toggle(c.id)}
        class="flex min-h-12 w-full items-center gap-3 rounded-lg px-1 py-2 text-left transition-colors hover:bg-tint/5"
      >{@render head()}</button>
      <div id={panelId} hidden={!open} class="pb-3 pl-1 pr-1">
        {#if open}
          {#if cancelled && c.cancelledReason}
            <p class="mb-2 flex gap-2 rounded-lg bg-danger/10 px-3 py-2 text-[12.5px] leading-snug text-text">
              <Icon icon={WarningCircleIcon} size={14} class="mt-0.5 shrink-0 text-danger" />
              {c.cancelledReason}
            </p>
          {/if}
          {#if c.stops && c.stops.length > 0}
            <div class="kb-scroll max-h-80 overflow-y-auto rounded-lg border border-hairline">
              <table class="w-full text-[12.5px] tabular-nums">
                <thead class="sticky top-0 bg-surface-2 text-left text-text-mute">
                  <tr>
                    <th scope="col" class="px-3 py-1.5 font-medium">{rail ? "Stacja" : "Przystanek"}</th>
                    <th scope="col" class="px-2 py-1.5 text-right font-medium">Rozkład</th>
                    <th scope="col" class="px-3 py-1.5 text-right font-medium">{c.status === "in_progress" ? "Prognoza" : "Ostatnia prognoza"}</th>
                  </tr>
                </thead>
                <tbody>
                  {#each c.stops as st, i (`${st.symbol}-${i}`)}
                    <tr
                      class="border-t border-hairline {st.status === 'current' ? 'bg-primary-dim' : ''}"
                      aria-current={st.status === "current" ? "location" : undefined}
                    >
                      <th scope="row" class="px-3 py-1.5 text-left font-normal {st.status === 'passed' ? 'text-text-mute' : 'text-text'}">
                        <span class="flex items-center gap-2">
                          <span
                            aria-hidden="true"
                            class="h-1.5 w-1.5 shrink-0 rounded-full {st.status === 'current'
                              ? 'bg-primary'
                              : st.status === 'passed'
                                ? 'bg-text-faint'
                                : 'border border-text-faint'}"
                          ></span>
                          {st.name}
                        </span>
                      </th>
                      <td class="px-2 py-1.5 text-right text-text-mute">{st.scheduledTime}</td>
                      <td class="px-3 py-1.5 text-right text-text">{st.plannedTime !== st.scheduledTime ? st.plannedTime : ""}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {:else}
            <p class="text-[12.5px] text-text-mute">Brak listy {rail ? "stacji" : "przystanków"} dla tego kursu.</p>
          {/if}
        {/if}
      </div>
    {/if}
  </li>
{/snippet}

{#snippet techRow(name: string, value: string | number | undefined)}
  {#if value}
    <dt class="text-text-mute">{name}</dt>
    <dd class="text-text">{value}</dd>
  {/if}
{/snippet}

{#snippet vehicleBody(v: FleetVehicleDetail)}
  {@const s = v.stats}
  {@const cur = v.currentCourse}
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div
    role="tablist"
    aria-label="Szczegóły pojazdu"
    onkeydown={onCardTabsKey}
    class="sticky top-0 z-[2] mt-[18px] flex border-b border-hairline bg-bg px-2"
  >
    {#each CARD_TABS as t (t.key)}
      {@const on = cardTab === t.key}
      <button
        type="button"
        id="{uid}-tab-{t.key}"
        role="tab"
        aria-selected={on}
        aria-controls={on ? `${uid}-panel` : undefined}
        tabindex={on ? 0 : -1}
        onclick={() => showTab(t.key)}
        class="-mb-px min-h-12 flex-1 border-b-2 px-1.5 text-center text-[13.5px] font-medium transition-colors {on
          ? 'border-primary text-text'
          : 'border-transparent text-text-mute hover:text-text'}"
      >
        {t.label}
      </button>
    {/each}
  </div>

  <div id="{uid}-panel" role="tabpanel" aria-labelledby="{uid}-tab-{cardTab}" class="flex flex-col gap-3.5 px-4 pt-3.5">
    {#if cardTab === "dzis"}
      <dl class="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {#if s.cancelledCoursesToday > 0}
          {@render kpi(
            "Kursy dziś",
            String(s.totalCoursesToday),
            `${s.cancelledCoursesToday} ${pluralPl(s.cancelledCoursesToday, "przerwany", "przerwane", "przerwanych")}`,
            true,
          )}
        {:else}
          {@render kpi(
            "Kursy dziś",
            String(s.totalCoursesToday),
            `${s.completedCoursesToday} ${pluralPl(s.completedCoursesToday, "zakończony", "zakończone", "zakończonych")}`,
          )}
        {/if}
        {@render kpi("Km dziś", fmtKm(s.kmToday), "według długości kursów")}
        {@render kpi(
          "Średnie opóźnienie",
          s.measuredCourses > 0 ? fmtDelayMin(s.averageDelaySecs) : "–",
          s.measuredCourses > 0 ? `z ${s.measuredCourses} ${pluralPl(s.measuredCourses, "kursu", "kursów", "kursów")}` : "brak pomiarów",
        )}
        {@render kpi("Punktualność", s.punctualityPct !== null ? `${s.punctualityPct}%` : "–", "od −1 do +3 min")}
      </dl>

      <Block title="Linie dziś">
        {#snippet aside()}
          {#if v.mainLine && v.lines.length > 1}
            <span class="text-[12px] text-text-mute">najczęściej linia {v.mainLine}</span>
          {/if}
        {/snippet}
        {#if v.lines.length > 0}
          <ul class="flex flex-wrap gap-2" aria-label="Linie obsłużone dziś">
            {#each v.lines as l (l)}
              <li>
                <LineBadge line={l} operator={v.operator} {city} agency={lineAg(l)} big={l === v.mainLine} />
              </li>
            {/each}
          </ul>
        {:else}
          <p class="text-[13px] text-text-mute">Dziś ten pojazd jeszcze nie kursował.</p>
        {/if}
        <p class="mt-3 flex gap-2 text-[12px] leading-snug text-text-faint">
          <Icon icon={InfoIcon} size={14} class="mt-px shrink-0" />
          {rail
            ? `Numery pociągów i następny kurs pochodzą ${brand.distSource}.`
            : v.operator === "GZM"
            ? `Brygady kursów i następny kurs pochodzą ${brand.distSource}.`
            : "MZK nie publikuje numerów brygad, dlatego pokazujemy linie obsłużone dziś przez ten pojazd."}
        </p>
      </Block>

      {#if ganttCourses.length > 0}
        <Block title="Przebieg dnia">
          <CourseGantt courses={ganttCourses} nowSecs={nowSecs.current} onSelect={reveal} />
          <div class="mt-2">
            <GanttLegend showWaiting={Boolean(cur?.notStarted)} />
          </div>
        </Block>
      {/if}

      {#if delayColumns.length >= 2}
        <Block title="Opóźnienie na kolejnych kursach">
          {#snippet aside()}
            <span class="text-[12px] text-text-mute">przyjazd na końcowy</span>
          {/snippet}
          <CourseDelayColumns columns={delayColumns} />
        </Block>
      {/if}

      <Block title="Karta drogowa">
        {#snippet aside()}
          {#if roadLog.length > 0}
            <span class="text-[12px] text-text-mute tabular-nums">
              {roadLog.length} {pluralPl(roadLog.length, "kurs", "kursy", "kursów")}
            </span>
          {/if}
        {/snippet}
        {#if roadLog.length > 0}
          <ul class="-mx-1 divide-y divide-hairline">
            {#each fullLog ? roadLog : roadLog.slice(0, LOG_HEAD) as { c, live } (c.id)}
              {@render courseRow(c, live, v.operator)}
            {/each}
          </ul>
          {#if roadLog.length > LOG_HEAD}
            <button type="button" aria-expanded={fullLog} onclick={() => (open = { side, ids: expanded, all: !fullLog })} class={MORE_BUTTON}>
              {fullLog ? `Pokaż tylko ostatnie ${LOG_HEAD} kursów` : `Pokaż wcześniejsze kursy (${roadLog.length - LOG_HEAD})`}
            </button>
          {/if}
        {:else}
          <p class="text-[13px] text-text-mute">Brak kursów zarejestrowanych dzisiaj.</p>
        {/if}
      </Block>
    {:else if cardTab === "historia"}
      {#key v.sideNumber}
        <VehicleHistory side={v.sideNumber} {city} operator={v.operator} agency={zbAgency} tile={kpi} />
      {/key}
    {:else}
      {@const t = v.tech}
      {@const pageHref = safeHttpUrl(t?.page)}
      <Block title="Dane techniczne">
        {#if rail}
          <!-- the series' data from the server's lib/rail-models.json (unimaps-backend): no per-unit year, length class or equipment -->
          <dl class="grid grid-cols-[minmax(0,130px)_1fr] gap-x-4 gap-y-2 text-[13px]">
            <dt class="text-text-mute">Numer pojazdu</dt>
            <dd class="font-semibold text-text tabular-nums">{v.label ?? v.sideNumber}</dd>
            <dt class="text-text-mute">Przewoźnik</dt>
            <dd class="text-text">{v.company || brand.name}</dd>
            <dt class="text-text-mute">Seria</dt>
            <dd class="text-text">{v.model || "–"}</dd>
            {@render techRow("Producent", v.producer)}
            {@render techRow("Rodzaj", t?.traction && TRACTION_LABEL[t.traction])}
            {@render techRow("Człony", t?.cars && fmtCars(t.cars))}
            {@render techRow("Długość", t?.lengthM && fmtMetres(t.lengthM))}
            {@render techRow("Miejsca siedzące", t?.seats)}
            {@render techRow("Prędkość maks.", t?.vmaxKmh && `${t.vmaxKmh} km/h`)}
            {@render techRow("Lata produkcji serii", t?.builtYears)}
          </dl>
        {:else if v.operator === "GZM"}
          <!-- GZM publishes the model only: the rest comes from phototrans when it lists the vehicle -->
          <dl class="grid grid-cols-[minmax(0,130px)_1fr] gap-x-4 gap-y-2 text-[13px]">
            <dt class="text-text-mute">Numer taborowy</dt>
            <dd class="font-semibold text-text tabular-nums">#{v.label ?? v.sideNumber}</dd>
            <dt class="text-text-mute">Przewoźnik</dt>
            <dd class="flex items-center gap-1.5 text-text">
              {#if agencyColor}<span class="h-2 w-2 shrink-0 rounded-full" style:background={agencyColor} aria-hidden="true"></span>{/if}
              {v.company || "–"}
            </dd>
            {@render techRow("Wykonawca", t?.carrier)}
            {@render techRow("Producent", v.producer)}
            <dt class="text-text-mute">Model</dt>
            <dd class="text-text">{v.model || "–"}</dd>
            {@render techRow("Rok produkcji", t?.built)}
            {@render techRow("W taborze od", t?.since)}
            {@render techRow("Długość", v.lengthCategory ? lengthLabel(v.lengthCategory, v.model) : undefined)}
            {@render techRow("Napęd", v.fuelType ? FUEL_LABEL[v.fuelType] : undefined)}
            {@render techRow("Nadwozie", t?.body)}
            {@render techRow("Silnik", t?.engine)}
            {@render techRow("Skrzynia biegów", t?.gearbox)}
            {@render techRow("Układ drzwi", t?.doors)}
          </dl>
        {:else}
          <dl class="grid grid-cols-[minmax(0,130px)_1fr] gap-x-4 gap-y-2 text-[13px]">
            <dt class="text-text-mute">Numer boczny</dt>
            <dd class="font-semibold text-text tabular-nums">#{v.sideNumber}</dd>
            <dt class="text-text-mute">Producent</dt>
            <dd class="text-text">{v.producer || "–"}</dd>
            <dt class="text-text-mute">Model</dt>
            <dd class="text-text">{model || "–"}</dd>
            <!-- v.year is the model's year range from the fleet table; phototrans knows this vehicle's own year -->
            <dt class="text-text-mute">{t?.built || !v.year || /^\d{4}$/.test(v.year) ? "Rok produkcji" : "Roczniki modelu"}</dt>
            <dd class="text-text tabular-nums">{t?.built ?? v.year ?? "–"}</dd>
            {@render techRow("W taborze od", t?.since)}
            <dt class="text-text-mute">Długość</dt>
            <dd class="text-text">{v.lengthCategory ? lengthLabel(v.lengthCategory, v.model) : "–"}</dd>
            <dt class="text-text-mute">Napęd</dt>
            <dd class="text-text">{v.fuelType ? FUEL_LABEL[v.fuelType] : "–"}</dd>
            <dt class="text-text-mute">Wyposażenie</dt>
            <dd class="text-text">{featureList(v.features).join(", ") || "–"}</dd>
            {@render techRow("Silnik", t?.engine)}
            {@render techRow("Skrzynia biegów", t?.gearbox)}
            {@render techRow("Układ drzwi", t?.doors)}
          </dl>
        {/if}
        {#if rail && t && pageHref}
          <p class="mt-3 text-[12px] text-text-faint">
            Dane: <a href={pageHref} target="_blank" rel="noopener noreferrer" class="font-medium text-primary hover:underline">{sourceName(t.page)}</a>
          </p>
        {:else if t?.page.startsWith(MYTABOR_PAGE) && pageHref}
          <p class="mt-3 text-[12px] text-text-faint">
            Dane: <a href={pageHref} target="_blank" rel="noopener noreferrer" class="font-medium text-primary hover:underline">mytabor.pl</a>
          </p>
        {:else if t && pageHref}
          <p class="mt-3 text-[12px] text-text-faint">
            Źródło danych technicznych:
            <a href={pageHref} target="_blank" rel="noopener noreferrer" class="font-medium text-primary hover:underline">phototrans.eu</a>
          </p>
        {/if}
      </Block>
    {/if}
  </div>
{/snippet}

<div class="fixed inset-0 z-[2000] flex items-end justify-center md:items-center md:p-6">
  <div
    class="absolute inset-0 bg-black/65 md:animate-fade {slides ? '' : 'animate-scrim'}"
    style:opacity={away ? 0 : undefined}
    style:transition="opacity {travelMs}ms var(--ease-spring)"
    onclick={onClose}
    aria-hidden="true"
  ></div>
  <!-- on a phone the second shadow is 24 px of the panel's ground under it: a pull up lifts it off the screen's edge -->
  <div
    bind:this={panel}
    role="dialog"
    aria-modal="true"
    aria-labelledby={titleId}
    tabindex="-1"
    class="relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-hairline bg-bg shadow-[var(--shadow-sheet)] focus:outline-none max-md:shadow-[var(--shadow-sheet),0_24px_0_var(--color-bg)] md:max-h-[88dvh] md:max-w-3xl md:rounded-3xl {phone ? '' : 'animate-rise'}"
    style:transform={away ? "translate3d(0, 100%, 0)" : pullY !== 0 ? `translate3d(0, ${pullY}px, 0)` : undefined}
    style:transition={pull || prefersReducedMotion() ? "none" : `transform ${travelMs}ms var(--ease-spring)`}
    ontransitionend={(e) => e.target === panel && e.propertyName === "transform" && away === "leave" && leave()}
  >
    <div
      role="presentation"
      class="shrink-0 select-none touch-none md:touch-auto"
      onpointerdown={onPullStart}
      onpointermove={onPullMove}
      onpointerup={onPullEnd}
      onpointercancel={onPullEnd}
    >
      <div aria-hidden="true" class="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-tint/15 md:hidden"></div>
      <header
        class="flex shrink-0 items-center gap-2 border-b border-hairline px-4 pb-3 pt-2 md:pt-4"
        style:box-shadow="inset 3px 0 0 {accentOf(city, company, side)}"
      >
        <div class="min-w-0 flex-1">
          <p class="flex min-w-0 items-center gap-1.5 text-[12.5px] text-text-mute">
            {#if rail}<KsLogo class="h-3 w-auto shrink-0" />{/if}
            <span class="truncate">{company || brand.name}{xmas ? " · świąteczny" : ""}</span>
          </p>
          <h2 id={titleId} class="truncate text-[28px] leading-tight font-bold text-text tabular-nums">
            <span class="sr-only">{"Pojazd "}</span>{#if xmas}<span class="relative my-1 inline-block px-4 py-1"
                >{hash}{label}<!-- constant markup from numbers (lib/client/festive.ts) -->{@html xmasLightsSvg(21, 9, 4.5, -3)}</span
              >{:else}{hash}{label}{/if}
          </h2>
        </div>
        <ShareLink
          title="Pojazd {brand.short} {hash}{label}"
          path="/brygady?{city !== 'bb' ? `city=${city}&` : ''}tabor={encodeURIComponent(side)}"
        />
        {#if onStep && (prev || next)}
          <button
            bind:this={prevBtn}
            type="button"
            onclick={() => prev && step(prev, prevBtn)}
            disabled={!prev}
            aria-label="Poprzedni pojazd na liście"
            class="grid h-11 w-9 shrink-0 place-items-center rounded-full text-text-mute transition-colors hover:bg-tint/8 hover:text-text disabled:opacity-35 disabled:hover:bg-transparent"
          >
            <Icon icon={CaretLeftIcon} size={18} />
          </button>
          <button
            bind:this={nextBtn}
            type="button"
            onclick={() => next && step(next, nextBtn)}
            disabled={!next}
            aria-label="Następny pojazd na liście"
            class="grid h-11 w-9 shrink-0 place-items-center rounded-full text-text-mute transition-colors hover:bg-tint/8 hover:text-text disabled:opacity-35 disabled:hover:bg-transparent"
          >
            <Icon icon={CaretRightIcon} size={18} />
          </button>
        {/if}
        <span class="flex *:bg-surface-2 *:text-[20px] *:not-aria-pressed:text-text">
          <IconButton label="Zamknij kartę pojazdu" onClick={onClose} grouped>
            <Icon icon={XIcon} />
          </IconButton>
        </span>
      </header>
    </div>

    <div bind:this={scroller} class="kb-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      {#if !vehicle && notFound}
        <div class="px-4 py-12 text-center">
          <p class="text-[15px] font-medium text-text">Nie znamy {rail ? "pociągu" : "pojazdu"} {hash}{label}</p>
          <p class="mx-auto mt-1 max-w-sm text-[13px] text-text-mute">
            {rail
              ? "Ten pociąg nie wyruszył dziś w kurs. Link mógł się zestarzeć albo numer ma literówkę."
              : city !== "bb"
              ? "Ten pojazd nie wyjechał dziś na trasę. Link mógł się zestarzeć albo numer ma literówkę."
              : "Tego numeru nie ma we flocie MZK Bielsko-Biała. Link mógł się zestarzeć albo numer ma literówkę."}
          </p>
          <button
            type="button"
            onclick={onClose}
            class="mt-4 min-h-10 rounded-full bg-surface-3 px-4 text-[13px] font-semibold text-text hover:bg-tint/12"
          >
            Wróć do listy
          </button>
        </div>
      {:else if !vehicle && detail.error && !detail.isLoading}
        <div class="px-4 py-12 text-center">
          <p class="text-[13px] text-danger">Nie udało się pobrać karty pojazdu.</p>
          <button
            type="button"
            onclick={() => void detail.mutate()}
            class="mt-3 min-h-10 rounded-full bg-brand px-4 text-[13px] font-semibold text-on-brand hover:bg-brand-hi"
          >
            Spróbuj ponownie
          </button>
        </div>
      {:else}
        <div class="flex flex-col gap-3.5 px-4 pt-4">
          {#if vehicle && detail.error && !notFound}
            <p class="flex items-center gap-2 rounded-xl bg-surface px-3 py-2 text-[12.5px] text-late">
              <Icon icon={WarningCircleIcon} size={14} />
              Nie udało się odświeżyć, pokazujemy ostatnie dane.
            </p>
          {/if}
          <!-- the list's own row names the vehicle while its card loads -->
          {#if model !== undefined}
            <div class="flex flex-col gap-1.5">
              <h3 class="text-[22px] leading-tight font-bold tracking-[-0.01em] text-text">{model || "Model nieustalony"}</h3>
              {#if idLine}<p class="text-[13px] text-text-mute tabular-nums">{idLine}</p>{/if}
              {#if tags.length > 0}
                <ul class="flex flex-wrap gap-1.5" aria-label="Cechy pojazdu">
                  {#each tags as t (t)}
                    <li class="rounded-full bg-surface-2 px-2.5 py-1 text-[12px] text-text">{t}</li>
                  {/each}
                </ul>
              {/if}
            </div>
          {/if}
          {#if vehicle}
            {@render statusBlock(vehicle)}
            {#if vehicle.predictedNextCourse}
              {@render predictionCard(vehicle.predictedNextCourse, vehicle.operator)}
            {/if}
          {:else}
            {@render sheetSkeleton()}
          {/if}
        </div>
        {#if vehicle}
          {@render vehicleBody(vehicle)}
        {/if}
      {/if}
    </div>
  </div>
</div>
