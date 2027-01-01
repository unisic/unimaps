<script lang="ts">
  import { quintOut } from "svelte/easing";
  import { fly } from "svelte/transition";

  import Icon from "@/components/Icon.svelte";
  import { XIcon } from "@/components/icon-paths";
  import { prefersReducedMotion } from "@/lib/client/motion";

  /** Small floating notification: under the TopBar on md+, at the top edge on a phone (its search is at the bottom). Presentational only: the
   *  owner decides persistence (PwaRegister: sticky; MapApp: 6 s auto-clear). */
  let {
    text,
    actionLabel,
    onAction,
    onClose,
    onPause,
    phoneTop = 12,
  }: {
    text: string;
    /** optional action pill (e.g. "Odśwież") */
    actionLabel?: string;
    onAction?: () => void;
    onClose: () => void;
    /** notifies owner while hovered or focused so auto-dismiss pauses */
    onPause?: (paused: boolean) => void;
    /** a phone's offset under the status bar in px: more where a chip row or a search field holds the top edge */
    phoneTop?: number;
  } = $props();

  let hovered = false;
  let focusedWithin = false;
  const syncPause = () => onPause?.(hovered || focusedWithin);
</script>

<!-- The exit is global: the owner's {#if} unmounts it, not a block inside -->
<div
  style:--phone-top="{phoneTop}px"
  out:fly|global={{ y: prefersReducedMotion() ? 0 : -6, duration: 150, easing: quintOut }}
  role="status"
  aria-live="polite"
  onpointerenter={() => {
    hovered = true;
    syncPause();
  }}
  onpointerleave={() => {
    hovered = false;
    syncPause();
  }}
  onfocusin={() => {
    focusedWithin = true;
    syncPause();
  }}
  onfocusout={(e) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      focusedWithin = false;
      syncPause();
    }
  }}
  class="surface fixed left-1/2 top-[calc(env(safe-area-inset-top,0px)+0.75rem+60px)] z-[1100] flex w-max max-w-[min(400px,calc(100vw-24px))] -translate-x-1/2 items-center gap-2 rounded-[20px] py-1.5 pl-4 pr-1.5 text-[13px] text-text animate-drop max-md:top-[calc(env(safe-area-inset-top,0px)+var(--phone-top))]"
>
  <span class="min-w-0 flex-1 leading-snug">{text}</span>
  {#if actionLabel && onAction}
    <button
      type="button"
      onclick={onAction}
      class="tap min-h-10 shrink-0 rounded-xl bg-text px-3 text-[12px] font-semibold text-bg hover:opacity-90"
    >
      {actionLabel}
    </button>
  {/if}
  <button
    type="button"
    aria-label="Zamknij powiadomienie"
    onclick={onClose}
    class="tap grid h-10 w-10 shrink-0 place-items-center rounded-xl text-[15px] text-text-mute hover:bg-tint/8 hover:text-text"
  >
    <Icon icon={XIcon} />
  </button>
</div>
