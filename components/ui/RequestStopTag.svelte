<script lang="ts">
  /** A request stop ("na żądanie"): the bus stops only when signalled, so the mark has to be seen. */
  import Icon from "@/components/Icon.svelte";
  import { HandWavingIcon } from "@/components/icon-paths";

  /** `dim`: a stop already passed: faint text and no fill, which holds 4.5:1 on a selected row (opacity did not).
   *  `label`: the hand and the words inline in a line of text (a stop row's subline), no badge. */
  let { dim = false, label = false }: { dim?: boolean; label?: boolean } = $props();
</script>

{#if label}
  <span
    title="Przystanek na żądanie: pomachaj kierowcy albo naciśnij STOP"
    class="whitespace-nowrap {dim ? 'text-text-faint' : 'text-text-mute'}"
    ><Icon icon={HandWavingIcon} class="mr-1 inline align-[-2px] text-[13px]" />na żądanie</span
  >
{:else}
  <!-- the hand alone; the words stay for a screen reader and the hover title -->
  <span
    role="img"
    aria-label="na żądanie"
    title="Przystanek na żądanie: pomachaj kierowcy albo naciśnij STOP"
    class="inline-grid size-5 shrink-0 place-items-center rounded-full text-[13px] {dim
      ? 'text-text-faint'
      : 'bg-late/15 text-late'}"
  >
    <Icon icon={HandWavingIcon} size="1em" />
  </span>
{/if}
