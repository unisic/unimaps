<script lang="ts">
  import { onMount } from "svelte";

  import BottomSheet from "@/components/BottomSheet.svelte";
  import Icon from "@/components/Icon.svelte";
  import { MegaphoneSimpleIcon, WarningCircleIcon, XIcon } from "@/components/icon-paths";
  import EmptyState from "@/components/ui/EmptyState.svelte";
  import ErrorState from "@/components/ui/ErrorState.svelte";
  import IconButton from "@/components/ui/IconButton.svelte";
  import SkeletonRows from "@/components/ui/SkeletonRows.svelte";
  import SwitchRow from "@/components/ui/SwitchRow.svelte";
  import { newsPushOn, setNewsPush } from "@/lib/client/alerts";
  import {
    announcementsOf,
    hasOwnNews,
    refreshAnnouncementsIfStale,
    tripAnnouncements,
    type TripAlerts,
  } from "@/lib/client/announcements";
  import { CITY, getPageCity } from "@/lib/client/city";

  /** A trip's disruptions: its own alerts, then its network's carrier announcements that concern its line (delays,
   *  detours). Opened from the trip's ⋮ menu and mounted only while open, like StopView/TripView. */
  let { desktop, onClose, trip }: { desktop: boolean; onClose: () => void; trip: TripAlerts } = $props();

  const city = getPageCity();
  const ann = announcementsOf(city);
  const { alerts, network, rail } = $derived(trip);
  /* the server pushes news for bb and the cities with `news` only (/api/push/news), never the rail overlay's */
  const showPush = $derived(network === city && hasOwnNews(network));
  const items = $derived(tripAnnouncements(ann.items, trip));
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
      if (on && typeof Notification !== "undefined" && Notification.permission === "default") {
        await Notification.requestPermission();
      }
      const ok = await setNewsPush(city, on);
      if (!ok) {
        push = prev;
        if (on) {
          pushHint =
            typeof Notification !== "undefined" && Notification.permission === "denied"
              ? "Powiadomienia są zablokowane w ustawieniach przeglądarki."
              : "Powiadomienia push nie działają w tej przeglądarce (na iPhonie dodaj aplikację do ekranu początkowego).";
        } else {
          pushHint = "Nie udało się wyłączyć powiadomień. Spróbuj ponownie.";
        }
      }
    } finally {
      pushBusy = false;
    }
  }
</script>

<BottomSheet {desktop} {onClose} ariaLabel="Utrudnienia w ruchu">
  {#snippet header()}
    <header class="px-4 pb-3 pt-2 md:pt-4">
      <div class="flex items-center gap-3">
        <span class="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-tint/6 text-[18px] text-text-mute">
          <Icon icon={MegaphoneSimpleIcon} />
        </span>
        <div class="min-w-0 flex-1">
          <h2 class="truncate text-[17px] font-semibold leading-tight tracking-tight text-text">Utrudnienia</h2>
          <p class="mt-0.5 text-[12px] text-text-faint">
            {CITY[network].news ?? CITY[network].name}
          </p>
        </div>
        <IconButton label="Zamknij komunikaty" onClick={onClose}>
          <Icon icon={XIcon} />
        </IconButton>
      </div>
    </header>
  {/snippet}
  <div
    class="kb-scroll h-full overflow-y-auto px-4 animate-fade"
    style:padding-bottom="calc(env(safe-area-inset-bottom, 0px) + 1.25rem)"
  >
    {#if showPush}
      <div class="mb-3 rounded-xl bg-tint/4">
        <SwitchRow
          checked={push}
          onToggle={() => void togglePush()}
          label="Powiadamiaj o utrudnieniach"
          hint={pushHint ?? "Powiadomienie o nowym komunikacie, także przy zamkniętej aplikacji."}
        />
      </div>
    {/if}
    {#if alerts.length}
      <h3 class="mb-2 text-[12px] font-medium text-text-faint">{rail ? "Ten pociąg" : "Ten kurs"}</h3>
      <ul class="mb-4 space-y-2">
        {#each alerts as text, i (i)}
          <li class="flex items-start gap-2 rounded-xl bg-late/10 px-3 py-2 text-[13px] text-late">
            <Icon icon={WarningCircleIcon} class="mt-0.5 shrink-0 text-[14px]" />
            {text}
          </li>
        {/each}
      </ul>
    {/if}
    {#if status === "error"}
      <ErrorState message="Nie udało się pobrać komunikatów przewoźnika." onRetry={ann.refresh} />
    {:else if status === "ready" && items.length === 0}
      {#if !alerts.length}<EmptyState text="Brak komunikatów o utrudnieniach." />{/if}
    {:else if status === "ready"}
      {#if alerts.length}<h3 class="mb-2 text-[12px] font-medium text-text-faint">Komunikaty przewoźnika</h3>{/if}
      <ul class="stagger space-y-2">
        {#each items as a (`${a.id}-${a.rev}`)}
          <li class="rounded-xl bg-tint/4 px-4 py-3.5">
            <!-- upstream marks headlines with markdown **bold**; the odd split parts are the bold runs -->
            <p class="max-w-[65ch] whitespace-pre-line text-[13.5px] leading-relaxed text-text">{#each a.content_markdown.split(/\*\*([\s\S]+?)\*\*/) as part, i (i)}{#if i % 2}<strong class="font-semibold">{part}</strong>{:else}{part}{/if}{/each}</p>
            {#if a.url}
              <a
                href={a.url}
                target="_blank"
                rel="noopener"
                class="mt-2 inline-block text-[13px] font-medium text-primary hover:underline"
              >
                Pełna treść
              </a>
            {/if}
          </li>
        {/each}
      </ul>
    {:else}
      <SkeletonRows />
    {/if}
  </div>
</BottomSheet>
