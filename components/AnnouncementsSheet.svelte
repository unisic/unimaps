<script lang="ts">
  import { onMount } from "svelte";

  import BottomSheet from "@/components/BottomSheet.svelte";
  import Icon from "@/components/Icon.svelte";
  import { ArrowLeftIcon, CaretDownIcon, CaretUpIcon, WarningCircleIcon } from "@/components/icon-paths";
  import EmptyState from "@/components/ui/EmptyState.svelte";
  import ErrorState from "@/components/ui/ErrorState.svelte";
  import SkeletonRows from "@/components/ui/SkeletonRows.svelte";
  import SwitchRow from "@/components/ui/SwitchRow.svelte";
  import { newsPushOn, switchNewsPush } from "@/lib/client/alerts";
  import {
    announcementsOf,
    hasOwnNews,
    otherLineAnnouncements,
    refreshAnnouncementsIfStale,
    tripAnnouncements,
    type SourcedAnnouncement,
    type TripAlerts,
  } from "@/lib/client/announcements";
  import { CITY, getPageCity } from "@/lib/client/city";
  import { NATIVE } from "@/lib/client/native";

  /** A trip's disruptions: its own alerts, then its operator's announcements that concern its line (delays,
   *  detours), those about other lines one tap away. Opened from the trip's ⋮ menu and mounted only while open, like StopView/TripView. */
  let { desktop, onClose, trip }: { desktop: boolean; onClose: () => void; trip: TripAlerts } = $props();

  const city = getPageCity();
  const ann = announcementsOf(city);
  const { alerts, network, line, rail, operator } = $derived(trip);
  /* whose notices these are, by the name riders know */
  const source = $derived(
    operator === "KB"
      ? "Komunikacja Beskidzka"
      : operator === "MZK"
        ? "MZK Bielsko-Biała"
        : (operator ?? CITY[network].news ?? CITY[network].name),
  );
  /* the server pushes news for bb and the cities with `news` only (/api/push/news), never the rail overlay's; the
     native app has no web push */
  const showPush = $derived(!NATIVE && network === city && hasOwnNews(network));
  const items = $derived(tripAnnouncements(ann.items, trip));
  /* the notices naming the line come first and are the ones the trip menu counts; the operator's general ones follow */
  const lineItems = $derived(items.filter((a) => a.lines?.length));
  const netItems = $derived(items.filter((a) => !a.lines?.length));
  const otherItems = $derived(otherLineAnnouncements(ann.items, trip));
  let othersOpen = $state(false);
  /* the trip's feed failed with nothing loaded before: retry, never "no disruptions" */
  const status = $derived(ann.status === "ready" && ann.failed.includes(network) ? "error" : ann.status);
  let push = $state(newsPushOn(city));
  let pushBusy = $state(false);
  let pushHint = $state<string | null>(null);

  onMount(() => {
    refreshAnnouncementsIfStale();
  });

  async function togglePush(): Promise<void> {
    if (pushBusy) return;
    pushBusy = true;
    const prev = push;
    const on = !prev;
    push = on;
    pushHint = null;
    try {
      pushHint = await switchNewsPush(city, on);
      if (pushHint) push = prev;
    } finally {
      pushBusy = false;
    }
  }
</script>

