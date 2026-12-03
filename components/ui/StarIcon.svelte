<script lang="ts">
  /** Favorite star, filled when active; pops only when toggled on, never on mount. */
  import Icon from "@/components/Icon.svelte";
  import { StarIcon } from "@/components/icon-paths";

  let { filled = false }: { filled?: boolean } = $props();
  // svelte-ignore state_referenced_locally
  let prev = filled;
  let pop = $state(false);
  $effect(() => {
    if (filled && !prev) pop = true;
    else if (!filled) pop = false;
    prev = filled;
  });
</script>

<Icon icon={StarIcon} weight={filled ? "fill" : "bold"} class={pop ? "animate-pop" : undefined} />
