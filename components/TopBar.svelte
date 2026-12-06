<script lang="ts" module>
  import type { GeoHit } from "@/lib/client/api";
  import type { GeoPos } from "@/components/hooks.svelte";
  import type { BaseLayerId, TopBarSearchHandle } from "@/components/topbar";
  import type { City } from "@/lib/client/city";
  import type { LineInfo, Stop, Vehicle } from "@/lib/client/types";

  export interface TopBarProps {
    count: number | null;
    offline: boolean;
    stopsVisible: boolean;
    onToggleStops: () => void;
    baseLayer: BaseLayerId;
    onBaseLayer: (id: BaseLayerId) => void;
    // Search props
    stops: Stop[];
    /** the rail overlay's stations and trains, searched after the page's own */
    railStops: Stop[];
    railVehicles: Vehicle[];
    geoPos: GeoPos | null;
    onLocate: () => void;
    onPickStop: (s: Stop) => void;
    onPickVehicle: (v: Vehicle) => void;
    /** `city`: the line's network when it is not the page's (a rail line) */
    onOpenLine: (l: LineInfo, city?: City) => void;
    onClearView: () => void;
    onOpenNearby: () => void;
    onOpenConnections?: () => void;
    /** an address from the search; absent = no address search */
    onPickPlace?: (g: GeoHit) => void;
    onRouteTo?: (to: Stop | GeoHit) => void;
    searchRef?: { current: TopBarSearchHandle | null };
    operatorFilter: "all" | "kb" | "mzk";
    onOperatorFilter: (op: "all" | "kb" | "mzk") => void;
    onShowToast?: (msg: string) => void;
  }
</script>

<script lang="ts">
  import type { Snippet } from "svelte";

  import Icon from "@/components/Icon.svelte";
  import {
    ArrowRightIcon,
    BugIcon,
    CardsIcon,
    ClockCounterClockwiseIcon,
    CaretDownIcon,
    DownloadSimpleIcon,
    HeartIcon,
    MoonIcon,
    NavigationArrowIcon,
    PathIcon,
    SlidersHorizontalIcon,
    WarningCircleIcon,
    SunIcon,
    XIcon,
    type IconDef,
  } from "@/components/icon-paths";
  import CityCard from "@/components/city/CityCard.svelte";
  import TopBarSearch from "@/components/TopBarSearch.svelte";
  import { BASE_LAYERS } from "@/components/topbar";
  import Segmented from "@/components/ui/Segmented.svelte";
  import SwitchRow from "@/components/ui/SwitchRow.svelte";
  import { announcer, setAnnouncer } from "@/lib/client/announcer";
  import { CITY, getPageCity, PAGE_CITIES, switchCity, withCity } from "@/lib/client/city";
  import { isFleetCity } from "@/lib/client/fleet";
  import { wozPlural } from "@/lib/client/format";
  import { IOS_INSTALL_HINT, install, promptInstall } from "@/lib/client/install";
  import { setSmoothMotion, smoothMotion } from "@/lib/client/smoothMotion";
  import { setThemePref, themePref, type ThemePref } from "@/lib/client/theme";

  let {
    count,
    offline,
    stopsVisible,
    onToggleStops,
    baseLayer,
    onBaseLayer,
    stops,
    railStops,
    railVehicles,
    geoPos,
    onLocate,
    onPickStop,
    onPickVehicle,
    onOpenLine,
    onClearView,
    onOpenNearby,
    onOpenConnections,
    onPickPlace,
    onRouteTo,
    searchRef,
    operatorFilter,
    onOperatorFilter,
    onShowToast,
  }: TopBarProps = $props();

  const OP_DOT = { kb: "bg-kb", mzk: "bg-mzk", gzm: "bg-gzm" } as const;

  const OPERATOR_OPTIONS: { id: "all" | "kb" | "mzk"; label: string; title?: string }[] = [
    { id: "all", label: "Wszyscy" },
    { id: "kb", label: "KB", title: "Komunikacja Beskidzka" },
    { id: "mzk", label: "MZK", title: "MZK Bielsko-Biała" },
  ];

  const THEME_OPTIONS: Array<{ id: ThemePref; label: string }> = [
    { id: "system", label: "Auto" },
    { id: "light", label: "Jasny" },
    { id: "dark", label: "Ciemny" },
  ];

  const LAYER_LEAD: Record<BaseLayerId, IconDef> = {
    kb: SunIcon,
    dark: MoonIcon,
  };

  const LAYER_OPTIONS = (Object.keys(BASE_LAYERS) as BaseLayerId[]).map((id) => ({ id, label: BASE_LAYERS[id].name }));

  let menu = $state(false);
  let cityPick = $state(false);
  const closeMenuOnDropdown = (isOpen: boolean) => {
    if (isOpen) menu = false;
  };
  let root = $state<HTMLDivElement>();
  let menuBtn = $state<HTMLButtonElement>();
  let menuEl = $state<HTMLDivElement>();
  const city = getPageCity();
  const bb = city === "bb";

  /* close the menu on outside tap or Escape; focus inside it goes back to the button instead of <body> */
  $effect(() => {
    if (!menu) return;
    const close = () => {
      const refocus = menuEl?.contains(document.activeElement);
      menu = false;
      if (refocus) menuBtn?.focus();
    };
    const onDown = (e: PointerEvent) => {
      if (root && !root.contains(e.target as Node)) close();
    };
    // capture phase: BottomSheet's window listener, registered first, would close the sheet under the menu too
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  });
</script>

