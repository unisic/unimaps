<script module lang="ts">
  import L from "leaflet";
  import "leaflet/dist/leaflet.css";

  import type { ReplayDelayClass } from "@/lib/shared/archive";

  const SPEEDS = [1, 10, 60, 300] as const;
  type Speed = (typeof SPEEDS)[number];
  /** a dot is this big on screen, its tap target bigger */
  const DOT_R = 5;
  const HIT_R = 14;
  const CLASSES: ReplayDelayClass[] = ["ok", "warn", "late", "unknown"];
  /** hour files kept in memory (a GZM hour is a few MB decoded) */
  const KEEP_HOURS = 5;
  /** today's current hour grows every minute: refetched after this long */
  const LIVE_REFRESH_MS = 60_000;
</script>

<script lang="ts">
  import { untrack } from "svelte";

  import Icon from "@/components/Icon.svelte";
  import { PauseIcon, PlayIcon } from "@/components/icon-paths";
  import LineBadge from "@/components/ui/LineBadge.svelte";
  import VectorBaseLayer from "@/components/VectorBaseLayer.svelte";
  import { fetchTrackHour, positionAt, warsawNowSecs, warsawToday, type ReplayPoint, type ReplayTrack } from "@/lib/client/archive";
  import { CITY } from "@/lib/client/city";
  import type { ArchiveCity } from "@/lib/client/archive";
  import { replayDelayClass, type ArchiveDayResponse, type ArchiveVehicleRow } from "@/lib/shared/archive";

  import { clockFromSecs, fmtDelay, fmtInt, LINK } from "../brygady/common";
  import { archiveBrand, REPLAY_COLOR, REPLAY_LABEL } from "./common";

  let {
    city,
    date,
    day,
    vehicles,
    hasTracks,
    initialTime,
    onTimeChange,
    onOpenVehicle,
    limited = false,
  }: {
    city: ArchiveCity;
    date: string;
    day: ArchiveDayResponse | undefined;
    vehicles: ArchiveVehicleRow[] | undefined;
    hasTracks: boolean;
    /** agency seconds from the URL */
    initialTime: number | null;
    onTimeChange: (secs: number) => void;
    onOpenVehicle: (side: string) => void;
    /** KB: a dot is a course, not a vehicle (no fleet numbers) */
    limited?: boolean;
  } = $props();

  const brand = $derived(archiveBrand(city));
  const isToday = $derived(date === warsawToday());
  /** today's Warsaw clock, ticking so the slider's end follows the recorder */
  let nowSecs = $state(warsawNowSecs());
  const maxT = $derived(isToday ? Math.max(0, nowSecs - 60) : 86399);

  function firstBusySecs(): number {
    const p = day?.timeline.find((x) => x.waiting + x.early + x.onTime + x.late + x.veryLate > 0);
    if (p) return p.t;
    // no fleet timeline (KB): the first hour with courses on the road
    const h = day?.hours.find((x) => x.inServiceMax > 0);
    return h ? h.hour * 3600 : 5 * 3600;
  }

  let t = $state(untrack(() => initialTime ?? (date === warsawToday() ? Math.max(0, warsawNowSecs() - 120) : 7 * 3600)));
  let playing = $state(false);
  let speed = $state<Speed>(60);
  let lineFilter = $state("");
  let opFilter = $state("");
  let selected = $state<string | null>(null);
  let mapEl: HTMLDivElement | undefined = $state();
  let canvas: HTMLCanvasElement | undefined = $state();
  let map = $state.raw<L.Map | null>(null);
  let loadingHour = $state<number | null>(null);
  /** hours whose last request failed (a failed prefetch must not hide the shown hour's failure) */
  let failedHours = $state.raw<readonly number[]>([]);
  const markFailed = (h: number, failed: boolean) => {
    if (failed === failedHours.includes(h)) return;
    failedHours = failed ? [...failedHours, h] : failedHours.filter((x) => x !== h);
  };
  let shownCount = $state(0);
  let counts = $state<Record<ReplayDelayClass, number>>({ ok: 0, warn: 0, late: 0, unknown: 0 });
  let selectedPoint = $state.raw<ReplayPoint | null>(null);
  /** the dots on screen, for the keyboard picker (refreshed at most once a second) */
  let pickList = $state.raw<{ side: string; text: string }[]>([]);
  let pickKey = "";
  let pickAt = 0;
  let zooming = false;
  /** the user moved the time (slider, playback): the day's data no longer moves it */
  let touched = false;

  // the day starts at its first vehicle when the URL named no time
  let seeded = false;
  $effect(() => {
    if (seeded || initialTime !== null || !day || isToday) return;
    seeded = true;
    if (!touched) t = firstBusySecs();
  });

  // today: the slider's end follows the clock, and the shown hour, still being recorded, is fetched again
  $effect(() => {
    if (!isToday) return;
    const id = setInterval(() => {
      nowSecs = warsawNowSecs();
      const h = Math.floor(t / 3600);
      if (hasTracks && h === Math.floor(nowSecs / 3600)) ensureHour(h);
    }, LIVE_REFRESH_MS / 2);
    return () => clearInterval(id);
  });

  /* ── tracks by hour ─────────────────────────────────────────────────────── */
  const hours = new Map<number, { tracks: ReplayTrack[] | null; at: number }>();
  const inflight = new Map<number, AbortController>();
  let version = $state(0);

  function ensureHour(h: number) {
    if (h < 0 || h > 23 || inflight.has(h)) return;
    const have = hours.get(h);
    const live = isToday && h === Math.floor(warsawNowSecs() / 3600);
    if (have && !(live && performance.now() - have.at > LIVE_REFRESH_MS)) return;
    const ctrl = new AbortController();
    inflight.set(h, ctrl);
    if (h === Math.floor(t / 3600)) loadingHour = h;
    fetchTrackHour(city, date, h, ctrl.signal)
      .then((tracks) => {
        hours.set(h, { tracks, at: performance.now() });
        markFailed(h, false);
        // drop the hours furthest from the one on screen (a late prefetch must not evict it)
        if (hours.size > KEEP_HOURS) {
          const shown = Math.floor(t / 3600);
          const far = [...hours.keys()].sort((a, b) => Math.abs(b - shown) - Math.abs(a - shown))[0];
          hours.delete(far);
        }
        version++;
      })
      .catch(() => {
        if (!ctrl.signal.aborted) markFailed(h, true);
      })
      .finally(() => {
        inflight.delete(h);
        if (loadingHour === h) loadingHour = null;
      });
  }

  // a new day or city starts from nothing
  $effect(() => {
    void city;
    void date;
    return () => {
      for (const c of inflight.values()) c.abort();
      inflight.clear();
      hours.clear();
      failedHours = [];
    };
  });

  $effect(() => {
    if (!hasTracks) return;
    const h = Math.floor(t / 3600);
    void version;
    const trail = selected !== null;
    untrack(() => {
      ensureHour(h);
      // a vehicle seen at the hour's first minute is still on the previous hour's fixes, and the selected one's
      // 30-minute trail reaches back into it
      if (t % 3600 < (trail ? 1800 : 300)) ensureHour(h - 1);
      if (t % 3600 > 2700) ensureHour(h + 1);
    });
  });

  /* ── filters ────────────────────────────────────────────────────────────── */
  const operatorOf = $derived(new Map((vehicles ?? []).map((v) => [v.sideNumber, v.operator])));
  const operators = $derived([...new Set((vehicles ?? []).map((v) => v.operator))].sort((a, b) => a.localeCompare(b, "pl")));
  const linesAll = $derived((day?.lines ?? []).map((l) => l.line));

  /* ── positions and drawing ──────────────────────────────────────────────── */
  function pointsAt(at: number): ReplayPoint[] {
    const h = Math.floor(at / 3600);
    const cur = hours.get(h)?.tracks ?? [];
    const prev = hours.get(h - 1)?.tracks ?? [];
    const out = new Map<string, ReplayPoint>();
    for (const tr of cur) {
      const p = positionAt(tr, at);
      if (p) out.set(tr.side, p);
    }
    for (const tr of prev) {
      if (out.has(tr.side)) continue;
      const p = positionAt(tr, at);
      if (p) out.set(tr.side, p);
    }
    return [...out.values()].filter(
      (p) => (!lineFilter || p.line === lineFilter) && (!opFilter || operatorOf.get(p.side) === opFilter),
    );
  }

  let drawn: { x: number; y: number; p: ReplayPoint }[] = [];

  function colorOf(cls: ReplayDelayClass): string {
    return REPLAY_COLOR[cls];
  }

  function trailOf(side: string, at: number, m: L.Map): L.Point[] {
    const h = Math.floor(at / 3600);
    const pts: L.Point[] = [];
    for (const hh of [h - 1, h]) {
      const tr = hours.get(hh)?.tracks?.find((x) => x.side === side);
      if (!tr) continue;
      for (let i = 0; i < tr.t.length && tr.t[i] <= at; i++) {
        if (at - tr.t[i] > 1800) continue;
        pts.push(m.latLngToContainerPoint([tr.lat[i], tr.lon[i]]));
      }
    }
    return pts;
  }

  function draw() {
    const m = map;
    const c = canvas;
    if (!m || !c || zooming) return;
    const size = m.getSize();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (c.width !== Math.round(size.x * dpr) || c.height !== Math.round(size.y * dpr)) {
      c.width = Math.round(size.x * dpr);
      c.height = Math.round(size.y * dpr);
      c.style.width = `${size.x}px`;
      c.style.height = `${size.y}px`;
    }
    const g = c.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.x, size.y);
    const pts = pointsAt(t);
    const zoom = m.getZoom();
    const r = zoom >= 15 ? DOT_R + 2 : zoom >= 13 ? DOT_R : DOT_R - 1.5;
    const next: typeof drawn = [];
    const tally: Record<ReplayDelayClass, number> = { ok: 0, warn: 0, late: 0, unknown: 0 };
    let sel: ReplayPoint | null = null;

    // the trail only for a vehicle the filters keep on the map
    if (selected && pts.some((p) => p.side === selected)) {
      const trail = trailOf(selected, t, m);
      if (trail.length > 1) {
        g.beginPath();
        trail.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
        g.strokeStyle = "rgba(182,166,255,0.7)";
        g.lineWidth = 3;
        g.lineJoin = "round";
        g.stroke();
      }
    }
    // the late ones last, on top
    const order: ReplayDelayClass[] = ["unknown", "ok", "warn", "late"];
    const byClass = new Map<ReplayDelayClass, { x: number; y: number; p: ReplayPoint }[]>(order.map((k) => [k, []]));
    for (const p of pts) {
      const cls = replayDelayClass(p.delay);
      tally[cls]++;
      const xy = m.latLngToContainerPoint([p.lat, p.lon]);
      if (xy.x < -20 || xy.y < -20 || xy.x > size.x + 20 || xy.y > size.y + 20) continue;
      byClass.get(cls)!.push({ x: xy.x, y: xy.y, p });
      if (p.side === selected) sel = p;
    }
    g.lineWidth = 1.5;
    g.strokeStyle = "rgba(15,14,21,0.85)";
    for (const cls of order) {
      g.fillStyle = colorOf(cls);
      g.beginPath();
      for (const d of byClass.get(cls)!) {
        g.moveTo(d.x + r, d.y);
        g.arc(d.x, d.y, r, 0, Math.PI * 2);
        next.push(d);
      }
      g.fill();
      g.stroke();
    }
    if (zoom >= 15) {
      g.font = "600 11px Geist, system-ui, sans-serif";
      g.textBaseline = "middle";
      for (const d of next) {
        g.lineWidth = 3;
        g.strokeStyle = "rgba(15,14,21,0.9)";
        g.strokeText(d.p.line, d.x + r + 3, d.y);
        g.fillStyle = "#ebe9f1";
        g.fillText(d.p.line, d.x + r + 3, d.y);
      }
    }
    if (sel) {
      const xy = m.latLngToContainerPoint([sel.lat, sel.lon]);
      g.beginPath();
      g.arc(xy.x, xy.y, r + 5, 0, Math.PI * 2);
      g.strokeStyle = "#b6a6ff";
      g.lineWidth = 2.5;
      g.stroke();
    }
    drawn = next;
    const now = performance.now();
    if (now - pickAt > 1000 || !playing) {
      const key = next.map((d) => d.p.side).join("|");
      if (key !== pickKey) {
        pickKey = key;
        pickList = next
          .map((d) => ({
            side: d.p.side,
            text: limited
              ? `Linia ${d.p.line}${d.p.dir ? ` → ${d.p.dir}` : ""}`
              : `#${d.p.label ?? d.p.side} · linia ${d.p.line}`,
          }))
          .sort((a, b) => a.text.localeCompare(b.text, "pl", { numeric: true }));
      }
      pickAt = now;
    }
    shownCount = pts.length;
    counts = tally;
    selectedPoint = sel;
  }

  // redraw when the time, the filters or the loaded hours change
  $effect(() => {
    void t;
    void version;
    void lineFilter;
    void opFilter;
    void selected;
    void map;
    untrack(draw);
  });

  /* ── the map ────────────────────────────────────────────────────────────── */
  $effect(() => {
    if (!mapEl) return;
    const cfg = CITY[brand.lineCity];
    const m = L.map(mapEl, { center: cfg.center, zoom: cfg.zoom, maxZoom: 18, zoomControl: false, attributionControl: false });
    L.control.attribution({ position: "bottomleft", prefix: `Dane: ${brand.attribution}` }).addTo(m);
    L.control.zoom({ position: "bottomright" }).addTo(m);
    m.on("move", draw);
    m.on("zoomstart", () => {
      zooming = true;
      canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    });
    m.on("zoomend", () => {
      zooming = false;
      draw();
    });
    m.on("resize", draw);
    m.on("click", (e: L.LeafletMouseEvent) => {
      const at = e.containerPoint;
      let best: (typeof drawn)[number] | null = null;
      let bestD = HIT_R * HIT_R;
      for (const d of drawn) {
        const dd = (d.x - at.x) ** 2 + (d.y - at.y) ** 2;
        if (dd <= bestD) {
          bestD = dd;
          best = d;
        }
      }
      selected = best ? best.p.side : null;
    });
    map = m;
    const raf = requestAnimationFrame(() => m.invalidateSize(false));
    return () => {
      cancelAnimationFrame(raf);
      m.remove();
      map = null;
    };
  });

  /* ── playback ───────────────────────────────────────────────────────────── */
  $effect(() => {
    if (!playing) return;
    let last = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      const next = t + dt * speed;
      if (next >= maxT) {
        t = maxT;
        playing = false;
        return;
      }
      t = next;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  });

  // the URL follows the time: during playback once a second (one pending update that reads the latest time),
  // otherwise shortly after the last change
  let urlTimer: ReturnType<typeof setTimeout> | null = null;
  const publishTime = () => {
    urlTimer = null;
    onTimeChange(Math.floor(t));
  };
  $effect(() => {
    void t;
    if (playing) {
      urlTimer ??= setTimeout(publishTime, 1000);
      return;
    }
    if (urlTimer) clearTimeout(urlTimer);
    urlTimer = setTimeout(publishTime, 250);
  });
  $effect(() => () => {
    if (urlTimer) clearTimeout(urlTimer);
  });

  function togglePlay() {
    if (!hasTracks) return;
    touched = true;
    if (!playing && t >= maxT - 1) t = firstBusySecs();
    playing = !playing;
  }

  function onKey(e: KeyboardEvent) {
    if (e.key !== " " || e.defaultPrevented) return;
    // a focused control handles Space itself
    if ((e.target as HTMLElement).closest("input, select, textarea, button, a, [role], [contenteditable]")) return;
    e.preventDefault();
    togglePlay();
  }

  /* ── the slider's backdrop: vehicles in service through the day ────────── */
  const inService = $derived.by(() => {
    const slots = Array<number>(288).fill(0);
    if (!day?.timeline.length) {
      // no fleet timeline (KB): the hours' peaks
      for (const h of day?.hours ?? []) slots.fill(h.inServiceMax, h.hour * 12, h.hour * 12 + 12);
      return slots;
    }
    for (const p of day.timeline) {
      const i = Math.floor(p.t / 300);
      if (i >= 0 && i < 288) slots[i] = p.waiting + p.early + p.onTime + p.late + p.veryLate;
    }
    return slots;
  });
  const sparkMax = $derived(Math.max(1, ...inService));
  const spark = $derived(
    "M0,40" + inService.map((v, i) => `L${((i / 288) * 1000).toFixed(1)},${(40 - (v / sparkMax) * 38).toFixed(1)}L${(((i + 1) / 288) * 1000).toFixed(1)},${(40 - (v / sparkMax) * 38).toFixed(1)}`).join("") + "L1000,40Z",
  );
