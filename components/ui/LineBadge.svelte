<script lang="ts">
  import type { City } from "@/lib/client/city";
  import { operatorColor } from "@/lib/client/format";

  /** Colored line-number pill, size-adjustable. `city`: the line's network when it is not the page's (a region journey's leg);
   *  `agency`: a merged city's operator (the wire's `agency`). */
  let {
    line,
    big = false,
    operator,
    city,
    agency,
  }: { line: string; big?: boolean; operator?: "KB" | "MZK" | "GZM"; city?: City; agency?: string } = $props();
</script>

<span
  class="flex shrink-0 items-center justify-center whitespace-nowrap rounded-lg font-semibold tabular-nums tracking-tight text-white {big
    ? 'h-8 min-w-11 px-2 text-[15px]'
    : 'h-7 min-w-9 px-1.5 text-[12px]'}"
  style:background={operatorColor(operator, line, city, agency)}>{line}</span>