{#snippet notices(list: SourcedAnnouncement[])}
  <ul class="stagger grouped mx-3 mb-4">
    {#each list as a (`${a.id}-${a.rev}`)}
      <li class="px-4 py-3">
        <!-- upstream marks headlines with markdown **bold**; the odd split parts are the bold runs -->
        <p class="max-w-[65ch] whitespace-pre-line text-[13.5px] leading-relaxed text-text">{#each a.content_markdown.split(/\*\*([\s\S]+?)\*\*/) as part, i (i)}{#if i % 2}<strong class="font-semibold">{part}</strong>{:else}{part}{/if}{/each}</p>
        {#if a.url}
          <a
            href={a.url}
            target="_blank"
            rel="noopener"
            class="-mb-2 inline-flex min-h-10 items-center text-[13px] font-medium text-primary hover:underline"
          >
            Pełna treść
          </a>
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

<BottomSheet {desktop} {onClose} ariaLabel="Utrudnienia w ruchu">
  {#snippet header()}
    <header class="pb-3 pl-3 pr-4 pt-2 md:pt-4">
      <!-- always opened over a trip: the one way out is back to it, TripView's tonal back button -->
      <div class="flex items-center gap-2.5">
        <button
          type="button"
          onclick={onClose}
          aria-label="Wróć do kursu"
          title="Wróć do kursu"
          class="tap grid size-10 shrink-0 place-items-center rounded-full bg-surface-2 text-[19px] text-text transition-colors duration-150 ease-out-soft hover:bg-surface-3"
        >
          <Icon icon={ArrowLeftIcon} />
        </button>
        <div class="min-w-0 flex-1">
          <h2 class="truncate text-[22px] font-semibold leading-tight tracking-tight text-text">Utrudnienia</h2>
          <p class="mt-0.5 text-[12px] text-text-faint">
            {source}
          </p>
        </div>
      </div>
    </header>
  {/snippet}
  <div
    class="kb-scroll h-full overflow-y-auto"
    style:padding-bottom="calc(env(safe-area-inset-bottom, 0px) + 1.25rem)"
  >
    {#if showPush}
      <!-- overflow-hidden: SwitchRow's own 12 px press tint stays inside the 16 px card -->
      <div class="mx-3 mb-3 overflow-hidden rounded-2xl bg-surface-2">
        <SwitchRow
          checked={push}
          onToggle={() => void togglePush()}
          label="Powiadamiaj o utrudnieniach"
          hint={pushHint ?? "Powiadomienie o nowym komunikacie, także przy zamkniętej aplikacji."}
        />
      </div>
    {/if}
    {#if alerts.length}
      <h3 class="mb-2 px-4 text-[12px] font-medium text-text-faint">{rail ? "Ten pociąg" : "Ten kurs"}</h3>
      <ul class="grouped mx-3 mb-4">
        {#each alerts as text, i (i)}
          <li class="flex items-start gap-2 bg-late/10 px-4 py-3 text-[13.5px] text-late">
            <Icon icon={WarningCircleIcon} class="mt-0.5 shrink-0 text-[15px]" />
            {text}
          </li>
        {/each}
      </ul>
    {/if}
    {#if status === "error"}
      <ErrorState message="Nie udało się pobrać komunikatów przewoźnika." onRetry={ann.refresh} />
    {:else if status === "ready" && items.length === 0}
      {#if !alerts.length}<EmptyState text={`Brak komunikatów dla linii ${line}.`} />{/if}
    {:else if status === "ready"}
      {#if lineItems.length}
        <h3 class="mb-2 px-4 text-[12px] font-medium text-text-faint">Linia {line}</h3>
        {@render notices(lineItems)}
      {/if}
      {#if netItems.length}
        {#if alerts.length || lineItems.length}
          <h3 class="mb-2 px-4 text-[12px] font-medium text-text-faint">Komunikaty przewoźnika</h3>
        {/if}
        {@render notices(netItems)}
      {/if}
    {:else}
      <SkeletonRows />
    {/if}
    {#if status === "ready" && otherItems.length}
      <div class="mb-2 flex justify-center px-4">
        <button
          type="button"
          aria-expanded={othersOpen}
          onclick={() => (othersOpen = !othersOpen)}
          class="tap inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-[12.5px] font-medium text-text-mute hover:bg-tint/5 hover:text-text"
        >
          <Icon icon={othersOpen ? CaretUpIcon : CaretDownIcon} class="text-[12px]" />
          {othersOpen ? "Ukryj inne linie" : `Pokaż inne linie (${otherItems.length})`}
        </button>
      </div>
      {#if othersOpen}{@render notices(otherItems)}{/if}
    {/if}
  </div>
</BottomSheet>
