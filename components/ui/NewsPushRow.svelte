<script lang="ts" module>
  import { hasOwnNews } from "@/lib/client/announcements";
  import { getPageCity } from "@/lib/client/city";
  import { NATIVE } from "@/lib/client/native";

  /** The server pushes news for bb and the cities with `news` only; a browser without the Push API (a Safari tab on
   *  iPhone) and the native app never get the switch. */
  export const canNewsPush = (): boolean => !NATIVE && "PushManager" in window && hasOwnNews(getPageCity());
</script>

<script lang="ts">
  import SwitchRow from "@/components/ui/SwitchRow.svelte";
  import { newsPushOn, switchNewsPush } from "@/lib/client/alerts";

  let { shape }: { shape?: string } = $props();

  const city = getPageCity();
  let push = $state(newsPushOn(city));
  let busy = $state(false);
  let hint = $state<string | null>(null);

  async function toggle(): Promise<void> {
    if (busy) return;
    busy = true;
    const prev = push;
    push = !prev;
    hint = null;
    try {
      hint = await switchNewsPush(city, push);
      if (hint) push = prev;
    } finally {
      busy = false;
    }
  }
</script>

<SwitchRow
  checked={push}
  onToggle={() => void toggle()}
  label="Powiadamiaj o utrudnieniach"
  hint={hint ?? "Nowy komunikat, także przy zamkniętej aplikacji"}
  {shape}
/>
