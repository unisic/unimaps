<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    label,
    onClick,
    children,
    pressed,
    grouped = false,
  }: {
    label: string;
    onClick: () => void;
    children: Snippet;
    /** for toggle buttons (adds aria-pressed and keeps the icon colored) */
    pressed?: boolean;
    /** in a header's gap-free button group: a 40 px circle on a phone, its ::after keeps the hit area 44 px tall */
    grouped?: boolean;
  } = $props();
</script>

<!-- the 36 px size only under a mouse: a touch tablet keeps 44 -->
<button
  type="button"
  onclick={onClick}
  aria-label={label}
  title={label}
  aria-pressed={pressed}
  class="tap grid h-11 w-11 shrink-0 place-items-center rounded-full text-[18px] hover:bg-tint/8 hover:text-text pointer-fine:md:h-9 pointer-fine:md:w-9 {grouped
    ? 'relative after:absolute after:inset-x-0 after:-inset-y-0.5 max-md:h-10 max-md:w-10'
    : ''} {pressed ? 'text-primary' : 'text-text-mute'}"
>
  {@render children()}
</button>
