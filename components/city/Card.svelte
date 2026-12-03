<script lang="ts">
  import type { Snippet } from "svelte";

  /* one card layout for every row: an icon, a bold name, a muted second line; `big` is the first-screen size.
     A long name ("Rybnik, Jastrzębie-Zdrój i Żory") wraps to two lines; the big card wraps its second line too. */
  let {
    big = false,
    expanded,
    icon,
    name,
    sub,
    trailing,
    onClick,
  }: {
    big?: boolean;
    /** set on a card that opens rows below it */
    expanded?: boolean;
    icon: Snippet;
    name: string;
    sub: string;
    trailing?: Snippet;
    onClick: () => void;
  } = $props();
</script>

<button
  type="button"
  onclick={onClick}
  aria-expanded={expanded}
  class={big
    ? "tap flex w-full items-center gap-4 rounded-2xl border border-hairline bg-surface p-4 text-left hover:bg-surface-2"
    : "tap flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-tint/5"}
>
  {@render icon()}
  <span class="flex min-w-0 flex-1 flex-col">
    <span class="line-clamp-2 font-semibold text-text {big ? 'text-base' : 'text-[13.5px]'}">{name}</span>
    <span class="text-text-mute {big ? 'text-sm' : 'truncate text-[12px]'}">{sub}</span>
  </span>
  {@render trailing?.()}
</button>
