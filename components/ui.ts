/* Chips: one height, one radius, never narrower than 40 px. "On" is the pressed IconButton's accent on its dim fill,
   ringed, so it differs from "off" by more than hue while a line's dot or badge inside still reads. The ::after
   reaches 4 px above and below: a 40 px hit area for the 32 px pill. */
export const CHIP =
  "tap relative inline-flex h-8 min-w-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full text-[12px] font-medium after:absolute after:inset-x-0 after:-inset-y-1";
export const CHIP_ON = "bg-primary-dim text-primary ring-1 ring-inset ring-primary";
export const CHIP_OFF = "bg-tint/6 text-text-mute hover:bg-tint/10 hover:text-text";
export const chip = (on: boolean) => `${CHIP} px-3 ${on ? CHIP_ON : CHIP_OFF}`;
