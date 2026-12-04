<script module lang="ts">
  export interface Series {
    key: string;
    label: string;
    color: string;
    kind: "bar" | "line" | "area";
    /** one value per bucket; null = no data there */
    values: (number | null)[];
  }
</script>

<script lang="ts">
  import { AXIS, GRID, hourStep, niceCeil, TICK_TEXT } from "../brygady/charts";
  import { clockFromSecs } from "../brygady/common";

  /**
   * A day chart: `buckets` equal slots from 00:00 (24 = hours, 288 = 5 min), each series drawn as columns, a line
   * through the slot centres or a filled area. Hovering (or focusing and arrowing) a slot reads its values out.
   */
  let {
    buckets,
    series,
    height = 200,
    fmt = (v: number) => String(Math.round(v)),
    label,
  }: {
    buckets: number;
    series: Series[];
    height?: number;
    fmt?: (v: number) => string;
    /** the chart's accessible name */
    label: string;
  } = $props();

  let width = $state(0);
  let hover = $state<number | null>(null);

  const PAD = { l: 40, r: 8, t: 10, b: 22 };
  const slotSecs = $derived(86400 / buckets);
  const all = $derived(series.flatMap((s) => s.values.filter((v): v is number => v !== null)));
  const rawMax = $derived(Math.max(1, ...all));
  const rawMin = $derived(Math.min(0, ...all));
  const top = $derived(niceCeil(rawMax));
  const bottom = $derived(rawMin < 0 ? -niceCeil(-rawMin).max : 0);
  const innerW = $derived(Math.max(0, width - PAD.l - PAD.r));
  const innerH = $derived(height - PAD.t - PAD.b);
  const x = (i: number) => PAD.l + (i / buckets) * innerW;
  const y = (v: number) => PAD.t + ((top.max - v) / (top.max - bottom)) * innerH;
  const bw = $derived(innerW / buckets);
  const ticks = $derived.by(() => {
    const out: number[] = [];
    for (let v = bottom; v <= top.max + 1e-9; v += top.step) out.push(Math.round(v * 100) / 100);
    return out;
  });
  const hourTicks = $derived.by(() => {
    const step = hourStep(innerW / 24);
    const out: number[] = [];
    for (let h = 0; h <= 24; h += step) out.push(h);
    return out;
  });

  function linePath(values: (number | null)[]): string {
    let d = "";
    let pen = false;
    values.forEach((v, i) => {
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${(x(i) + bw / 2).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  }

  function areaPath(values: (number | null)[]): string {
    const base = y(Math.max(0, bottom));
    let d = "";
    let run: string[] = [];
    let start = 0;
    const flush = (end: number) => {
      if (run.length) d += `M${x(start).toFixed(1)},${base}${run.join("")}L${x(end).toFixed(1)},${base}Z`;
      run = [];
    };
    values.forEach((v, i) => {
      if (v === null) {
        flush(i);
        return;
      }
      if (!run.length) start = i;
      run.push(`L${x(i).toFixed(1)},${y(v).toFixed(1)}L${x(i + 1).toFixed(1)},${y(v).toFixed(1)}`);
    });
    flush(values.length);
    return d;
  }

  function onMove(e: PointerEvent) {
    const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
    const i = Math.floor(((e.clientX - rect.left - PAD.l) / innerW) * buckets);
    hover = i >= 0 && i < buckets ? i : null;
  }

  function onKey(e: KeyboardEvent) {
    const step = e.shiftKey ? Math.max(1, Math.round(buckets / 24)) : 1;
    if (e.key === "ArrowRight") hover = Math.min(buckets - 1, (hover ?? -1) + step);
    else if (e.key === "ArrowLeft") hover = Math.max(0, (hover ?? buckets) - step);
    else return;
    e.preventDefault();
  }

  const readout = $derived(
    hover === null
      ? null
      : {
          at: `${clockFromSecs(hover * slotSecs)}–${clockFromSecs((hover + 1) * slotSecs)}`,
          rows: series.map((s) => ({ s, v: s.values[hover!] ?? null })),
        },
  );
</script>

<div class="relative" bind:clientWidth={width}>
  {#if width > 0}
    <!-- a slider over the day's slots: arrows move the readout, Shift jumps an hour -->
    <svg
      {width}
      {height}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={buckets - 1}
      aria-valuenow={hover ?? 0}
      aria-valuetext={readout ? `${readout.at}: ${readout.rows.map((r) => `${r.s.label} ${r.v === null ? "brak" : fmt(r.v)}`).join(", ")}` : label}
      tabindex="0"
      class="block touch-pan-y outline-none focus-visible:rounded-lg focus-visible:ring-2 focus-visible:ring-primary/60"
      onpointermove={onMove}
      onpointerleave={() => (hover = null)}
      onkeydown={onKey}
      onblur={() => (hover = null)}
    >
      {#each ticks as t (t)}
        <line x1={PAD.l} x2={width - PAD.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? AXIS : GRID} />
        <text x={PAD.l - 6} y={y(t) + 4} text-anchor="end" font-size="11" fill={TICK_TEXT}>{fmt(t)}</text>
      {/each}
      {#each hourTicks as h (h)}
        <text x={x((h / 24) * buckets)} y={height - 6} text-anchor="middle" font-size="11" fill={TICK_TEXT}>{String(h % 24).padStart(2, "0")}</text>
      {/each}
      {#each series as s (s.key)}
        {#if s.kind === "bar"}
          {#each s.values as v, i (i)}
            {#if v !== null && v !== 0}
              <rect
                x={x(i) + Math.min(1, bw * 0.1)}
                width={Math.max(1, bw - Math.min(2, bw * 0.2))}
                y={Math.min(y(v), y(0))}
                height={Math.abs(y(v) - y(0))}
                rx={Math.min(3, bw / 3)}
                fill={s.color}
                opacity={hover === null || hover === i ? 1 : 0.55}
              />
            {/if}
          {/each}
        {:else if s.kind === "area"}
          <path d={areaPath(s.values)} fill={s.color} fill-opacity="0.35" stroke="none" />
          <path d={linePath(s.values)} fill="none" stroke={s.color} stroke-width="1.5" stroke-linejoin="round" />
        {:else}
          <path d={linePath(s.values)} fill="none" stroke={s.color} stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
        {/if}
      {/each}
      {#if hover !== null}
        <line x1={x(hover) + bw / 2} x2={x(hover) + bw / 2} y1={PAD.t} y2={PAD.t + innerH} stroke={AXIS} stroke-dasharray="3 3" />
      {/if}
    </svg>
  {:else}
    <div style:height="{height}px"></div>
  {/if}
  {#if readout}
    <div
      class="pointer-events-none absolute right-2 top-1 rounded-lg border border-hairline bg-surface-2/95 px-2.5 py-1.5 text-[12px] shadow-[var(--shadow-float)]"
      aria-live="polite"
    >
      <p class="font-semibold text-text tabular-nums">{readout.at}</p>
      {#each readout.rows as r (r.s.key)}
        <p class="flex items-center gap-1.5 text-text-mute">
          <span class="inline-block h-2 w-2 rounded-sm" style:background={r.s.color}></span>
          {r.s.label}: <span class="font-semibold text-text tabular-nums">{r.v === null ? "–" : fmt(r.v)}</span>
        </p>
      {/each}
    </div>
  {/if}
</div>