{#snippet operatorDot(op: keyof typeof OP_DOT)}
  <span class="h-2 w-2 shrink-0 rounded-full {OP_DOT[op]}" aria-hidden="true"></span>
{/snippet}

{#snippet operatorLead(id: "all" | "kb" | "mzk")}
  {#if id !== "all"}{@render operatorDot(id)}{/if}
{/snippet}

{#snippet layerLead(id: BaseLayerId)}
  <Icon icon={LAYER_LEAD[id]} />
{/snippet}

{#snippet menuLabel(text: string)}
  <p class="px-3 pb-1.5 pt-2 text-[12px] font-medium text-text-faint">{text}</p>
{/snippet}

<!-- one setting per row: its name, then the choice at a fixed width so the rows line up -->
{#snippet setting(label: string, control: Snippet)}
  <div class="flex items-center justify-between gap-3 px-3 py-1.5">
    <span class="shrink-0 text-text">{label}</span>
    <div class="min-w-0 max-w-[14rem] flex-1">{@render control()}</div>
  </div>
{/snippet}

<div
  bind:this={root}
  class="absolute left-3 top-[calc(env(safe-area-inset-top,0px)+0.75rem)] z-[1002] w-[min(440px,calc(100vw-24px))] md:left-1/2 md:-translate-x-1/2"
>
  <!-- Search pill with live inline search input -->
  <!-- the field opts out of the ring (no-focus-ring), so keyboard focus showed only as a caret: the pill draws it -->
  <div
    class="surface flex h-12 items-center gap-1 rounded-full pl-3.5 pr-1.5 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-primary"
  >
    <TopBarSearch
      {stops}
      {railStops}
      {railVehicles}
      {geoPos}
      {onLocate}
      {onPickStop}
      {onPickVehicle}
      {onOpenLine}
      {onToggleStops}
      {stopsVisible}
      {baseLayer}
      {onBaseLayer}
      {onClearView}
      {onOpenNearby}
      {onOpenConnections}
      {onPickPlace}
      {onRouteTo}
      {searchRef}
      {onShowToast}
      onDropdownChange={closeMenuOnDropdown}
    />

    <!-- Active operator filter: visible only while it hides part of the fleet -->
    {#if operatorFilter !== "all"}
      <button
        type="button"
        onclick={() => onOperatorFilter("all")}
        aria-label="Filtr przewoźnika: {operatorFilter.toUpperCase()}. Pokaż wszystkich"
        title="Pokaż wszystkich przewoźników"
        class="tap flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-tint/8 pl-2.5 pr-2 text-[12px] font-semibold text-text hover:bg-tint/12"
      >
        {@render operatorDot(operatorFilter)}{operatorFilter.toUpperCase()}<Icon
          icon={XIcon}
          class="text-[11px] text-text-mute"
        />
      </button>
    {/if}

    <!-- the vehicle count lives in the menu; a lost connection shows under the bar (below) -->

    {#if onOpenConnections}
      <button
        type="button"
        aria-label="Wyszukaj połączenie"
        title="Wyszukaj połączenie"
        onclick={onOpenConnections}
        class="tap grid h-10 w-10 shrink-0 place-items-center rounded-full text-[19px] text-text-mute hover:bg-tint/8 hover:text-text md:h-9 md:w-9 md:text-[18px]"
      >
        <Icon icon={PathIcon} />
      </button>
    {/if}

    <!-- Map settings button -->
    <button
      bind:this={menuBtn}
      type="button"
      aria-label="Ustawienia mapy"
      aria-expanded={menu}
      title="Ustawienia mapy"
      onclick={() => {
        menu = !menu;
        cityPick = false;
        searchRef?.current?.blur();
      }}
      class="tap grid h-10 w-10 shrink-0 place-items-center rounded-full text-[19px] md:h-9 md:w-9 md:text-[18px] {menu
        ? 'bg-tint/10 text-text'
        : 'text-text-mute hover:bg-tint/8 hover:text-text'}"
    >
      <Icon icon={SlidersHorizontalIcon} />
    </button>
  </div>

  <!-- the map keeps the last positions while the feed is down: say so where the eye already is, not in the field -->
  <div role="status">
    {#if offline && !menu}
      <p class="surface mx-auto mt-2 flex w-fit items-center gap-2 rounded-full px-3.5 py-2 text-[13px] font-medium text-text animate-drop">
        <Icon icon={WarningCircleIcon} weight="fill" class="shrink-0 text-[16px] text-danger" />Brak połączenia. Pozycje pojazdów mogą być nieaktualne.
      </p>
    {/if}
  </div>

  <!-- Settings dropdown menu -->
  {#if menu}
    <!-- 5rem = the bar above (top offset + height + gap) and safe-area margin below -->
    <div
      bind:this={menuEl}
      class="surface kb-scroll mt-2 max-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-5.5rem)] origin-top-right overflow-y-auto rounded-[20px] p-2 text-[13.5px] animate-drop"
    >
      <!-- the page's city; the others unfold under it: a city is switched once, the settings below are the menu -->
      <div class="flex flex-col gap-1 px-1">
        <CityCard id={city} expanded={cityPick} onClick={() => (cityPick = !cityPick)}>
          {#snippet trailing()}
            <span class="flex shrink-0 items-center gap-1 text-[12.5px] font-medium text-primary">
              Zmień<Icon icon={CaretDownIcon} class="text-[12px] transition-transform duration-200 {cityPick ? 'rotate-180' : ''}" />
            </span>
          {/snippet}
        </CityCard>
        {#if cityPick}
          <div class="flex flex-col gap-1 animate-fade">
            {#each PAGE_CITIES.filter((c) => c !== city) as c (c)}
              <CityCard id={c} onClick={() => switchCity(c)} />
            {/each}
          </div>
        {/if}
      </div>

      <div class="mt-2 border-t border-hairline pt-1">
        {@render menuLabel("Mapa")}
        {#if LAYER_OPTIONS.length > 1}
          {#snippet layerPick()}
            <Segmented label="Styl mapy" value={baseLayer} options={LAYER_OPTIONS} onChange={onBaseLayer} lead={layerLead} />
          {/snippet}
          {@render setting("Styl", layerPick)}
        {/if}
        {#if bb}
          {#snippet operatorPick()}
            <Segmented
              label="Wybór przewoźnika"
              value={operatorFilter}
              options={OPERATOR_OPTIONS}
              onChange={onOperatorFilter}
              lead={operatorLead}
            />
          {/snippet}
          {@render setting("Przewoźnik", operatorPick)}
        {/if}
        <SwitchRow checked={stopsVisible} onToggle={onToggleStops} label="Przystanki na mapie" />
        <SwitchRow
          checked={smoothMotion.current}
          onToggle={() => setSmoothMotion(!smoothMotion.current)}
          label="Płynny ruch pojazdów"
          hint="Szacuje pozycję autobusu między aktualizacjami"
        />
        <!-- recordings exist for GZM only -->
        {#if city === "gzm"}
          <SwitchRow
            checked={announcer.current}
            onToggle={() => setAnnouncer(!announcer.current)}
            label="Zapowiedzi przystanków"
            hint="Głosowo podaje następny przystanek w otwartym kursie"
          />
        {/if}
      </div>

      <div class="mt-1 border-t border-hairline pt-1">
        {@render menuLabel("Aplikacja")}
        {#snippet themePick()}
          <Segmented label="Motyw aplikacji" value={themePref.current} options={THEME_OPTIONS} onChange={setThemePref} />
        {/snippet}
        {@render setting("Motyw", themePick)}
      </div>

      <!-- the fleet tracker exists for BB (MZK) and the "fleet" cities only: /brygady?city=<other> would show BB -->
      {#if isFleetCity(city)}
        <a
          href="/brygady{withCity('', city)}"
          class="tap-row group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-text hover:bg-tint/5 active:bg-tint/8"
        >
          <Icon icon={CardsIcon} class="text-[17px] text-text-mute" />
          <span class="flex-1">Karty brygad i tabor na żywo</span>
          {@render arrow()}
        </a>
        <a
          href="/archiwum{withCity('', city)}"
          class="tap-row group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-text hover:bg-tint/5 active:bg-tint/8"
        >
          <Icon icon={ClockCounterClockwiseIcon} class="text-[17px] text-text-mute" />
          <span class="flex-1">Archiwum przejazdów</span>
          {@render arrow()}
        </a>
      {/if}
      {#if install.current === "prompt"}
        <button
          type="button"
          onclick={() => void promptInstall()}
          class="tap-row group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-text hover:bg-tint/5 active:bg-tint/8"
        >
          <Icon icon={DownloadSimpleIcon} class="text-[17px] text-text-mute" />
          <span class="flex-1">Zainstaluj aplikację</span>
          {@render arrow()}
        </button>
      {/if}
      {#if install.current === "ios"}
        <div class="flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-text">
          <Icon icon={DownloadSimpleIcon} class="mt-0.5 shrink-0 text-[17px] text-text-mute" />
          <span class="flex flex-col gap-0.5">
            <span>Zainstaluj aplikację</span>
            <span class="text-[12px] leading-snug text-text-mute">
              {IOS_INSTALL_HINT}. Powiadomienia działają tylko w zainstalowanej aplikacji.
            </span>
          </span>
        </div>
      {/if}
      <a
        href="https://ko-fi.com/unisic"
        target="_blank"
        rel="noopener noreferrer"
        class="tap-row group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-text hover:bg-tint/5 active:bg-tint/8"
      >
        <Icon icon={HeartIcon} weight="fill" class="text-[17px] text-primary" />
        <span class="flex-1">Wesprzyj nas</span>
        {@render arrow()}
      </a>
      <a
        href="https://github.com/unisic/unimaps/issues/new"
        target="_blank"
        rel="noopener"
        class="tap-row group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-text hover:bg-tint/5 active:bg-tint/8"
      >
        <Icon icon={BugIcon} class="text-[17px] text-text-mute" />
        <span class="flex-1">Zgłoś błąd lub pomysł</span>
        {@render arrow()}
      </a>

      <div
        class="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-hairline px-3 pb-1.5 pt-3 text-[12px] text-text-mute"
      >
        {#if !bb}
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
        {/if}
        <span class="inline-flex items-center gap-1.5">
          <Icon icon={NavigationArrowIcon} weight="fill" class="rotate-45 text-[11px]" />kierunek jazdy
        </span>
        <span class="inline-flex items-center gap-1.5 tabular-nums">
          <span class="h-1.5 w-1.5 rounded-full {offline ? 'bg-danger' : 'bg-good'}" aria-hidden="true"></span>{offline
            ? "brak połączenia"
            : count != null
              ? `${count} ${wozPlural(count)} online`
              : "ładowanie…"}
        </span>
      </div>
      <p class="px-3 pb-1.5 text-[11px] leading-snug text-text-faint [&_a]:text-text-mute [&_a:hover]:text-text">
        Mapa: ©
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>,
        <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>, ©
        <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a>. Trasy:
        <a href="https://project-osrm.org/" target="_blank" rel="noopener">OSRM</a
        >{#if CITY[city].attribution}. Dane: {CITY[city].attribution}{/if}.
        <a href="/prywatnosc">Prywatność i dane</a>
      </p>
    </div>
  {/if}
</div>

{#snippet arrow()}
  <Icon
    icon={ArrowRightIcon}
    class="text-[14px] text-text-faint transition-transform duration-200 group-hover:translate-x-0.5"
  />
{/snippet}
