/* Chips: one height, never narrower than 40 px. "Off" is a surface pill ringed by the hairline; "on" tightens
   its corners from 18 px to 12 px on the primary's tonal fill (a caller with a line or operator colour paints
   it instead, white text) and leads with a check; `tap` transitions border-radius. The ::after reaches 4 px
   above and below: a 40 px hit area for the 32 px pill. */
export const CHIP =
  "tap relative inline-flex h-8 min-w-10 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap text-[13.5px] font-[550] after:absolute after:inset-x-0 after:-inset-y-1";
export const CHIP_ON = "rounded-xl bg-primary-dim text-primary";
export const CHIP_OFF = "rounded-[18px] bg-surface text-text ring-1 ring-inset ring-hairline hover:bg-surface-2";
export const chip = (on: boolean) => `${CHIP} ${on ? "pl-2 pr-3" : "px-3"} ${on ? CHIP_ON : CHIP_OFF}`;
