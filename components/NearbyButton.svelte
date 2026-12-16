<script lang="ts">
  import Icon from "@/components/Icon.svelte";
  import { PersonSimpleWalkIcon } from "@/components/icon-paths";

  /** "W pobliżu", third in the desktop LocateButton / RouteButton column; shown only while located. A phone has
   *  TopBar's chip instead. */
  let { onClick }: { onClick: () => void } = $props();
</script>

<button
  type="button"
  onclick={onClick}
  aria-label="Odjazdy w pobliżu"
  title="Odjazdy w pobliżu"
  class="surface tap pointer-events-auto flex h-11 w-11 items-center justify-center gap-1.5 rounded-full text-[20px] text-text-mute hover:text-text max-md:hidden md:w-auto md:pr-3.5 md:pl-3"
>
  <Icon icon={PersonSimpleWalkIcon} />
  <span class="text-[13px] font-medium max-md:sr-only">W pobliżu</span>
</button>
