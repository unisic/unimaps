<script lang="ts">
  /* "Ustawienia" (phone): the city, the map and app settings, the links and credits. A full page over the map like
     Ulubione, under the bottom nav; md+ keeps TopBar's dropdown menu with the same settings. */
  import { onMount, type Snippet } from "svelte";

  import Icon from "@/components/Icon.svelte";
  import {
    BugIcon,
    CardsIcon,
    ClockCounterClockwiseIcon,
    CaretDownIcon,
    CaretRightIcon,
    DownloadSimpleIcon,
    HeartIcon,
    MoonIcon,
    SunIcon,
  } from "@/components/icon-paths";
  import CityCard from "@/components/city/CityCard.svelte";
  import MapCredits from "@/components/MapCredits.svelte";
  import {
    LAYER_OPTIONS,
    OP_DOT,
    OPERATOR_OPTIONS,
    THEME_OPTIONS,
    type BaseLayerId,
    type OperatorFilter,
  } from "@/components/topbar";
  import Segmented from "@/components/ui/Segmented.svelte";
  import NewsPushRow, { canNewsPush } from "@/components/ui/NewsPushRow.svelte";
  import SwitchRow from "@/components/ui/SwitchRow.svelte";
  import { announcer, setAnnouncer } from "@/lib/client/announcer";
  import { getPageCity, PAGE_CITIES, switchCity, withCity } from "@/lib/client/city";
  import { isFleetCity } from "@/lib/client/fleet";
  import { IOS_INSTALL_HINT, install, promptInstall } from "@/lib/client/install";
  import { lite, setLite } from "@/lib/client/lite";
  import { setSmoothMotion, smoothMotion } from "@/lib/client/smoothMotion";
  import { setThemePref, themePref } from "@/lib/client/theme";

  let {
    stopsVisible,
    onToggleStops,
    baseLayer,
    onBaseLayer,
    operatorFilter,
    onOperatorFilter,
    onClose,
  }: {
    stopsVisible: boolean;
    onToggleStops: () => void;
    baseLayer: BaseLayerId;
    onBaseLayer: (id: BaseLayerId) => void;
    operatorFilter: OperatorFilter;
    onOperatorFilter: (op: OperatorFilter) => void;
    onClose: () => void;
  } = $props();

  const SEC = "px-[18px] pt-[22px] pb-2 text-[14.5px] font-[650]";
  /* a grouped list's row: its card's corners for the press tint */
  const ROW = "tap-row flex w-full items-center gap-3 rounded-[inherit] px-[14px] py-3 text-left active:bg-tint/8";
  const SWITCH = "rounded-[inherit] px-[14px] py-3 active:bg-tint/8";

  const city = getPageCity();
  let cityPick = $state(false);

  let heading: HTMLHeadingElement | undefined = $state();

  onMount(() => {
    const restore = document.activeElement as HTMLElement | null;
    heading?.focus({ preventScroll: true });
    return () => {
      if (document.activeElement && document.activeElement !== document.body) return;
      if (restore?.isConnected && restore !== document.body) restore.focus?.({ preventScroll: true });
    };
  });

  function onKey(e: KeyboardEvent) {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    e.preventDefault();
    onClose();
  }
</script>

<svelte:window onkeydown={onKey} />

