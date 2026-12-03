/* Shared by TopBar, TopBarSearch, VectorBaseLayer and MapApp: the basemap choices, their load status, the search handle. */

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

export type BasemapStatus = "loading" | "ready" | "failed";
export interface TopBarSearchHandle {
  focus: () => void;
  blur: () => void;
  clear: () => void;
}

