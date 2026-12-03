<script lang="ts">
  import Icon from "@/components/Icon.svelte";
  import { PathIcon } from "@/components/icon-paths";

  /**
   * Floating button for connection search / journey planning.
   * Matches LocateButton positioning and style.
   */
  let { onClick }: { onClick: () => void } = $props();
</script>

<button
  type="button"
  onclick={onClick}
  aria-label="Wyszukaj połączenie"
  title="Wyszukaj połączenie"
  class="surface tap pointer-events-auto flex h-11 w-11 items-center justify-center gap-1.5 rounded-full text-[20px] text-text-mute hover:text-text md:w-auto md:pr-3.5 md:pl-3"
>
  <Icon icon={PathIcon} />
  <span class="text-[13px] font-medium max-md:sr-only">Połączenie</span>
</button>