{#snippet layerLead(id: BaseLayerId)}
  <Icon icon={id === "dark" ? MoonIcon : SunIcon} />
{/snippet}

{#snippet operatorLead(id: OperatorFilter)}
  {#if id !== "all"}<span class="h-2 w-2 shrink-0 rounded-full {OP_DOT[id]}" aria-hidden="true"></span>{/if}
{/snippet}

<!-- a setting's name, then its choice at a fixed width so the rows line up; `wide` (four choices) puts it under the name -->
{#snippet setting(label: string, control: Snippet, wide = false)}
  <li class="px-[14px] py-2 {wide ? 'flex flex-col gap-2 pt-2.5' : 'flex items-center justify-between gap-3'}">
    <span class="shrink-0">{label}</span>
    <div class="min-w-0 {wide ? '' : 'max-w-[13.5rem] flex-1'}">{@render control()}</div>
  </li>
{/snippet}

{#snippet chevron()}
  <Icon icon={CaretRightIcon} class="shrink-0 text-[14px] text-text-faint" />
{/snippet}

<section
  aria-labelledby="settings-title"
  class="fixed inset-0 z-[1003] overflow-y-auto overscroll-contain bg-bg pb-[calc(96px+env(safe-area-inset-bottom,0px))] text-[15px] text-text"
>
  <header class="pb-3 pl-[18px] pr-2 pt-[calc(44px+env(safe-area-inset-top,0px))]">
    <h1
      id="settings-title"
      bind:this={heading}
      tabindex="-1"
      class="text-[30px] font-bold leading-10 tracking-[-0.03em] outline-none"
    >
      Ustawienia
    </h1>
  </header>

  <!-- the page's city; the others unfold under it -->
  <ul class="grouped mx-3" aria-label="Miasto">
    <li class="px-0.5 py-1">
      <CityCard id={city} expanded={cityPick} onClick={() => (cityPick = !cityPick)}>
        {#snippet trailing()}
          <span class="flex shrink-0 items-center gap-1 text-[13px] font-medium text-primary">
            Zmień<Icon
              icon={CaretDownIcon}
              class="text-[12px] transition-transform duration-200 ease-spring {cityPick ? 'rotate-180' : ''}"
            />
          </span>
        {/snippet}
      </CityCard>
    </li>
    {#if cityPick}
      {#each PAGE_CITIES.filter((c) => c !== city) as c (c)}
        <li class="animate-fade px-0.5 py-1"><CityCard id={c} onClick={() => switchCity(c)} /></li>
      {/each}
    {/if}
  </ul>

  <h2 class={SEC}>Mapa</h2>
  <ul class="grouped mx-3">
    {#if LAYER_OPTIONS.length > 1}
      {#snippet layerPick()}
        <Segmented label="Styl mapy" value={baseLayer} options={LAYER_OPTIONS} onChange={onBaseLayer} lead={layerLead} />
      {/snippet}
      {@render setting("Styl mapy", layerPick)}
    {/if}
    {#if city === "bb"}
      {#snippet operatorPick()}
        <Segmented
          label="Wybór przewoźnika"
          value={operatorFilter}
          options={OPERATOR_OPTIONS}
          onChange={onOperatorFilter}
          lead={operatorLead}
        />
      {/snippet}
      {@render setting("Przewoźnik", operatorPick, true)}
    {/if}
    <li><SwitchRow checked={stopsVisible} onToggle={onToggleStops} label="Przystanki na mapie" shape={SWITCH} /></li>
    <li>
      <SwitchRow
        checked={smoothMotion.current}
        onToggle={() => setSmoothMotion(!smoothMotion.current)}
        label="Płynny ruch pojazdów"
        hint="Szacuje pozycję autobusu między aktualizacjami"
        shape={SWITCH}
      />
    </li>
    <!-- recordings exist for GZM only -->
    {#if city === "gzm"}
      <li>
        <SwitchRow
          checked={announcer.current}
          onToggle={() => setAnnouncer(!announcer.current)}
          label="Zapowiedzi przystanków"
          hint="Głosowo podaje następny przystanek w otwartym kursie"
          shape={SWITCH}
        />
      </li>
    {/if}
  </ul>

  <h2 class={SEC}>Aplikacja</h2>
  <ul class="grouped mx-3">
    {#snippet themePick()}
      <Segmented label="Motyw aplikacji" value={themePref.current} options={THEME_OPTIONS} onChange={setThemePref} />
    {/snippet}
    {@render setting("Motyw", themePick)}
    <li>
      <SwitchRow
        checked={lite.current}
        onToggle={() => setLite(!lite.current)}
        label="Tryb oszczędny"
        hint="Bez rozmycia i ruchomych przejść, od następnego otwarcia także lżejsza mapa"
        shape={SWITCH}
      />
    </li>
    {#if canNewsPush()}
      <li><NewsPushRow shape={SWITCH} /></li>
    {/if}
    {#if install.current === "prompt"}
      <li>
        <button type="button" onclick={() => void promptInstall()} class={ROW}>
          <Icon icon={DownloadSimpleIcon} class="shrink-0 text-[18px] text-text-mute" />
          <span class="flex-1">Zainstaluj aplikację</span>
          {@render chevron()}
        </button>
      </li>
    {/if}
    {#if install.current === "ios"}
      <li class="flex items-start gap-3 px-[14px] py-3">
        <Icon icon={DownloadSimpleIcon} class="mt-0.5 shrink-0 text-[18px] text-text-mute" />
        <span class="flex flex-col gap-0.5">
          <span>Zainstaluj aplikację</span>
          <span class="text-[12px] leading-snug text-text-faint">
            {IOS_INSTALL_HINT}. Powiadomienia działają tylko w zainstalowanej aplikacji.
          </span>
        </span>
      </li>
    {/if}
  </ul>

  <h2 class={SEC}>Więcej</h2>
  <ul class="grouped mx-3">
    <!-- the fleet tracker exists for BB (MZK) and the "fleet" cities only: /brygady?city=<other> would show BB -->
    {#if isFleetCity(city)}
      <li>
        <a href="/brygady{withCity('', city)}" class={ROW}>
          <Icon icon={CardsIcon} class="shrink-0 text-[18px] text-text-mute" />
          <span class="flex-1">Karty brygad i tabor na żywo</span>
          {@render chevron()}
        </a>
      </li>
      <li>
        <a href="/archiwum{withCity('', city)}" class={ROW}>
          <Icon icon={ClockCounterClockwiseIcon} class="shrink-0 text-[18px] text-text-mute" />
          <span class="flex-1">Archiwum przejazdów</span>
          {@render chevron()}
        </a>
      </li>
    {/if}
    <li>
      <a href="https://github.com/sponsors/D3anDark" target="_blank" rel="noopener noreferrer" class={ROW}>
        <Icon icon={HeartIcon} weight="fill" class="shrink-0 text-[18px] text-primary" />
        <span class="flex-1">Wesprzyj nas</span>
        {@render chevron()}
      </a>
    </li>
    <li>
      <a href="https://buy.stripe.com/5kQbJ12MxaCXgYX4J53cc02" target="_blank" rel="noopener noreferrer" class={ROW}>
        <Icon icon={HeartIcon} class="shrink-0 text-[18px] text-text-mute" />
        <span class="flex-1">Wesprzyj przez Stripe (bez konta GitHub)</span>
        {@render chevron()}
      </a>
    </li>
    <li>
      <a href="https://github.com/unisic/unimaps/issues/new" target="_blank" rel="noopener" class={ROW}>
        <Icon icon={BugIcon} class="shrink-0 text-[18px] text-text-mute" />
        <span class="flex-1">Zgłoś błąd lub pomysł</span>
        {@render chevron()}
      </a>
    </li>
  </ul>

  <MapCredits class="px-[18px] pt-6" />
</section>
