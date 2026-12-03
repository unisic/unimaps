<script lang="ts">
  import Icon from "@/components/Icon.svelte";
  import { ArrowsClockwiseIcon } from "@/components/icon-paths";

  let { onRetry, message }: { onRetry: () => void; message?: string } = $props();
</script>

<div class="px-6 py-6 text-center animate-fade">
  <p class="text-[13px] text-text-mute">{message ?? "Nie udało się pobrać danych."}</p>
  <button
    type="button"
    onclick={onRetry}
    class="tap mt-4 inline-flex h-10 items-center gap-1.5 rounded-full bg-tint/8 px-4 text-[13px] font-medium text-text hover:bg-tint/12"
  >
    <Icon icon={ArrowsClockwiseIcon} />
    Spróbuj ponownie
  </button>
</div>
