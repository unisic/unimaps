<script module lang="ts">
  import { shareUrl } from "@/lib/client/native";

  /** Shares `url` via the native share sheet, else copies it; true when it was copied. */
  export async function share(title: string, url: string): Promise<boolean> {
    // the Android WebView has no navigator.share; the app's own page URL is https://localhost/... The literal define,
    // not NATIVE: behind an imported constant the web build still emits the Capacitor chunk, unreferenced
    if (process.env.UNIMAPS_NATIVE) {
      const { Share } = await import("@capacitor/share");
      try {
        await Share.share({ title, url: shareUrl(url) });
      } catch {
        /* user cancelled the share sheet */
      }
      return false;
    }
    if (navigator.share) {
      try {
        await navigator.share({ title, url });
      } catch {
        /* user cancelled the share sheet */
      }
      return false;
    }
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      /* clipboard blocked: nothing sensible to do */
      return false;
    }
  }
</script>

<script lang="ts">
  /** Shares `path` (resolved against this page), else the page itself (deep-link state keeps it fresh), via
   *  the native share sheet, falling back to clipboard + a 2 s "copied" check. */
  import { onDestroy } from "svelte";

  import Icon from "@/components/Icon.svelte";
  import { CheckIcon, ShareNetworkIcon } from "@/components/icon-paths";
  import IconButton from "@/components/ui/IconButton.svelte";

  let { title, path, grouped = false }: { title: string; path?: string; grouped?: boolean } = $props();
  let copied = $state(false);
  let timer: ReturnType<typeof setTimeout> | null = null;

  onDestroy(() => {
    if (timer) clearTimeout(timer);
  });

  async function onShare() {
    if (!(await share(title, path ? new URL(path, window.location.href).href : window.location.href))) return;
    copied = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      copied = false;
      timer = null;
    }, 2000);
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
