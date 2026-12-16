<script lang="ts">
  import Icon from "@/components/Icon.svelte";
  import { PathIcon } from "@/components/icon-paths";

  /**
   * The desktop column's connection search, LocateButton's surface style. A phone has none: its route disc ends the
   * tab bar (BottomNav). Its name is the visible label (WCAG 2.5.3).
   */
  let { onClick }: { onClick: () => void } = $props();
</script>

<button
  type="button"
  onclick={onClick}
  title="Wyszukaj połączenie"
  class="tap pointer-events-auto flex h-11 items-center justify-center gap-1.5 rounded-full border border-hairline bg-surface pr-3.5 pl-3 text-[20px] text-text-mute shadow-[var(--shadow-float)] hover:text-text max-md:hidden"
>
  <Icon icon={PathIcon} />
  <span class="text-[13px] font-medium">Połączenie</span>
</button>
