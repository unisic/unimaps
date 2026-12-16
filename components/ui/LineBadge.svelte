<script lang="ts">
  import type { City } from "@/lib/client/city";
  import { operatorColor } from "@/lib/client/format";

  /** Colored line-number pill, size-adjustable. `city`: the line's network when it is not the page's (a region journey's leg);
   *  `agency`: a merged city's operator (the wire's `agency`). */
  let {
    line,
    big = false,
    xl = false,
    operator,
    city,
    agency,
  }: { line: string; big?: boolean; xl?: boolean; operator?: "KB" | "MZK" | "GZM"; city?: City; agency?: string } = $props();
</script>

<span
  class="flex shrink-0 items-center justify-center whitespace-nowrap font-semibold tabular-nums tracking-tight text-white {xl
    ? 'h-[38px] min-w-[50px] rounded-[10px] px-2.5 text-[18px]'
    : big
      ? 'h-8 min-w-11 rounded-lg px-2 text-[15px]'
      : 'h-7 min-w-9 rounded-lg px-1.5 text-[12px]'}"
  style:background={operatorColor(operator, line, city, agency)}>{line}</span>