</script>

<svelte:window onkeydown={onKey} />

<div class="flex flex-col gap-3">
  <div class="flex flex-wrap items-center gap-2">
    <select bind:value={lineFilter} aria-label="Linia" class="min-h-10 rounded-xl border border-hairline bg-surface px-3 text-[13.5px] text-text">
      <option value="">Wszystkie linie</option>
      {#each linesAll as l (l)}<option value={l}>Linia {l}</option>{/each}
    </select>
    {#if hasTracks}
      <select
        value={selected ?? ""}
        onchange={(e) => (selected = e.currentTarget.value || null)}
        aria-label={limited ? "Wybierz kurs na mapie" : "Wybierz wóz na mapie"}
        class="min-h-10 max-w-full rounded-xl border border-hairline bg-surface px-3 text-[13.5px] text-text"
      >
        <option value="">{limited ? "Kurs na mapie…" : "Wóz na mapie…"}</option>
        {#if selected && !pickList.some((p) => p.side === selected)}<option value={selected}>{selectedPoint ? (limited ? `Linia ${selectedPoint.line}` : `#${selectedPoint.label ?? selectedPoint.side}`) : selected}</option>{/if}
        {#each pickList as p (p.side)}<option value={p.side}>{p.text}</option>{/each}
      </select>
    {/if}
    {#if operators.length > 1}
      <select bind:value={opFilter} aria-label="Przewoźnik" class="min-h-10 max-w-full rounded-xl border border-hairline bg-surface px-3 text-[13.5px] text-text">
        <option value="">Wszyscy przewoźnicy</option>
        {#each operators as o (o)}<option value={o}>{o}</option>{/each}
      </select>
    {/if}
    <ul class="ml-auto flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-text-mute" aria-label="Legenda opóźnień">
      {#each CLASSES as k (k)}
        <li class="flex items-center gap-1.5">
          <span class="inline-block h-2.5 w-2.5 rounded-full" style:background={REPLAY_COLOR[k]}></span>
          {REPLAY_LABEL[k]}
          <span class="text-text-faint tabular-nums">{fmtInt(counts[k])}</span>
        </li>
      {/each}
    </ul>
  </div>

  <div class="relative h-[min(68dvh,720px)] min-h-[360px] overflow-hidden rounded-2xl border border-hairline bg-bg">
    <div bind:this={mapEl} class="map-card absolute inset-0" data-basemap="dark"></div>
    {#if map}<VectorBaseLayer {map} variant="dark" />{/if}
    <canvas bind:this={canvas} class="pointer-events-none absolute inset-0 z-[450]"></canvas>

    <div class="pointer-events-none absolute left-3 top-3 z-[500] flex flex-col gap-2">
      <div class="rounded-xl border border-hairline bg-surface/90 px-3 py-2 shadow-[var(--shadow-float)] [:root:not([data-lite])_&]:backdrop-blur">
        <p class="text-[22px] font-bold leading-none text-text tabular-nums">{clockFromSecs(t)}</p>
        <p class="mt-1 text-[12px] text-text-mute">{fmtInt(shownCount)} w ruchu{loadingHour !== null ? " · wczytuję…" : ""}</p>
      </div>
    </div>

    {#if !hasTracks}
      <div class="absolute inset-0 z-[500] grid place-items-center bg-bg/70 p-6 text-center">
        <p class="max-w-sm text-[14px] text-text">
          Dla tego dnia nie ma zapisanych pozycji. Ślady GPS trzymamy przez 90 dni, a nagrywamy od uruchomienia archiwum.
        </p>
      </div>
    {:else if failedHours.includes(Math.floor(t / 3600))}
      {@const fh = Math.floor(t / 3600)}
      <div class="absolute inset-x-3 bottom-12 z-[500] rounded-xl border border-late/30 bg-surface/95 px-3 py-2 text-[13px] text-text">
        Nie udało się wczytać pozycji z godziny {String(fh).padStart(2, "0")}:00.
        <button type="button" class="ml-1 font-semibold text-primary" onclick={() => (markFailed(fh, false), ensureHour(fh))}>Ponów</button>
      </div>
    {/if}

    {#if selectedPoint}
      <div class="absolute right-3 top-3 z-[500] w-64 rounded-xl border border-hairline bg-surface/95 p-3 shadow-[var(--shadow-float)] [:root:not([data-lite])_&]:backdrop-blur">
        <div class="flex items-start gap-2">
          <LineBadge line={selectedPoint.line} operator={brand.operator} city={brand.lineCity} />
          <div class="min-w-0 flex-1">
            <p class="text-[15px] font-bold text-text">{limited ? `Kurs linii ${selectedPoint.line}` : `#${selectedPoint.label ?? selectedPoint.side}`}</p>
            {#if selectedPoint.dir}<p class="truncate text-[12.5px] text-text-mute">→ {selectedPoint.dir}</p>{/if}
          </div>
          <button type="button" aria-label="Zamknij" class="text-text-faint hover:text-text" onclick={() => (selected = null)}>✕</button>
        </div>
        <dl class="mt-2 grid grid-cols-2 gap-y-1 text-[12.5px]">
          {#if selectedPoint.brigade}<dt class="text-text-mute">Brygada</dt><dd class="text-right text-text">{selectedPoint.brigade}</dd>{/if}
          {#if limited}
            <dt class="text-text-mute">Przewoźnik</dt><dd class="truncate text-right text-text">{brand.name}</dd>
          {:else if operatorOf.get(selectedPoint.side)}
            <dt class="text-text-mute">Przewoźnik</dt><dd class="truncate text-right text-text">{operatorOf.get(selectedPoint.side)}</dd>
          {/if}
          <dt class="text-text-mute">Opóźnienie</dt>
          <dd class="text-right font-semibold" style:color={REPLAY_COLOR[replayDelayClass(selectedPoint.delay)]}>
            {selectedPoint.delay === null ? "–" : fmtDelay(selectedPoint.delay)}
          </dd>
        </dl>
        {#if limited}
          <p class="mt-2 text-[11.5px] leading-snug text-text-faint">KB nie podaje numerów wozów: kropka to kurs, nie pojazd.</p>
        {:else}
          <button type="button" class="{LINK} mt-1 w-full" onclick={() => onOpenVehicle(selectedPoint!.side)}>Przejazdy tego wozu</button>
        {/if}
      </div>
    {/if}
  </div>

  <div class="rounded-2xl border border-hairline bg-surface p-3">
    <div class="flex items-center gap-3">
      <button
        type="button"
        onclick={togglePlay}
        aria-label={playing ? "Pauza" : "Odtwarzaj"}
        disabled={!hasTracks}
        class="tap grid h-11 w-11 shrink-0 place-items-center rounded-full bg-brand text-on-brand transition-colors hover:bg-brand-hi disabled:opacity-40"
      >
        <Icon icon={playing ? PauseIcon : PlayIcon} weight="fill" size={18} />
      </button>
      <div class="relative min-w-0 flex-1">
        <svg viewBox="0 0 1000 40" preserveAspectRatio="none" class="pointer-events-none absolute inset-x-0 top-0 h-6 w-full" aria-hidden="true">
          <path d={spark} fill="var(--color-primary)" fill-opacity="0.18" />
        </svg>
        <input
          type="range"
          min="0"
          max={maxT}
          step="1"
          bind:value={t}
          oninput={() => ((playing = false), (touched = true))}
          aria-label="Czas odtwarzania"
          aria-valuetext={clockFromSecs(t)}
          class="relative mt-3 w-full accent-[var(--color-primary)]"
        />
        <div class="flex justify-between text-[11px] text-text-faint tabular-nums" aria-hidden="true">
          {#each [0, 3, 6, 9, 12, 15, 18, 21, 24] as h (h)}<span>{String(h % 24).padStart(2, "0")}</span>{/each}
        </div>
      </div>
      <div class="flex shrink-0 gap-0.5 rounded-full bg-tint/5 p-1" role="radiogroup" aria-label="Prędkość">
        {#each SPEEDS as s (s)}
          <button
            type="button"
            role="radio"
            aria-checked={speed === s}
            onclick={() => (speed = s)}
            class="min-h-8 rounded-full px-2.5 text-[12.5px] font-semibold tabular-nums transition-colors {speed === s ? 'bg-surface-3 text-text' : 'text-text-mute hover:text-text'}"
          >
            {s}×
          </button>
        {/each}
      </div>
    </div>
    <p class="mt-2 text-[12px] text-text-faint">
      Spacja: odtwarzanie / pauza. Kliknij kropkę lub wybierz ją z listy nad mapą, aby zobaczyć wóz i jego ślad z ostatnich 30 minut. Pozycje zapisujemy co ok. 30 s, między nimi kropka jedzie w linii prostej.
    </p>
  </div>
</div>
