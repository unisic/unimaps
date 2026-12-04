<script lang="ts">
  /** Shares `path` (resolved against this page), else the page itself (deep-link state keeps it fresh), via
   *  the native share sheet, falling back to clipboard + a 2 s "copied" check. */
  import { onDestroy } from "svelte";

  import Icon from "@/components/Icon.svelte";
  import { CheckIcon, ShareNetworkIcon } from "@/components/icon-paths";
  import IconButton from "@/components/ui/IconButton.svelte";
  import { shareUrl } from "@/lib/client/native";

  let { title, path, grouped = false }: { title: string; path?: string; grouped?: boolean } = $props();
  let copied = $state(false);
  let timer: ReturnType<typeof setTimeout> | null = null;

  onDestroy(() => {
    if (timer) clearTimeout(timer);
  });

  async function onShare() {
    const url = path ? new URL(path, window.location.href).href : window.location.href;
    // the Android WebView has no navigator.share; the app's own page URL is https://localhost/... The literal define,
    // not NATIVE: behind an imported constant the web build still emits the Capacitor chunk, unreferenced
    if (process.env.UNIMAPS_NATIVE) {
      const { Share } = await import("@capacitor/share");
      try {
        await Share.share({ title, url: shareUrl(url) });
      } catch {
        /* user cancelled the share sheet */
      }
      return;
    }
    if (navigator.share) {
      try {
        await navigator.share({ title, url });
      } catch {
        /* user cancelled the share sheet */
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        copied = false;
        timer = null;
      }, 2000);
    } catch {
      /* clipboard blocked: nothing sensible to do */
    }
  }
</script>

<IconButton
  label={copied ? "Skopiowano link" : "Udostępnij"}
  onClick={() => void onShare()}
  pressed={copied}
  {grouped}
>
  {#if copied}
    <Icon icon={CheckIcon} class="animate-pop" />
  {:else}
    <Icon icon={ShareNetworkIcon} />
  {/if}
</IconButton>
