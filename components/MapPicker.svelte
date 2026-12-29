<script lang="ts">
  import { pluralPl } from "@/components/brygady/common";
  import Icon from "@/components/Icon.svelte";
  import { XIcon } from "@/components/icon-paths";
  import RequestStopTag from "@/components/ui/RequestStopTag.svelte";
  import StopGlyph from "@/components/ui/StopGlyph.svelte";
  import type { MapPick } from "@/lib/client/canvasHit";
  import { CITY, cityOfId } from "@/lib/client/city";
  import { compassPl, delayClass, delayTxt, displayStopName, vehColor } from "@/lib/client/format";

  /** The markers under one tap on the map (`setCanvasPickHandler`): vehicles first, top-most first, then the stops
   *  and stations, nearest first. Close markers overlap, so the rider names the one meant instead of aiming between
   *  them. A vehicle row's colour is the map's, `vehColor`; a stop row's glyph is its map marker. */
  let { picks, onPick, onClose }: { picks: MapPick[]; onPick: (p: MapPick) => void; onClose: () => void } = $props();

  /** "a", "a i b", "a, b i c" */
  const listPl = (parts: string[], conj: string) =>
    parts.length < 2 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} ${conj} ${parts[parts.length - 1]}`;

  const head = $derived.by(() => {
    let veh = 0;
    let stops = 0;
    let rail = 0;
    for (const p of picks) {
      if (p.kind === "vehicle") veh++;
      else if (p.s.rail) rail++;
      else stops++;
    }
    const kinds: [number, string, string, string, string][] = [
      [veh, "pojazd", "pojazd", "pojazdy", "pojazdów"],
      [stops, "przystanek", "przystanek", "przystanki", "przystanków"],
      [rail, "stację", "stacja", "stacje", "stacji"],
    ];
    const present = kinds.filter((k) => k[0] > 0);
    return {
      title: `Wybierz ${listPl(
        present.map((k) => k[1]),
        "lub",
      )}`,
      sub: `${listPl(
        present.map(([n, , one, few, many]) => `${n} ${pluralPl(n, one, few, many)}`),
        "i",
      )} w tym miejscu`,
    };
  });

  /* the poles of one name on both sides of a road: the way their buses leave tells them apart */
  const repeated = $derived.by(() => {
    const seen = new Set<string>();
    const twice = new Set<string>();
    for (const p of picks) {
      if (p.kind !== "stop") continue;
      if (seen.has(p.s.name)) twice.add(p.s.name);
      seen.add(p.s.name);
    }
    return twice;
  });

  const uid = $props.id();
  let dialog: HTMLDialogElement | undefined = $state();
  /* the close event is queued as a task: one landing after unmount must not clear a newer pick */
  let gone = false;

  $effect(() => {
    const d = dialog;
    if (!d) return;
    if (!d.open) d.showModal();
    return () => {
      gone = true;
      if (d.open) d.close();
    };
  });

  function onKey(e: KeyboardEvent) {
    if (e.key !== "Escape") return;
    // claimed: BottomSheet's window listener skips a prevented key, so the sheet under the picker stays open
    e.preventDefault();
    e.stopPropagation();
    dialog?.close();
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="{uid}-title"
  onclose={() => {
    if (!gone) onClose();
  }}
  onclick={(e) => {
    if (e.target === dialog) dialog.close();
  }}
  onkeydown={onKey}
  class="mx-auto mb-0 mt-auto w-full max-w-[560px] rounded-t-[28px] bg-surface p-0 pb-[env(safe-area-inset-bottom,0px)] text-text shadow-[var(--shadow-float)] backdrop:bg-black/50 motion-safe:animate-rise md:mb-auto md:max-w-[400px] md:rounded-[20px] md:pb-0"
>
  <span aria-hidden="true" class="mx-auto mt-2 block h-1 w-8 rounded-full bg-tint/20 md:hidden"></span>
  <div class="flex items-center gap-3 px-4 pb-3 pt-2 md:pt-4">
    <div class="min-w-0 flex-1">
      <h2 id="{uid}-title" class="text-[17px] font-[650] text-text">{head.title}</h2>
      <p class="text-[12.5px] text-text-mute">{head.sub}</p>
    </div>
    <button
      type="button"
      aria-label="Zamknij"
      onclick={() => dialog?.close()}
      class="tap grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface-2 text-text-mute hover:text-text"
    >
      <Icon icon={XIcon} size={16} />
    </button>
  </div>
  <ul class="grouped kb-scroll mx-3 mb-3 max-h-[70dvh] overflow-y-auto overscroll-contain">
    {#each picks as p (p.kind === "vehicle" ? `v:${p.v.id}` : `s:${p.s.id}`)}
      {#if p.kind === "stop"}
        {@const s = p.s}
        {@const way = repeated.has(s.name) ? compassPl(s.dirs) : null}
        <li>
          <button
            type="button"
            onclick={() => onPick(p)}
            class="tap-row flex min-h-15 w-full items-center gap-3 rounded-[inherit] px-3 py-2 text-left hover:bg-tint/5 active:bg-tint/8"
          >
            <StopGlyph stop={s} class="h-8 w-11" />
            <span class="min-w-0 flex-1">
              <span class="flex min-w-0 items-baseline gap-1.5">
                <span class="truncate text-[15px] font-[560] text-text">{displayStopName(s.name)}</span>
                {#if s.symbol}<span class="shrink-0 text-[12.5px] tabular-nums text-text-faint">{s.symbol}</span>{/if}
              </span>
              <span class="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12.5px] text-text-mute">
                <span class="truncate">{s.rail ? "Stacja kolejowa" : s.isStation ? "Dworzec" : "Przystanek"}{way ? ` · kier. ${way}` : ""}</span>
                {#if s.onRequest}<span aria-hidden="true">·</span><RequestStopTag label />{/if}
              </span>
            </span>
          </button>
        </li>
      {:else}
        {@const v = p.v}
        {@const state = v.not_started
          ? { tone: "text-late", text: "czeka na odjazd" }
          : v.scheduled
            ? { tone: "text-text-mute", text: "z rozkładu" }
            : v.delay != null
              ? { tone: delayClass(v.delay), text: delayTxt(v.delay) }
              : null}
        {@const who = [v.side_number && `${CITY[cityOfId(v.id)].rail ? "" : "#"}${v.side_number}`, v.model]
          .filter(Boolean)
          .join(" · ")}
        <li>
          <button
            type="button"
            onclick={() => onPick(p)}
            class="tap-row flex min-h-15 w-full items-center gap-3 rounded-[inherit] px-3 py-2 text-left hover:bg-tint/5 active:bg-tint/8"
          >
            <span
              class="flex h-8 min-w-11 shrink-0 items-center justify-center whitespace-nowrap rounded-lg px-2 text-[15px] font-semibold tabular-nums tracking-tight text-white"
              style:background={vehColor(v)}
            >
              {v.line || "?"}
            </span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[15px] font-[560] text-text">
                {v.headsign ? displayStopName(v.headsign) : `Linia ${v.line || "?"}`}
              </span>
              {#if state || who}
                <span class="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12.5px] tabular-nums text-text-mute">
                  {#if state}<span class="shrink-0 font-semibold {state.tone}">{state.text}</span>{/if}
                  {#if state && who}<span aria-hidden="true">·</span>{/if}
                  {#if who}<span class="min-w-0 truncate">{who}</span>{/if}
                </span>
              {/if}
            </span>
          </button>
        </li>
      {/if}
    {/each}
  </ul>
</dialog>
