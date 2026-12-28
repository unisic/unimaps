<script lang="ts">
  /* the map's legend and the data credits, at the foot of the settings: TopBar's menu and a phone's SettingsView */
  import Icon from "@/components/Icon.svelte";
  import { NavigationArrowIcon } from "@/components/icon-paths";
  import { OP_DOT } from "@/components/topbar";
  import { CITY, getPageCity } from "@/lib/client/city";

  let { class: cls = "" }: { class?: string } = $props();

  const city = getPageCity();
</script>

{#snippet operatorDot(op: keyof typeof OP_DOT)}
  <span class="h-2 w-2 shrink-0 rounded-full {OP_DOT[op]}" aria-hidden="true"></span>
{/snippet}

<div class={cls}>
  <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5 pb-1.5 text-[12px] text-text-mute">
    {#if city !== "bb"}
      <span class="inline-flex items-center gap-1.5">
        {@render operatorDot("gzm")}{CITY[city].name}
      </span>
    {:else}
      <span class="inline-flex items-center gap-1.5">
        {@render operatorDot("kb")}KB
      </span>
      <span class="inline-flex items-center gap-1.5">
        {@render operatorDot("mzk")}MZK
      </span>
      <span class="inline-flex items-center gap-1.5">
        {@render operatorDot("ski")}Skibus Szczyrk
      </span>
    {/if}
    <span class="inline-flex items-center gap-1.5">
      <Icon icon={NavigationArrowIcon} weight="fill" class="rotate-45 text-[11px]" />kierunek jazdy
    </span>
  </div>
  <p class="text-[11px] leading-snug text-text-faint [&_a]:text-text-mute [&_a:hover]:text-text">
    Mapa: ©
    <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>,
    <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>, ©
    <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a>. Trasy:
    <a href="https://project-osrm.org/" target="_blank" rel="noopener">OSRM</a
    >{#if CITY[city].attribution}. Dane: {CITY[city].attribution}{/if}.
    <a href="/prywatnosc">Prywatność i dane</a>
  </p>
</div>
