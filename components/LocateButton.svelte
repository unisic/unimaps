<script lang="ts">
  import Icon from "@/components/Icon.svelte";
  import { GpsFixIcon, GpsSlashIcon } from "@/components/icon-paths";
  import type { GeoStatus } from "@/components/hooks.svelte";

  /**
   * Floating "locate me" control: bottom right on a phone (glass, like the tab bar), above the desktop zoom control.
   * Reflects the geolocation status: spinner while acquiring, filled accent glyph
   * while the map follows the blue dot, outlined accent glyph when the dot is live
   * but a drag ended following, crossed-out danger glyph if permission was denied.
   */
  let {
    status,
    following,
    onLocate,
  }: {
    status: GeoStatus;
    /** the map pans to every fix (a drag ends it) */
    following: boolean;
    onLocate: () => void;
  } = $props();

  const active = $derived(status === "active");
  const denied = $derived(status === "denied");
  const error = $derived(status === "error");
</script>

<!-- a denied or failed state goes into the name, starting with the visible "Lokalizacja": title is not reliably announced.
     md+ spells .surface out: that class is unlayered CSS, a phone's glass utility could not override it -->
<button
  type="button"
  onclick={onLocate}
  aria-pressed={following}
  title={denied
    ? "Brak zgody na lokalizację. Włącz ją w ustawieniach przeglądarki"
    : error
      ? "Lokalizacja niedostępna"
      : following
        ? "Wyłącz lokalizację"
        : "Śledź moją lokalizację"}
  aria-label={denied ? "Lokalizacja: brak zgody. Włącz ją w ustawieniach przeglądarki" : error ? "Lokalizacja niedostępna" : undefined}
  class="tap pointer-events-auto flex h-14 w-14 items-center justify-center gap-1.5 rounded-[18px] text-[24px] shadow-[var(--shadow-float)] max-md:glass max-md:ring-1 max-md:ring-hairline max-md:ring-inset md:h-11 md:w-auto md:rounded-full md:border md:border-hairline md:bg-surface md:pr-3.5 md:pl-3 md:text-[20px] {active
    ? 'text-primary'
    : denied || error
      ? 'text-danger'
      : 'text-text-mute hover:text-text'}"
>
  {#if status === "locating"}
    <span class="grid h-6 w-6 place-items-center md:h-5 md:w-5" aria-hidden="true">
      <span class="h-5 w-5 animate-spin rounded-full border-2 border-surface-3 border-t-primary md:h-4 md:w-4"></span>
    </span>
  {:else if denied || error}
    <Icon icon={GpsSlashIcon} />
  {:else}
    <Icon icon={GpsFixIcon} weight={following ? "fill" : "bold"} />
  {/if}
  <span class="text-[13px] font-medium max-md:sr-only">Lokalizacja</span>
</button>
