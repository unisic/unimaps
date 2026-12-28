/* Shared by TopBar, TopBarSearch, SettingsView, VectorBaseLayer and MapApp: the basemap choices, their load status, the
   search handle, the settings' choices. */
import type { Vehicle } from "@/lib/client/types";
import type { ThemePref } from "@/lib/client/theme";

export type BaseLayerId = "kb" | "dark";

export type BaseLayer =
  | {
      /** the authored MapLibre GL style over OpenFreeMap's tiles (lib/client/mapStyle.ts), one variant per id */
      kind: "vector";
      name: string;
    }
  | {
      /** classic raster XYZ tiles */
      kind: "raster";
      name: string;
      url: string;
      attribution: string;
    };

export const BASE_LAYERS: Record<BaseLayerId, BaseLayer> = {
  kb: {
    kind: "vector",
    name: "Jasna",
  },
  dark: {
    kind: "vector",
    name: "Ciemna",
  },
};

export const RASTER_FALLBACK: Record<BaseLayerId, { url: string; attribution: string; className?: string }> = {
  kb: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution:
      '&copy; współtwórcy <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  },
  dark: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution:
      '&copy; współtwórcy <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    className: "raster-dark-filter",
  },
};

export const LAYER_OPTIONS = (Object.keys(BASE_LAYERS) as BaseLayerId[]).map((id) => ({ id, label: BASE_LAYERS[id].name }));

export const OP_DOT = { kb: "bg-kb", mzk: "bg-mzk", gzm: "bg-gzm", ski: "bg-skibus" } as const;

/** Bielsko-Biała's operator filter. */
export type OperatorFilter = "all" | "kb" | "mzk" | "ski";

/** The filter a Bielsko-Biała vehicle answers to: the Skibus comes in KB's dialect, told apart by its `agency`. */
export const bbOperator = (v: Pick<Vehicle, "operator" | "agency">): OperatorFilter =>
  v.operator === "MZK" ? "mzk" : v.agency === "SKIBUS" ? "ski" : "kb";

export const OPERATOR_OPTIONS: { id: OperatorFilter; label: string; title?: string }[] = [
  { id: "all", label: "Wszyscy" },
  { id: "kb", label: "KB", title: "Komunikacja Beskidzka" },
  { id: "mzk", label: "MZK", title: "MZK Bielsko-Biała" },
  { id: "ski", label: "Skibus", title: "Skibus Szczyrk" },
];

export const THEME_OPTIONS: Array<{ id: ThemePref; label: string }> = [
  { id: "system", label: "Auto" },
  { id: "light", label: "Jasny" },
  { id: "dark", label: "Ciemny" },
];

export type BasemapStatus = "loading" | "ready" | "failed";
export interface TopBarSearchHandle {
  focus: () => void;
  blur: () => void;
  clear: () => void;
}

