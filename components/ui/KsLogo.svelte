<script lang="ts">
  /** Koleje Śląskie's four-bar logo (public/ks-logo.svg) inline: its black bar takes the text colour, so it stays
   *  visible on the dark theme. */
  let { class: cls = "" }: { class?: string } = $props();

  const BAR =
    "M2.6 172.3L98.4 50.7C132.8 16 165.1-1.3 210.5 0.2C220.2 0.6 243.7 2.8 243.7 2.8L241.1 2.3L145.2 123.9C110.9 158.7 78.5 175.9 33.1 174.4C23.4 174 0 171.8 0 171.8Z";
  const FILLS = ["#f9b129", "#539f3b", "#0097cc", "var(--color-text)"];
</script>

<svg viewBox="0 0 694 175" class={cls} aria-hidden="true">
  {#each FILLS as fill, i (i)}<path d={BAR} transform="translate({150 * i} 0)" style:fill />{/each}
</svg>
