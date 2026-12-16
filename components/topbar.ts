/* Shared by TopBar, TopBarSearch, SettingsView, VectorBaseLayer and MapApp: the basemap choices, their load status, the
   search handle, the settings' choices. */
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
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  },
  dark: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    className: "raster-dark-filter",
  },
};

export const LAYER_OPTIONS = (Object.keys(BASE_LAYERS) as BaseLayerId[]).map((id) => ({ id, label: BASE_LAYERS[id].name }));

export const OP_DOT = { kb: "bg-kb", mzk: "bg-mzk", gzm: "bg-gzm" } as const;

export const OPERATOR_OPTIONS: { id: "all" | "kb" | "mzk"; label: string; title?: string }[] = [
  { id: "all", label: "Wszyscy" },
  { id: "kb", label: "KB", title: "Komunikacja Beskidzka" },
  { id: "mzk", label: "MZK", title: "MZK Bielsko-Biała" },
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

