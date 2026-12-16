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
    /** a phone's "W pobliżu" chip under the pill, shown when MapApp would show NearbyButton */
    showNearby: boolean;
    onOpenConnections?: () => void;
    /** an address from the search; absent = no address search */
    onPickPlace?: (g: GeoHit) => void;
    searchRef?: { current: TopBarSearchHandle | null };
    operatorFilter: "all" | "kb" | "mzk";
    onOperatorFilter: (op: "all" | "kb" | "mzk") => void;
    onShowToast?: (msg: string) => void;
    /** the settings: MapApp binds it, a phone's bottom nav and avatar open its SettingsView page */
    menu?: boolean;
    /** md+: the settings are this bar's dropdown menu */
    desktop: boolean;
    /** a phone's search pill, at the bottom over the tab bar: shown over the bare map only, like the tab bar */
    pill: boolean;
    /** a phone's search input has focus: MapApp hides the tab bar and the pill takes its place over the keyboard */
    searching?: boolean;
  }
</script>

<script lang="ts">
  import { tick, untrack, type Snippet } from "svelte";

  import Icon from "@/components/Icon.svelte";
  import {
    ArrowRightIcon,
    BugIcon,
    CardsIcon,
    ClockCounterClockwiseIcon,
    CaretDownIcon,
    ClockIcon,
    DownloadSimpleIcon,
    HeartIcon,
    MoonIcon,
    SlidersHorizontalIcon,
    SunIcon,
    XIcon,
    type IconDef,
  } from "@/components/icon-paths";
  import CityCard from "@/components/city/CityCard.svelte";
  import TopBarSearch from "@/components/TopBarSearch.svelte";
  import MapCredits from "@/components/MapCredits.svelte";
  import {
    LAYER_OPTIONS,
    OP_DOT,
    OPERATOR_OPTIONS,
    THEME_OPTIONS,
  } from "@/components/topbar";
  import { CHIP } from "@/components/ui";
  import Segmented from "@/components/ui/Segmented.svelte";
  import SwitchRow from "@/components/ui/SwitchRow.svelte";
  import { announcer, setAnnouncer } from "@/lib/client/announcer";
  import { getPageCity, PAGE_CITIES, switchCity, withCity } from "@/lib/client/city";
  import { isFleetCity } from "@/lib/client/fleet";
  import { IOS_INSTALL_HINT, install, promptInstall } from "@/lib/client/install";
  import { prefersReducedMotion } from "@/lib/client/motion";
  import { setSmoothMotion, smoothMotion } from "@/lib/client/smoothMotion";
  import { setThemePref, themePref } from "@/lib/client/theme";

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
    showNearby,
    onOpenConnections,
    onPickPlace,
    searchRef,
    operatorFilter,
    onOperatorFilter,
    onShowToast,
    menu = $bindable(false),
    desktop,
    pill,
    searching = $bindable(false),
  }: TopBarProps = $props();

  const LAYER_LEAD: Record<BaseLayerId, IconDef> = {
    kb: SunIcon,
    dark: MoonIcon,
  };

  let cityPick = $state(false);
  const closeMenuOnDropdown = (isOpen: boolean) => {
    if (isOpen) menu = false;
  };
  let root = $state<HTMLDivElement>();
  let pillEl = $state<HTMLDivElement>();
  let menuBtn = $state<HTMLButtonElement>();
  let menuEl = $state<HTMLDivElement>();
  const city = getPageCity();
  const bb = city === "bb";
  /* a chip over the map, 34 px (CHIP is a sheet's 32; the row is phone-only, so the max-md: override always wins):
     glass on the map's shadow */
  const MAP_CHIP = `${CHIP} pointer-events-auto max-md:h-[34px] glass rounded-[18px] px-3.5 text-text shadow-[var(--shadow-float)] ring-1 ring-inset ring-hairline`;

  /* a hidden pill (display: none) takes the focus from its input: the flag goes with it, whatever focusout the engine sends */
  $effect(() => {
    if (!pill) searching = false;
  });

  /* a phone's pill drops onto the keyboard while the input has focus and rises back after it: the class swap moves
     it at once, this plays the way between, measured before and after the swap (WAAPI takes no var(): --ease-spring) */
  let flip: Animation | undefined;
  $effect.pre(() => {
    void searching;
    const el = untrack(() => pillEl);
    if (!el) return;
    const y0 = el.getBoundingClientRect().top;
    void tick().then(() => {
      const dy = y0 - el.getBoundingClientRect().top;
      flip?.cancel();
      if (dy && !prefersReducedMotion())
        flip = el.animate({ translate: [`0 ${dy}px`, "0 0"] }, { duration: 320, easing: "cubic-bezier(0.32, 0.72, 0, 1)" });
    });
  });

  /* close the menu on outside tap or Escape; focus inside it goes back to the button instead of <body> */
  $effect(() => {
    if (!menu || !desktop) return;
    cityPick = false;
    searchRef?.current?.blur();
    const close = () => {
      const refocus = menuEl?.contains(document.activeElement);
      menu = false;
      if (refocus) menuBtn?.focus();
    };
    const onDown = (e: PointerEvent) => {
      if (root && e.target instanceof Node && !root.contains(e.target)) close();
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

<!-- a phone: fixed at the bottom, 80 px over the safe area (the tab bar's 12 + 58 and a 10 px gap), 16 px while the
     input has focus (the tab bar is hidden then), the results opening upwards; md+: centred at the top -->
<div
  bind:this={root}
  class="z-[1002] max-md:fixed max-md:inset-x-3 max-md:flex max-md:flex-col-reverse {searching
    ? 'max-md:bottom-[calc(env(safe-area-inset-bottom,0px)+16px)]'
    : 'max-md:bottom-[calc(env(safe-area-inset-bottom,0px)+80px)]'} md:absolute md:left-1/2 md:top-[calc(env(safe-area-inset-top,0px)+0.75rem)] md:w-[min(440px,calc(100vw-24px))] md:-translate-x-1/2"
>
  <!-- Search pill with live inline search input. md+ spells .surface out: that class is unlayered CSS, a phone's
       bg-surface-2 utility could not override it. `searching` follows the input's own focus: TopBarSearch's
       isFocused outlives a tap on the map while the query is empty -->
  <div
    bind:this={pillEl}
    onfocusin={(e) => (searching = e.target instanceof HTMLInputElement)}
    onfocusout={() => (searching = false)}
    class="flex items-center rounded-full shadow-[var(--shadow-float)] max-md:glass max-md:h-[52px] max-md:gap-3 max-md:px-[18px] max-md:ring-1 max-md:ring-inset max-md:ring-hairline md:h-12 md:gap-1 md:border md:border-hairline md:bg-surface md:pl-3.5 md:pr-1.5 {pill
      ? ''
      : 'max-md:hidden'}"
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
      {searchRef}
      {onShowToast}
      onDropdownChange={closeMenuOnDropdown}
    />

    <!-- Active operator filter: visible only while it hides part of the fleet; a phone's Ustawienia page says it -->
    {#if operatorFilter !== "all"}
      <button
        type="button"
        onclick={() => onOperatorFilter("all")}
        aria-label="Filtr przewoźnika: {operatorFilter.toUpperCase()}. Pokaż wszystkich"
        title="Pokaż wszystkich przewoźników"
        class="tap flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-tint/8 pl-2.5 pr-2 text-[12px] font-semibold text-text hover:bg-tint/12 max-md:hidden"
      >
        {@render operatorDot(operatorFilter)}{operatorFilter.toUpperCase()}<Icon
          icon={XIcon}
          class="text-[11px] text-text-mute"
        />
      </button>
    {/if}

    <!-- Online vehicles count; md+ only, the phone's pill holds the search alone -->
    <span
      class="flex shrink-0 items-center gap-1.5 px-2 text-[12.5px] font-semibold tabular-nums text-text-mute max-md:hidden"
      title={offline ? "Brak połączenia" : "Pojazdy online"}
    >
      <span class="sr-only">
        {offline ? "Brak połączenia z serwerem" : count != null ? `Pojazdy online: ${count}` : "Ładowanie liczby pojazdów"}
      </span>
      <span class="h-1.5 w-1.5 rounded-full {offline ? 'bg-danger' : 'bg-good'}" aria-hidden="true"
      ></span><span aria-hidden="true">{count ?? "…"}</span>
    </span>

    <!-- Settings and city, md+: the menu holds both (a phone's are the tab bar's Ustawienia page) -->
    <button
      bind:this={menuBtn}
      type="button"
      aria-label="Ustawienia i miasto"
      aria-expanded={menu}
      title="Ustawienia i miasto"
      onclick={() => (menu = !menu)}
      class="tap grid h-9 w-9 shrink-0 place-items-center rounded-full text-[18px] max-md:hidden {menu
        ? 'bg-tint/10 text-text'
        : 'text-text-mute hover:bg-tint/8 hover:text-text'}"
    >
      <Icon icon={SlidersHorizontalIcon} />
    </button>
  </div>

  <!-- a phone's chips along the top edge, hidden under the results. The scroller clips: its padding keeps the
       chips' shadow and focus ring inside it -->
  {#if !menu && !searching && showNearby}
    <div
      class="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top,0px)+7px)] flex gap-2 overflow-x-auto px-3 pb-8 pt-2.5 [scrollbar-width:none] md:hidden"
    >
      <button
        type="button"
        onclick={onOpenNearby}
        aria-label="Odjazdy w pobliżu"
        title="Odjazdy w pobliżu"
        class={MAP_CHIP}
      >
        <Icon icon={ClockIcon} size={16} class="shrink-0" />W pobliżu
      </button>
    </div>
  {/if}

  <!-- Settings dropdown menu, md+ (a phone's is MapApp's SettingsView) -->
  {#if menu && desktop}
    <!-- 5.5rem = the bar above (top offset + height + gap) and a margin below. The fill sits on this box and the
         scroll on the one inside: beside a scroller with an opaque fill Chrome stopped drawing the map's canvas in a
         band (Leaflet's grey container showed through) -->
    <div
      bind:this={menuEl}
      class="surface mt-2 flex max-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-5.5rem)] origin-top-right animate-drop flex-col overflow-hidden rounded-[20px] text-[13.5px]"
    >
      <div class="kb-scroll min-h-0 overflow-y-auto p-2">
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

        <MapCredits class="mt-1 border-t border-hairline px-3 pb-1.5 pt-3" />
      </div>
    </div>
  {/if}
</div>

{#snippet arrow()}
  <Icon
    icon={ArrowRightIcon}
    class="text-[14px] text-text-faint transition-transform duration-200 group-hover:translate-x-0.5"
  />
{/snippet}
