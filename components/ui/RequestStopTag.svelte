<script lang="ts">
  /** A request stop ("na żądanie"): the bus stops only when signalled, so the mark has to be seen. */
  import Icon from "@/components/Icon.svelte";
  import { HandWavingIcon } from "@/components/icon-paths";

  /** `dim`: a stop already passed: faint text and no fill, which holds 4.5:1 on a selected row (opacity did not) */
  let { dim = false }: { dim?: boolean } = $props();
</script>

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
