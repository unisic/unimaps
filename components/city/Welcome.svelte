<script lang="ts">
  import { onMount, tick } from "svelte";

  import CityCard from "@/components/city/CityCard.svelte";
  import Icon from "@/components/Icon.svelte";
  import { CaretLeftIcon, CheckIcon, DownloadSimpleIcon, GpsFixIcon } from "@/components/icon-paths";
  import { THEME_OPTIONS } from "@/components/topbar";
  import SwitchRow from "@/components/ui/SwitchRow.svelte";
  import { newsPushOn, switchNewsPush } from "@/lib/client/alerts";
  import { hasOwnNews } from "@/lib/client/announcements";
  import { announcer, setAnnouncer } from "@/lib/client/announcer";
  import { CITY, cityAt, PAGE_CITIES, type City } from "@/lib/client/city";
  import { TRAM_STOP_COLOR } from "@/lib/client/format";
  import { install, IOS_INSTALL_HINT, promptInstall } from "@/lib/client/install";
  import { PALETTE, type Palette } from "@/lib/client/mapStyle";
  import { prefersReducedMotion } from "@/lib/client/motion";
  import { NATIVE } from "@/lib/client/native";
  import { setSmoothMotion, smoothMotion } from "@/lib/client/smoothMotion";
  import { setThemePref, themePref, type ThemePref } from "@/lib/client/theme";
  import { bezierTimeAt, ride, track, type Pt } from "@/lib/client/welcomeScene";
  import { agencyStyle } from "@/lib/shared/cities";

  /** The first visit, in three steps over a small transit scene (each page city's lines run out of the logo, their
   *  buses ride them): the city, the theme, the map's switches. It arrives from the boot splash (the logo glides up
   *  from the splash's spot) and leaves into it. The city warms the map's chunk and first request (`onWarm`) but is
   *  chosen (`onChoose`, MapShell mounts the map under this screen) only at the end, so the way back stays open;
   *  `onGone` once the exit has played. */
  let {
    onWarm,
    onChoose,
    onGone,
  }: { onWarm: (city: City) => void; onChoose: (city: City) => void; onGone: () => void } = $props();

  /* WAAPI takes no var(): --ease-spring and --ease-out-soft written out */
  const SPRING = "cubic-bezier(0.32, 0.72, 0, 1)";
  const OUT = "cubic-bezier(0.22, 1, 0.36, 1)";
  /** the lines' draw: quick off the logo, a long settle at the far end */
  const DRAW: [number, number, number, number] = [0.3, 0.7, 0.4, 1];
  const DRAW_MS = 1300;
  const STEPS = 3;

  /* the registry's colour, absent = slate (as CITY's zbiorkom entries) */
  const tint = (c: City) => CITY[c].color ?? "#475569";

  /* px around the hub, y down; no two lines cross, every far end is past the scene's fade */
  const LINES: { city: City; color: string; label: string; pts: Pt[] }[] = [
    { city: "bb", color: "var(--color-kb)", label: "7", pts: [[0, 0], [-120, 0], [-200, -80], [-520, -80]] },
    { city: "gzm", color: tint("gzm"), label: "154", pts: [[0, 0], [-90, -90], [-90, -200], [-400, -510]] },
    { city: "gzm", color: TRAM_STOP_COLOR, label: "6", pts: [[0, 0], [0, -130], [60, -190], [60, -520]] },
    {
      city: "rybnik",
      color: agencyStyle("rybnik", "JASTRZEBIE")?.color ?? tint("rybnik"),
      label: "11",
      pts: [[0, 0], [100, -100], [220, -100], [520, -400]],
    },
    { city: "rybnik", color: tint("rybnik"), label: "3", pts: [[0, 0], [140, 0], [200, -60], [540, -60]] },
    { city: "bb", color: "var(--color-mzk)", label: "27", pts: [[0, 0], [-50, 50], [-540, 50]] },
    { city: "gzm", color: tint("gzm"), label: "820", pts: [[0, 0], [50, 50], [540, 50]] },
  ];
  const SCENE = LINES.map((l, i) => {
    const t = track(l.pts, 18, 70);
    // one bus each way, out of phase, so the scene is busy from its first frame
    const runs = [false, true].map((inbound, k) => {
      const r = ride(t, 65, 1.4, inbound);
      return { ...r, begin: `-${(((i * 0.37 + k * 0.5) % 1) * r.dur).toFixed(2)}s` };
    });
    return { ...l, t, runs, w: Math.max(24, 10 + 6.8 * l.label.length), rest: t.stops.at(0) };
  });

  /* the theme previews: the basemap's own palette, the app's surface (app/globals.css --color-surface per theme) */
  const MOCK: Record<"kb" | "dark", { p: Palette; surface: string }> = {
    kb: { p: PALETTE.kb, surface: "#ffffff" },
    dark: { p: PALETTE.dark, surface: "#17161f" },
  };
  const uid = $props.id();

  /* reduced motion: no glide, draw, ride or slide; one bus stands at each line's first stop, steps swap at once */
  const still = prefersReducedMotion();

  let root: HTMLElement;
  let bg: HTMLDivElement;
  let scene: HTMLDivElement;
  let svg: SVGSVGElement;
  let pills: SVGGElement;
  let ping: HTMLDivElement;
  let logo: HTMLImageElement;

  let step = $state(1);
  let city = $state<City | null>(null);
  /** the city a pointer or focus is on in the first step: its lines stay lit, the others dim */
  let hot = $state<City | null>(null);
  let leaving = $state(false);
  /** a step change in flight: taps wait for it */
  let busy = false;
  let enter: Animation[] = [];

  const lit = $derived(step > 1 ? city : hot);
  const dim = (c: City) => (lit && lit !== c ? 0.15 : 1);

  /** the pieces that come and go: a step's own [data-in] and, with `shared`, those outside every step */
  function pieces(n: number, shared: boolean): HTMLElement[] {
    return [...root.querySelectorAll<HTMLElement>("[data-in]")].filter((el) => {
      const s = el.closest<HTMLElement>("[data-step]")?.dataset.step;
      return s === undefined ? shared : s === String(n);
    });
  }

  function rise(els: HTMLElement[], base: number, dx = 0): void {
    els.forEach((el, i) => {
      const word = el.dataset.in === "word";
      const from = dx ? `translateX(${dx}px)` : word ? "translateY(14px)" : "translateY(16px) scale(0.98)";
      enter.push(
        el.animate(
          word
            ? [
                { opacity: 0, transform: from, filter: "blur(8px)" },
                { opacity: 1, transform: "none", filter: "none" },
              ]
            : [{ opacity: 0, transform: from }, { opacity: 1, transform: "none" }],
          { duration: word ? 640 : 520, delay: base + (dx ? 40 : 70) * i, easing: SPRING, fill: "backwards" },
        ),
      );
    });
  }

  /** the transform that puts the logo where the boot splash draws it: centred, 50 px above the middle, 56 px */
  function atSplash(): string {
    const b = logo.getBoundingClientRect();
    const dx = innerWidth / 2 - (b.left + b.width / 2);
    const dy = innerHeight / 2 - 50 - (b.top + b.height / 2);
    return `translate(${dx}px, ${dy}px) scale(${56 / 72})`;
  }

  onMount(() => {
    if (still) return;
    const add = (el: Element, k: Keyframe[], o: KeyframeAnimationOptions) =>
      enter.push(el.animate(k, { fill: "backwards", ...o }));

    add(logo, [{ transform: atSplash() }, { transform: "none" }], { duration: 750, easing: SPRING });
    add(ping, [{ opacity: 0.5, transform: "none" }, { opacity: 0, transform: "scale(2.6)" }], {
      duration: 1100,
      delay: 350,
      easing: OUT,
      fill: "none",
    });

    svg.querySelectorAll("g[data-line]").forEach((g, i) => {
      const delay = 300 + 70 * i;
      const line = SCENE[i];
      const path = g.querySelector("path");
      if (path) {
        add(path, [{ strokeDasharray: "1 2", strokeDashoffset: 1 }, { strokeDasharray: "1 2", strokeDashoffset: 0 }], {
          duration: DRAW_MS,
          delay,
          easing: `cubic-bezier(${DRAW.join(", ")})`,
        });
      }
      // each stop pops as the drawn line reaches it
      g.querySelectorAll("circle").forEach((c, j) => {
        const f = line.t.stops[j].at / line.t.len;
        add(c, [{ opacity: 0, transform: "scale(0.6)" }, { opacity: 1, transform: "none" }], {
          duration: 320,
          delay: delay + DRAW_MS * bezierTimeAt(...DRAW, f),
          easing: SPRING,
        });
      });
    });

    rise(pieces(1, true), 380);
    add(pills, [{ opacity: 0 }, { opacity: 1 }], { duration: 600, delay: 1100, easing: OUT });

    return () => enter.forEach((a) => a.cancel());
  });

  /** To another step: the shown one slides out the way the user goes (quick), the next slides in after it, word by
   *  word and row by row; the steps share one grid cell, so the scene above never moves. Focus goes to its title. */
  async function go(next: number): Promise<void> {
    if (busy || leaving || next === step) return;
    busy = true;
    for (const a of enter) a.finish();
    enter = [];
    const d = next > step ? 1 : -1;
    if (!still) {
      const out = pieces(step, false).map((el) =>
        el.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateX(${-20 * d}px)` }], {
          duration: 160,
          easing: OUT,
          fill: "forwards",
        }),
      );
      await Promise.allSettled(out.map((a) => a.finished));
      step = next;
      await tick();
      out.forEach((a) => a.cancel());
      rise(pieces(next, false), 0, 28 * d);
    } else {
      step = next;
      await tick();
    }
    root.querySelector<HTMLElement>(`[data-step="${next}"] h1`)?.focus({ preventScroll: true });
    busy = false;
    if (want !== step) void go(want);
  }

  /* each step past the first has a history entry of its own, so Android's back steps back; `want` is the step
     history is on (a back pressed mid-change runs once that change ends) */
  const atStep = (): number => (history.state as { welcome?: number } | null)?.welcome ?? 1;
  if (atStep() > 1) history.replaceState(null, "");
  let want = 1;

  function forward(next: number): void {
    if (busy || leaving) return;
    want = next;
    history.pushState({ welcome: next }, "");
    void go(next);
  }

  function back(): void {
    if (atStep() === step) history.back();
    else void go(step - 1);
  }

  function onPop(): void {
    if (leaving) return;
    want = atStep();
    void go(want);
  }

  /** drops this screen's entries before the map mounts: its URL sync counts only its own */
  function unwind(): Promise<void> {
    const n = atStep() - 1;
    if (n <= 0) return Promise.resolve();
    return new Promise((done) => {
      const end = () => {
        clearTimeout(t);
        removeEventListener("popstate", end);
        done();
      };
      const t = setTimeout(end, 400);
      addEventListener("popstate", end);
      history.go(-n);
    });
  }

  function pickCity(c: City): void {
    if (busy || leaving) return;
    if (city !== c) push = newsPushOn(c);
    city = c;
    onWarm(c);
    forward(2);
  }

  /** The end: the map mounts under this screen at once, then the page folds away. The rows drop, the lines (the
   *  chosen city's still lit) gather into the logo and the logo returns to the splash's spot as the screen fades,
   *  so the splash or the map underneath is what stays. */
  async function finish(): Promise<void> {
    if (busy || leaving || !city) return;
    const c = city;
    leaving = true;
    for (const a of enter) a.finish();
    await unwind();
    onChoose(c);
    if (still) return onGone();

    const out: Animation[] = [];
    const fold = (el: Element, k: Keyframe[], o: KeyframeAnimationOptions) =>
      out.push(el.animate(k, { fill: "forwards", ...o }));
    pieces(step, true).forEach((el, i) =>
      fold(el, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(8px)" }], {
        duration: 200,
        delay: 20 * i,
        easing: OUT,
      }),
    );
    fold(scene, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(0.6)" }], {
      duration: 420,
      delay: 60,
      easing: SPRING,
    });
    fold(logo, [{ transform: "none" }, { transform: atSplash() }], { duration: 520, easing: SPRING });
    fold(logo, [{ opacity: 1 }, { opacity: 0 }], { duration: 180, delay: 460, easing: OUT });
    fold(bg, [{ opacity: 1 }, { opacity: 0 }], { duration: 260, delay: 280, easing: OUT });
    void Promise.allSettled(out.map((a) => a.finished)).then(onGone);
  }

  /* "Znajdź moje miasto": one coarse fix, asked for by the tap (never on load), picks the city */
  let detect = $state<"idle" | "locating" | "none" | "failed">("idle");
  function detectCity(): void {
    if (!navigator.geolocation) return void (detect = "failed");
    detect = "locating";
    navigator.geolocation.getCurrentPosition(
      (p) => {
        if (leaving || step !== 1) return void (detect = "idle");
        const c = cityAt(p.coords.latitude, p.coords.longitude);
        detect = c ? "idle" : "none";
        if (c) pickCity(c);
      },
      () => {
        if (!leaving) detect = "failed";
      },
      { maximumAge: 600_000, timeout: 10_000 },
    );
  }

  /** a theme grows from the card that picked it (setThemePref's circle) */
  function pickTheme(id: ThemePref, el: HTMLElement): void {
    if (themePref.current === id) return;
    const b = el.getBoundingClientRect();
    setThemePref(id, { x: b.left + b.width / 2, y: b.top + b.height / 2 });
  }

  /* the server pushes news for bb and the cities with `news` only; a browser without the Push API (a Safari tab on
     iPhone) and the native app never get the switch */
  const canPush = !NATIVE && typeof window !== "undefined" && "PushManager" in window;
  let push = $state(false);
  let pushBusy = $state(false);
  let pushHint = $state<string | null>(null);
  async function togglePush(): Promise<void> {
    if (pushBusy || !city) return;
    pushBusy = true;
    const prev = push;
    push = !prev;
    pushHint = null;
    try {
      pushHint = await switchNewsPush(city, push);
      if (pushHint) push = prev;
    } finally {
      pushBusy = false;
    }
  }

  /* a grouped list's row: its card's corners for the press tint (SettingsView's) */
  const ROW = "tap-row flex w-full items-center gap-3 rounded-[inherit] px-[14px] py-3 text-left active:bg-tint/8";
  const SWITCH = "rounded-[inherit] px-[14px] py-3 active:bg-tint/8";
  const CTA =
    "tap flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand px-4 text-[15px] font-semibold text-on-brand hover:bg-brand-hi";
  const GLASS = "tap glass h-10 rounded-full text-text shadow-[var(--shadow-float)] ring-1 ring-hairline ring-inset";
</script>

{#snippet title(words: string[], sub: string)}
  <div class="text-center">
    <h1 tabindex="-1" class="text-[28px] leading-[1.15] font-semibold tracking-[-0.02em] text-text outline-none">
      {#each words as w, i (i)}<span data-in="word" class="inline-block">{w}</span>{i < words.length - 1 ? " " : ""}{/each}
    </h1>
    <p data-in class="mt-2 text-[15px] text-text-mute">{sub}</p>
  </div>
{/snippet}

<!-- a phone in one theme: the basemap's ground, a park, water, blocks and streets, a route with its stops and a bus,
     the search pill and a sheet in the app's surface -->
{#snippet mock(kind: "kb" | "dark")}
  {@const { p, surface } = MOCK[kind]}
  <rect width="90" height="120" fill={p.ground} />
  <rect x="52" y="24" width="32" height="22" rx="4" fill={p.park} />
  <path d="M-2 60 C16 52 26 70 44 64 S70 58 92 66 V80 C70 72 60 84 42 78 S14 70 -2 76 Z" fill={p.water} />
  <rect x="6" y="28" width="16" height="11" rx="1.5" fill={p.building} />
  <rect x="6" y="44" width="11" height="9" rx="1.5" fill={p.building} />
  <rect x="38" y="26" width="10" height="13" rx="1.5" fill={p.building} />
  <g fill="none" stroke-linecap="round">
    <path d="M-4 42 H94 M30 -4 V124 M62 -4 L74 124" stroke={p.casingPrimary} stroke-width="7" />
    <path d="M-4 42 H94 M30 -4 V124 M62 -4 L74 124" stroke={p.primary[1]} stroke-width="5" />
    <path d="M30 104 V42 H62 L66 12" stroke="var(--color-brand)" stroke-width="3" stroke-linejoin="round" />
  </g>
  {#each [[30, 74], [30, 42], [62, 42], [65, 20]] as [x, y] (`${x},${y}`)}
    <circle cx={x} cy={y} r="2.6" fill={surface} stroke="var(--color-brand)" stroke-width="1.5" />
  {/each}
  <rect x="23" y="52" width="14" height="8" rx="4" fill="var(--color-brand)" stroke="#fff" stroke-width="1" />
  <rect x="7" y="7" width="76" height="13" rx="6.5" fill={surface} />
  <rect x="14" y="12" width="30" height="3" rx="1.5" fill={p.t3} opacity="0.7" />
  <path d="M0 94 Q0 86 8 86 H82 Q90 86 90 94 V120 H0 Z" fill={surface} />
  <rect x="38" y="89" width="14" height="2" rx="1" fill={p.t3} opacity="0.5" />
  <rect x="8" y="96" width="36" height="4" rx="2" fill={p.t1} />
  <rect x="8" y="104" width="54" height="3" rx="1.5" fill={p.t3} />
  <rect x="8" y="111" width="42" height="3" rx="1.5" fill={p.t3} />
{/snippet}

<svelte:window onpopstate={onPop} />

<main
  bind:this={root}
  inert={leaving}
  class="fixed inset-0 z-[2000] flex flex-col overflow-x-hidden overflow-y-auto overscroll-contain {still ? 'animate-fade' : ''}"
>
  <div bind:this={bg} class="pointer-events-none fixed inset-0 bg-bg"></div>

  <div class="pointer-events-none relative min-h-[min(200px,22svh)] flex-1">
    <div
      bind:this={scene}
      aria-hidden="true"
      class="absolute inset-0 origin-[50%_66%] overflow-hidden [mask-image:radial-gradient(circle_460px_at_50%_66%,#000_45%,transparent)]"
    >
      <svg bind:this={svg} class="absolute top-[66%] left-1/2 overflow-visible" width="1" height="1">
        {#each SCENE as l, i (i)}
          <g data-line class="transition-opacity duration-300 ease-out-soft" style:opacity={dim(l.city)}>
            <path
              d={l.t.d}
              pathLength="1"
              fill="none"
              stroke-width="6"
              stroke-linecap="round"
              stroke-linejoin="round"
              style:stroke={l.color}
            />
            {#each l.t.stops as s, j (j)}
              <circle
                cx={s.x}
                cy={s.y}
                r="5.5"
                stroke-width="3"
                class="origin-center fill-bg [transform-box:fill-box]"
                style:stroke={l.color}
              />
            {/each}
          </g>
        {/each}
        <g bind:this={pills}>
          {#each SCENE as l, i (i)}
            {#each still ? l.runs.slice(0, 1) : l.runs as r, k (k)}
              <g
                class="transition-opacity duration-300 ease-out-soft"
                style:opacity={dim(l.city)}
                transform={still && l.rest ? `translate(${l.rest.x} ${l.rest.y})` : undefined}
              >
                <rect x={-l.w / 2} y="-9" width={l.w} height="18" rx="9" stroke-width="1.5" class="stroke-white" style:fill={l.color} />
                <text text-anchor="middle" dominant-baseline="central" class="fill-white text-[11px] font-[650]">{l.label}</text>
                {#if !still}
                  <animateMotion
                    path={l.t.d}
                    dur="{r.dur}s"
                    begin={r.begin}
                    repeatCount="indefinite"
                    calcMode="spline"
                    keyPoints={r.keyPoints}
                    keyTimes={r.keyTimes}
                    keySplines={r.keySplines}
                  />
                {/if}
              </g>
            {/each}
          {/each}
        </g>
      </svg>
    </div>
    <div class="absolute top-[66%] left-1/2">
      <div bind:this={ping} class="absolute -top-9 -left-9 size-18 rounded-[19px] border-2 border-brand opacity-0"></div>
      <img
        bind:this={logo}
        src="/favicon.svg"
        alt="Unimaps"
        class="absolute -top-9 -left-9 size-18 max-w-none rounded-[19px] shadow-[var(--shadow-float)]"
        draggable="false"
      />
    </div>
  </div>

  {#if step > 1}
    <div class="pointer-events-none fixed inset-x-0 top-0 flex justify-between px-3 pt-[max(12px,env(safe-area-inset-top,0px))]">
      <button
        data-in
        type="button"
        onclick={back}
        aria-label="Wstecz"
        class="{GLASS} pointer-events-auto grid w-10 animate-fade place-items-center text-[18px]"
      >
        <Icon icon={CaretLeftIcon} />
      </button>
      {#if step < STEPS}
        <button data-in type="button" onclick={() => void finish()} class="{GLASS} pointer-events-auto animate-fade px-4 text-[14px] font-medium">
          Pomiń
        </button>
      {/if}
    </div>
  {/if}

  <div class="relative mx-auto flex w-full max-w-md flex-col gap-5 px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]">
    <div data-in class="flex justify-center gap-1.5" aria-hidden="true">
      {#each { length: STEPS }, n}
        <span class="h-1 w-7 overflow-hidden rounded-full bg-tint/15">
          <span
            class="block h-full origin-left rounded-full bg-brand transition-transform duration-500 ease-spring {n < step
              ? 'scale-x-100'
              : 'scale-x-0'}"
          ></span>
        </span>
      {/each}
    </div>
    <p class="sr-only" aria-live="polite">Krok {step} z {STEPS}</p>

    <!-- the steps share one grid cell: the tallest sets the height, so a step change never moves the scene -->
    <div class="grid">
      <section data-step="1" inert={step !== 1} class="col-start-1 row-start-1 flex flex-col gap-5 {step !== 1 ? 'invisible' : ''}">
        {@render title(["Wybierz", "miasto"], "Mapa pojazdów na żywo. Miasto zmienisz później w ustawieniach.")}
        <div class="flex flex-col gap-3">
          <button data-in type="button" onclick={detectCity} disabled={detect === "locating"} class="{CTA} disabled:opacity-60">
            {#if detect === "locating"}
              <span class="h-4 w-4 animate-spin rounded-full border-2 border-on-brand/30 border-t-on-brand" aria-hidden="true"></span>
              Szukam…
            {:else}
              <Icon icon={GpsFixIcon} class="text-[18px]" />
              Znajdź moje miasto
            {/if}
          </button>
          {#if detect === "none" || detect === "failed"}
            <p role="status" class="-mt-1 animate-fade text-center text-[13px] text-text-mute">
              {detect === "none"
                ? "W Twojej okolicy nie mamy jeszcze żadnego miasta. Wybierz z listy."
                : "Nie udało się ustalić lokalizacji. Wybierz miasto z listy."}
            </p>
          {/if}
          {#each PAGE_CITIES as c (c)}
            <div
              data-in
              role="presentation"
              onpointerenter={(e) => {
                if (e.pointerType === "mouse") hot = c;
              }}
              onpointerleave={() => (hot = null)}
              onfocusin={() => (hot = c)}
              onfocusout={() => (hot = null)}
              class="relative rounded-2xl ring-offset-2 ring-offset-bg transition-shadow duration-200 ease-out-soft {city === c
                ? 'ring-2 ring-brand'
                : ''}"
            >
              <CityCard id={c} big onClick={() => pickCity(c)} />
              <!-- a corner mark, not a trailing slot: a slot narrows the text and a wrapped name grows the grid under the scene -->
              {#if city === c}
                <span class="absolute -top-2 -right-2 grid size-5 animate-pop place-items-center rounded-full bg-brand text-on-brand ring-2 ring-bg">
                  <Icon icon={CheckIcon} class="text-[11px]" />
                </span>
              {/if}
            </div>
          {/each}
        </div>
      </section>

      <section data-step="2" inert={step !== 2} class="col-start-1 row-start-1 flex flex-col gap-5 {step !== 2 ? 'invisible' : ''}">
        {@render title(["Wybierz", "wygląd"], "Motyw aplikacji i mapy. Auto podąża za ustawieniem systemu.")}
        <div class="grid grid-cols-3 gap-3" role="group" aria-label="Motyw">
          {#each THEME_OPTIONS as o (o.id)}
            {@const on = themePref.current === o.id}
            <button
              data-in
              type="button"
              aria-pressed={on}
              onclick={(e) => pickTheme(o.id, e.currentTarget)}
              class="tap flex flex-col items-center gap-2"
            >
              <span
                class="relative block w-full overflow-hidden rounded-2xl ring-offset-2 ring-offset-bg transition-shadow duration-200 ease-out-soft {on
                  ? 'ring-2 ring-brand'
                  : 'ring-1 ring-hairline'}"
              >
                <svg viewBox="0 0 90 120" class="block h-auto w-full" aria-hidden="true">
                  {#if o.id === "system"}
                    <clipPath id="{uid}-auto"><path d="M90 0 V120 H0 Z" /></clipPath>
                    {@render mock("kb")}
                    <g clip-path="url(#{uid}-auto)">{@render mock("dark")}</g>
                  {:else}
                    {@render mock(o.id === "light" ? "kb" : "dark")}
                  {/if}
                </svg>
                {#if on}
                  <span class="absolute top-1.5 right-1.5 grid size-5 animate-pop place-items-center rounded-full bg-brand text-on-brand">
                    <Icon icon={CheckIcon} class="text-[11px]" />
                  </span>
                {/if}
              </span>
              <span class="text-[14px] {on ? 'font-semibold text-text' : 'text-text-mute'}">{o.label}</span>
            </button>
          {/each}
        </div>
        <button data-in type="button" onclick={() => forward(3)} class={CTA}>Dalej</button>
      </section>

      <section data-step="3" inert={step !== 3} class="col-start-1 row-start-1 flex flex-col gap-5 {step !== 3 ? 'invisible' : ''}">
        {@render title(["Ostatnie", "szczegóły"], "Wszystko zmienisz później w ustawieniach.")}
        <ul class="grouped">
          <li data-in>
            <SwitchRow
              checked={smoothMotion.current}
              onToggle={() => setSmoothMotion(!smoothMotion.current)}
              label="Płynny ruch pojazdów"
              hint="Szacuje pozycję autobusu między aktualizacjami"
              shape={SWITCH}
            />
          </li>
          {#if city === "gzm"}
            <li data-in>
              <SwitchRow
                checked={announcer.current}
                onToggle={() => setAnnouncer(!announcer.current)}
                label="Zapowiedzi przystanków"
                hint="Głosowo podaje następny przystanek w otwartym kursie"
                shape={SWITCH}
              />
            </li>
          {/if}
          {#if canPush && city && hasOwnNews(city)}
            <li data-in>
              <SwitchRow
                checked={push}
                onToggle={() => void togglePush()}
                label="Powiadamiaj o utrudnieniach"
                hint={pushHint ?? "Nowy komunikat, także przy zamkniętej aplikacji"}
                shape={SWITCH}
              />
            </li>
          {/if}
          {#if install.current === "prompt"}
            <li data-in>
              <button type="button" onclick={() => void promptInstall()} class={ROW}>
                <Icon icon={DownloadSimpleIcon} class="shrink-0 text-[18px] text-text-mute" />
                <span class="flex-1">Zainstaluj aplikację</span>
              </button>
            </li>
          {:else if install.current === "ios"}
            <li data-in class="flex items-start gap-3 px-[14px] py-3">
              <Icon icon={DownloadSimpleIcon} class="mt-0.5 shrink-0 text-[18px] text-text-mute" />
              <span class="flex flex-col gap-0.5">
                <span>Zainstaluj aplikację</span>
                <span class="text-[12px] leading-snug text-text-faint">{IOS_INSTALL_HINT}</span>
              </span>
            </li>
          {/if}
        </ul>
        <button data-in type="button" onclick={() => void finish()} class={CTA}>Przejdź do mapy</button>
      </section>
    </div>
  </div>
</main>
