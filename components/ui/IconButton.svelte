<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    label,
    onClick,
    children,
    pressed,
  }: {
    label: string;
    onClick: () => void;
    children: Snippet;
    /** for toggle buttons (adds aria-pressed and keeps the icon colored) */
    pressed?: boolean;
  } = $props();
</script>

<!-- 40 x 44 on touch, so a header's buttons sit in one gap-free group; the 36 px size only under a mouse -->
<button
  type="button"
  onclick={onClick}
  aria-label={label}
  title={label}
  aria-pressed={pressed}
  class="tap grid h-11 w-10 shrink-0 place-items-center rounded-full text-[18px] hover:bg-tint/8 hover:text-text pointer-fine:md:h-9 pointer-fine:md:w-9 {pressed
    ? 'text-primary'
    : 'text-text-mute'}"
>
  {@render children()}
</button>
