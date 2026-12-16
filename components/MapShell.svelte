<script lang="ts">
  import Welcome from "@/components/city/Welcome.svelte";
  import ErrorState from "@/components/ui/ErrorState.svelte";
  import { vehiclesFetcher } from "@/lib/client/api";
  import { preload } from "@/lib/client/swr.svelte";
  import { CITY, cityUrl, dropHiddenLink, isPageCity, loadCity, resolveCity, saveCity, setPageCity, type City } from "@/lib/client/city";

  /** The first vehicles request leaves with the city choice, alongside MapApp's chunk (Leaflet + MapLibre), not after
   *  it; useVehicles takes the request over. A failure is the poll's to report then. */
  function warm(city: City): void {
    preload(cityUrl("/api/vehicles", city), vehiclesFetcher);
  }

  /* read once per page load: switching city navigates */
  const initial: City | "pick" = (() => {
    const { search, pathname, hash } = window.location;
    // a hidden city's map view or ids would open on the page city: gone from the URL before MapApp reads it
    const clean = dropHiddenLink(search);
    if (clean !== search) window.history.replaceState(window.history.state, "", pathname + clean + hash);
    const c = resolveCity(search, loadCity()) ?? "pick";
    if (c !== "pick") {
      setPageCity(c);
      warm(c);
      // a city taken from the URL becomes the remembered one only when nothing is remembered yet (a "ks"
      // stored while it was a page of its own is no choice now)
      if (!isPageCity(loadCity())) saveCity(c);
    }
    return c;
  })();
  let choice = $state(initial);

  /* the picker stays over the map while it folds away, after the choice */
  let picking = $state(initial === "pick");

  function choose(city: City): void {
    saveCity(city);
    setPageCity(city);
    warm(city);
    choice = city;
  }

  const title = $derived(
    choice !== "pick" && choice !== "bb"
      ? `${CITY[choice].name}: mapa pojazdów na żywo`
      : "Unimaps: komunikacja miejska na żywo",
  );
</script>

<svelte:head>
  <title>{title}</title>
</svelte:head>

<!-- the boot splash: the app logo, identical to the static markup in index.html, while MapApp loads -->
{#snippet splash()}
  <div class="flex h-dvh w-full items-center justify-center bg-bg">
    <div class="flex flex-col items-center gap-6 animate-fade" role="status" aria-live="polite">
      <img src="/favicon.svg" alt="Unimaps" class="h-14 w-auto" draggable="false" />
      <div class="h-8 w-8 animate-spin rounded-full border-2 border-surface-3 border-t-brand"></div>
      <p class="text-sm text-text-mute">Ładowanie mapy…</p>
    </div>
  </div>
{/snippet}

{#if choice !== "pick"}
  {#await import("@/components/MapApp.svelte")}
    {@render splash()}
  {:then { default: MapApp }}
    <MapApp />
  {:catch}
    <!-- a chunk that never arrives (offline, a deploy replaced it, an ad blocker) would leave a blank page -->
    <div class="flex h-dvh w-full items-center justify-center bg-bg">
      <ErrorState message="Nie udało się wczytać mapy." onRetry={() => location.reload()} />
    </div>
  {/await}
{/if}
{#if picking}
  <Welcome
    onWarm={(c) => {
      warm(c);
      void import("@/components/MapApp.svelte").catch(() => {});
    }}
    onChoose={choose}
    onGone={() => (picking = false)}
  />
{/if}
