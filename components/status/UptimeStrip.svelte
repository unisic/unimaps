<script lang="ts">
  import { LEVEL_FILL, addDays, backAfterKey, backAt, dayLevel, dayText, fmtDay } from "@/lib/client/statusDays";
  import type { DayTuple } from "@/lib/shared/status";

  /* One bar per Warsaw day, today last. One tab stop with slider semantics: the picked day's text is both the
     tooltip and the accessible value, so the bars themselves stay hidden from assistive tech. */
  let {
    days,
    n,
    from,
    label,
    thin = false,
    extra = () => [],
  }: {
    days: DayTuple[];
    /** bars shown, the newest */
    n: number;
    /** Warsaw date of days[0] */
    from: string;
    label: string;
    thin?: boolean;
    /** more tooltip lines for a "YYYY-MM-DD" day: its incidents */
    extra?: (day: string) => string[];
  } = $props();

  const shown = $derived(days.slice(-n));
  /** days back from today of the picked bar: kept when a resize changes how many bars there are */
  let back = $state(0);
  const pick = $derived(shown.length - 1 - Math.min(back, shown.length - 1));
  let open = $state(false);
  let el = $state<HTMLDivElement>();
  let width = $state(0);
  let tipWidth = $state(0);

  const day = $derived(addDays(from, days.length - shown.length + pick));
  const lines = $derived(shown.length ? [fmtDay(day, "short"), ...dayText(shown[pick]), ...extra(day)] : []);
  const GAP = 2;
  const MARK = "after:absolute after:inset-x-0 after:-bottom-1 after:h-0.5 after:rounded-full";
  const left = $derived.by(() => {
    const bar = (width - GAP * (shown.length - 1)) / shown.length;
    const cx = pick * (bar + GAP) + bar / 2;
    return Math.max(0, Math.min(width - tipWidth, cx - tipWidth / 2));
  });

  function pickAt(e: PointerEvent): void {
    const r = e.currentTarget instanceof HTMLElement ? e.currentTarget.getBoundingClientRect() : null;
    if (!r?.width) return;
    back = backAt(e.clientX - r.left, r.width, shown.length);
    open = true;
  }

  function onKey(e: KeyboardEvent): void {
    const next = backAfterKey(e.key, back, shown.length - 1);
    if (next == null) return;
    e.preventDefault();
    back = next;
    open = true;
  }
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === "Escape") open = false;
  }}
  onpointerdown={(e) => {
    if (open && !el?.contains(e.target as Node)) open = false;
  }}
/>

<div class="relative" bind:clientWidth={width}>
  <div
    bind:this={el}
    role="slider"
    tabindex="0"
    aria-label={label}
    aria-valuemin={1}
    aria-valuemax={shown.length}
    aria-valuenow={pick + 1}
    aria-valuetext={lines.join(", ")}
    class="grid touch-pan-y gap-0.5 rounded-[3px] pb-1 outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg {thin
      ? 'h-6'
      : 'h-8 sm:h-9'}"
    style:grid-template-columns="repeat({shown.length}, minmax(0, 1fr))"
    onpointerdown={pickAt}
    onpointermove={(e) => {
      if (e.pointerType === "mouse" || e.buttons) pickAt(e);
    }}
    onpointerleave={(e) => {
      if (e.pointerType === "mouse") open = !!el?.matches(":focus-visible");
    }}
    onfocus={() => (open = true)}
    onblur={() => (open = false)}
    onkeydown={onKey}
  >
    {#each shown as d, i (i)}
      <!-- the mark under a bar: today's always, the picked one's while its tooltip shows -->
      <span
        aria-hidden="true"
        class="relative rounded-[1px] {LEVEL_FILL[dayLevel(d)]} {open && i === pick
          ? `${MARK} after:bg-text`
          : i === shown.length - 1
            ? `${MARK} after:bg-text-faint`
            : ''}"
      ></span>
    {/each}
  </div>
  <div
    aria-hidden="true"
    bind:clientWidth={tipWidth}
    class="pointer-events-none absolute bottom-full z-10 mb-2 w-max max-w-[min(17rem,100%)] rounded-lg border border-hairline bg-surface-2 px-2.5 py-1.5 text-[12px] leading-snug text-text shadow-[var(--shadow-float)] transition-opacity duration-120 ease-out-soft {open
      ? 'opacity-100'
      : 'opacity-0'}"
    style:left="{left}px"
  >
    {#each lines as line, i (i)}
      <p class={i ? "text-text-mute" : "font-medium"}>{line}</p>
    {/each}
  </div>
</div>
