<script lang="ts">
  import CityCard from "@/components/city/CityCard.svelte";
  import OtherCities from "@/components/city/OtherCities.svelte";
  import OthersCard from "@/components/city/OthersCard.svelte";
  import ErrorState from "@/components/ui/ErrorState.svelte";
  import { vehiclesFetcher } from "@/lib/client/api";
  import { preload } from "@/lib/client/swr.svelte";
  import Icon from "@/components/Icon.svelte";
  import { GpsFixIcon } from "@/components/icon-paths";
  import { CITY, cityAt, cityUrl, isPageCity, loadCity, resolveCity, saveCity, setPageCity, type City } from "@/lib/client/city";

  /** The first vehicles request leaves with the city choice, alongside MapApp's chunk (Leaflet + MapLibre), not after
   *  it; useVehicles takes the request over. A failure is the poll's to report then. */
  function warm(city: City): void {
    preload(cityUrl("/api/vehicles", city), vehiclesFetcher);
  }

  /* read once per page load: switching city navigates */
  let choice = $state<City | "pick">(
    (() => {
      const c = resolveCity(window.location.search, loadCity()) ?? "pick";
      if (c !== "pick") {
        setPageCity(c);
        warm(c);
        // a city taken from the URL becomes the remembered one only when nothing is remembered yet (a "ks"
        // stored while it was a page of its own is no choice now)
        if (!isPageCity(loadCity())) saveCity(c);
      }
      return c;
    })(),
  );
  let others = $state(false);

  function choose(city: City): void {
    saveCity(city);
    setPageCity(city);
    warm(city);
    choice = city;
  }

  /* "Znajdź moje miasto": one coarse fix, asked for by the tap (never on load), picks the city */
  let detect = $state<"idle" | "locating" | "none" | "failed">("idle");
  function detectCity(): void {
    if (!navigator.geolocation) return void (detect = "failed");
    detect = "locating";
    navigator.geolocation.getCurrentPosition(
      (p) => {
        if (choice !== "pick") return;
        const c = cityAt(p.coords.latitude, p.coords.longitude);
        if (c) choose(c);
        else detect = "none";
      },
      () => {
        if (choice === "pick") detect = "failed";
      },
      { maximumAge: 600_000, timeout: 10_000 },
    );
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

{#if choice === "pick"}
  <main class="flex min-h-dvh w-full items-center justify-center bg-bg px-4 py-8">
    <div class="flex w-full max-w-md flex-col gap-6 animate-fade">
      <div class="flex flex-col items-center text-center">
        <img src="/favicon.svg" alt="Unimaps" class="mb-4 h-14 w-14" draggable="false" />
        <h1 class="text-xl font-semibold text-text">Wybierz miasto</h1>
        <p class="mt-1 text-sm text-text-mute">Mapa pojazdów na żywo. Miasto zmienisz później w menu.</p>
      </div>
      <div class="flex flex-col gap-3">
        <button
          type="button"
          onclick={detectCity}
          disabled={detect === "locating"}
          class="tap flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand px-4 text-[15px] font-semibold text-on-brand hover:bg-brand-hi disabled:opacity-60"
        >
          {#if detect === "locating"}
            <span class="h-4 w-4 animate-spin rounded-full border-2 border-on-brand/30 border-t-on-brand" aria-hidden="true"></span>
            Szukam…
          {:else}
            <Icon icon={GpsFixIcon} class="text-[18px]" />
            Znajdź moje miasto
          {/if}
        </button>
        {#if detect === "none" || detect === "failed"}
          <p role="status" class="-mt-1 text-center text-[13px] text-text-mute">
            {detect === "none"
              ? "W Twojej okolicy nie mamy jeszcze żadnego miasta. Wybierz z listy."
              : "Nie udało się ustalić lokalizacji. Wybierz miasto z listy."}
          </p>
        {/if}
        <CityCard id="bb" big onClick={() => choose("bb")} />
        <CityCard id="gzm" big onClick={() => choose("gzm")} />
        {#if others}
          <div class="flex flex-col rounded-2xl border border-hairline bg-surface p-3 animate-fade">
            <OtherCities
              onPick={choose}
              autoFocus
              listClassName="kb-scroll max-h-[min(22rem,50dvh)] overflow-y-auto"
            />
          </div>
        {:else}
          <OthersCard big onClick={() => (others = true)} />
        {/if}
      </div>
    </div>
  </main>
{:else}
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
