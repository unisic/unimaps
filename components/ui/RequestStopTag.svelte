<script lang="ts">
  /** A request stop ("na żądanie"): the bus stops only when signalled, so the mark has to be seen. */
  import Icon from "@/components/Icon.svelte";
  import { HandWavingIcon } from "@/components/icon-paths";

  /** `dim`: a stop already passed, neutral but still at 4.5:1 (opacity would drop it below) */
  let { dim = false }: { dim?: boolean } = $props();
</script>

<span
  title="Przystanek na żądanie: pomachaj kierowcy albo naciśnij STOP"
  class="inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-[11px] font-semibold leading-4 {dim
    ? 'bg-tint/6 text-text-faint'
    : 'bg-late/15 text-late'}"
>
  <Icon icon={HandWavingIcon} size="1.1em" />
  na żądanie
</span>
