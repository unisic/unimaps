/* Chips: one height, one radius. "On" is filled with the brand, so it differs from "off" by more than hue.
   The ::after reaches 4 px above and below: a 40 px hit area for the 32 px pill. */
export const CHIP =
  "tap relative inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full text-[12px] font-medium after:absolute after:inset-x-0 after:-inset-y-1";
export const CHIP_ON = "bg-brand text-on-brand";
export const CHIP_OFF = "bg-tint/6 text-text-mute hover:bg-tint/10 hover:text-text";
export const chip = (on: boolean) => `${CHIP} px-3 ${on ? CHIP_ON : CHIP_OFF}`;
