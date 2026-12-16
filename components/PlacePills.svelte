<script lang="ts">
  import Icon from "@/components/Icon.svelte";
  import { BriefcaseIcon, HouseIcon } from "@/components/icon-paths";
  import { getPageCity } from "@/lib/client/city";
  import { placesOf, type PlaceSlot } from "@/lib/client/places";

  /** The saved places over a phone's LocateButton, one pill per set slot, Praca above Dom. No travel time beside the
   *  name: that would take a router query per pill. MapApp positions the column. */
  let { onPlan }: { onPlan: (slot: PlaceSlot) => void } = $props();

  const places = placesOf(getPageCity());
  const SLOTS = [
    { slot: "work", label: "Praca", icon: BriefcaseIcon },
    { slot: "home", label: "Dom", icon: HouseIcon },
  ] as const;
  const set = $derived(SLOTS.filter((s) => places.current[s.slot]));
</script>

{#if set.length}
  <div class="flex flex-col items-end gap-2">
    {#each set as { slot, label, icon } (slot)}
      <button
        type="button"
        onclick={() => onPlan(slot)}
        title="Trasa do: {label}"
        class="tap pointer-events-auto flex h-11 items-center gap-2 glass rounded-[22px] pl-3 pr-4 text-[14px] font-semibold text-text shadow-[var(--shadow-float)] ring-1 ring-hairline ring-inset"
      >
        <Icon {icon} size={18} class="shrink-0 text-primary" />{label}
      </button>
    {/each}
  </div>
{/if}
