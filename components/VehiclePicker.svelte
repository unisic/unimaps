<script lang="ts">
  import { pluralPl } from "@/components/brygady/common";
  import Icon from "@/components/Icon.svelte";
  import { XIcon } from "@/components/icon-paths";
  import { CITY, cityOfId } from "@/lib/client/city";
  import { delayClass, delayTxt, displayStopName, vehColor } from "@/lib/client/format";
  import type { Vehicle } from "@/lib/client/types";

  /** The vehicles under one tap on the map (`onVehiclesPick` of the fleet canvas): close markers overlap, so the
   *  rider names the one meant instead of aiming between them. A row's colour is the map's, `vehColor`. */
  let { vehicles, onPick, onClose }: { vehicles: Vehicle[]; onPick: (v: Vehicle) => void; onClose: () => void } =
    $props();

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
      <h2 id="{uid}-title" class="text-[17px] font-[650] text-text">Wybierz pojazd</h2>
      <p class="text-[12.5px] text-text-mute">
        {vehicles.length}
        {pluralPl(vehicles.length, "pojazd", "pojazdy", "pojazdów")} w tym miejscu
      </p>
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
    {#each vehicles as v (v.id)}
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
          onclick={() => onPick(v)}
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
    {/each}
  </ul>
</dialog>
