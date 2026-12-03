<script lang="ts" generics="T extends string">
  import type { Snippet } from "svelte";

  /** Radio group drawn as one pill track; the checked segment lifts onto surface-3. */
  let {
    label,
    value,
    options,
    onChange,
    lead,
  }: {
    label: string;
    value: T;
    options: readonly { id: T; label: string; title?: string }[];
    onChange: (id: T) => void;
    /** drawn before an option's label */
    lead?: Snippet<[T]>;
  } = $props();
  const at = $derived(options.findIndex((o) => o.id === value));
  /** a switch made from the keyboard moves the thumb without a slide; a pointer press brings the slide back */
  let instant = $state(false);

  function onKeyDown(e: KeyboardEvent, idx: number) {
    instant = true;
    let next = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (idx + 1) % options.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (idx - 1 + options.length) % options.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = options.length - 1;
    if (next < 0) return;
    e.preventDefault();
    onChange(options[next].id);
    const parent = (e.currentTarget as HTMLElement).parentElement;
    parent?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
  }
</script>

<!-- the thumb slides to the checked segment (StopView's tab thumb); segments are flex-1, so one segment = the thumb's width;
     a segment's ::after fills the track's 4 px padding above and below: a 40 px hit area -->
<div class="relative flex rounded-full bg-tint/5 p-1" role="radiogroup" aria-label={label}>
  {#if at >= 0}
    <span
      class="absolute inset-y-1 left-1 rounded-full bg-surface-3 shadow-sm transition-transform ease-spring {instant
        ? 'duration-0'
        : 'duration-200'}"
      style:width="calc((100% - 8px) / {options.length})"
      style:transform="translateX({at * 100}%)"
      aria-hidden="true"
    ></span>
  {/if}
  {#each options as o, idx (o.id)}
    {@const on = value === o.id}
    <button
      type="button"
      role="radio"
      tabindex={on || (at < 0 && idx === 0) ? 0 : -1}
      aria-checked={on}
      title={o.title}
      onpointerdown={() => (instant = false)}
      onclick={() => onChange(o.id)}
      onkeydown={(e) => onKeyDown(e, idx)}
      class="tap relative inline-flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-1.5 text-[12.5px] after:absolute after:inset-x-0 after:-inset-y-1 {on
        ? 'font-semibold text-text'
        : 'font-medium text-text-mute hover:text-text'}"
    >
      {@render lead?.(o.id)}
      <span class="truncate">{o.label}</span>
    </button>
  {/each}
</div>
