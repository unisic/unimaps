/**
 * High-DPI 2D Canvas renderer for stop and railway station markers (shown from STOP_MIN_ZOOM = 15).
 *
 * Replaces up to ~460 DOM `L.Marker`s (~4,600 DOM nodes, 460 GPU composited layers) and an O(N) scan
 * over 7,500+ stops per pan with:
 *  - A `SpatialGrid` for O(visible) viewport queries (~0.03 ms);
 *  - A byte-bounded LRU offscreen sprite cache keyed by stop visual appearance (violet bus stop, teal
 *    tram stop, rounded-square station sign, `/rail-station.svg`, and zbiorkom pole number badge), built in
 *    device pixels and blitted 1:1; direction carets with white halo stroke are drawn per stop;
 *  - One single `<canvas>` in pane `stopsCanvas` (z-index 590, just under `markerPane` 600 and
 *    `fleetVehicles` 610), moving at GPU speed during pans with 0 ms JS;
 *  - Accurate click/tap, desktop hover highlight + `kb-tooltip`, and long-press suppression.
 *
 * CLIENT-ONLY: imports leaflet; reach only from client trees.
 */
import L from "leaflet";

import { registerCanvasHitLayer } from "./canvasHit";
import { CITY, cityOfId } from "./city";
import { blitOrigin, snapPad, SpriteLru, spriteBox } from "./canvasSprite";
import { getDevicePerf, onPixelRatioChange } from "./devicePerf";
import { displayStopName, isBusStation, STOP_COLOR, TRAM_STOP_COLOR } from "./format";
import { PH_CARET_UP_FILL } from "./leafletIcons";
import { mercatorScale, projectMercator, type PixelPoint } from "./mercator";
import { buildSpatialGrid, type SpatialGrid } from "./spatialGrid";
import { BUS_GLYPH, TRAM_GLYPH } from "./stopGlyphs";
import type { Stop } from "./types";
import { MAX_PICK, stopsAt } from "./vehicleHits";
import { agencyStyle } from "../shared/cities";
import { gzmStopKey } from "../shared/gzm-stop-key";

export const STOP_MIN_ZOOM = 15;
/** zbiorkom pole numbers over the markers from this zoom: below it they bury the stops of a dense centre */
const POLE_MIN_ZOOM = 17;
const STOPS_PANE = "stopsCanvas";
const STOPS_PANE_Z = "590";
const DEG2RAD = Math.PI / 180;
const TAU = Math.PI * 2;
const FONT_STACK = '"Geist", ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif';

interface StopSprite {
  canvas: HTMLCanvasElement;
  /** disc centre inside the sprite (device px) */
  ax: number;
  ay: number;
  hitR: number;
  color: string;
  /** a regular stop: its `dirs` carets are drawn around the disc */
  carets: boolean;
}

interface DrawnStop {
  stop: Stop;
  cx: number;
  cy: number;
  hitR: number;
}

let busPath: Path2D | null = null;
let tramPath: Path2D | null = null;
let caretPath: Path2D | null = null;

function ensureStopPaths(): void {
  if (busPath) return;
  busPath = new Path2D(BUS_GLYPH);
  tramPath = new Path2D(TRAM_GLYPH);
  caretPath = new Path2D(PH_CARET_UP_FILL);
}

/** Disc radius of a regular stop (CSS px); its white ring sits just outside. */
const STOP_R = 10.5;

/** A white stop glyph (`stopGlyphs.ts`, 960-unit box) in a box of `size` CSS px centred on (x, y). */
function fillGlyph(g: CanvasRenderingContext2D, glyph: Path2D, x: number, y: number, size: number): void {
  g.save();
  g.translate(x - size / 2, y - size / 2);
  g.scale(size / 960, size / 960);
  g.translate(0, 960);
  g.fillStyle = "#ffffff";
  g.fill(glyph);
  g.restore();
}

let railImg: HTMLImageElement | null = null;
let railImgReady = false;
const railImgWaiters = new Set<() => void>();

function ensureRailStationImg(): HTMLImageElement | null {
  if (railImg) return railImgReady ? railImg : null;
  const img = new Image();
  img.decoding = "async";
  img.onload = () => {
    railImgReady = true;
    for (const cb of railImgWaiters) cb();
  };
  img.src = "/rail-station.svg";
  railImg = img;
  return null;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** The direction caret beside a disc centred at device px (x, y), `deg` the stop's main bearing (`dirs[0]`: one arrow,
 *  a second one for the other way's few courses read as clutter); per stop, as a bearing in the sprite key gave nearly
 *  every pole its own sprite. */
function drawCaret(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, deg: number, color: string): void {
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineWidth = 44;
  ctx.strokeStyle = "#ffffff";
  ctx.fillStyle = color;
  ctx.translate(x, y);
  ctx.scale(r, r);
  ctx.rotate(deg * DEG2RAD);
  // flush outside the disc's ring
  ctx.translate(-5, -(STOP_R + 1 + 6.5));
  // viewBox="32 60 192 116" into 10x7 px
  ctx.scale(10 / 192, 7 / 116);
  ctx.translate(-32, -60);
  ctx.stroke(caretPath!);
  ctx.fill(caretPath!);
  ctx.restore();
}


/** An element, never a string: Leaflet writes a string tooltip as innerHTML, and stop names come from the feeds. */
function buildStopTooltip(s: Stop): HTMLElement {
  const opBadge =
    s.operator === "BOTH"
      ? " · KB + MZK"
      : s.operator === "MZK"
        ? " · MZK"
        : s.operator === "GZM"
          ? ` · ${agencyStyle(cityOfId(s.id), s.agency)?.name ?? CITY[cityOfId(s.id)].name}`
          : s.agency
            ? ` · ${agencyStyle("bb", s.agency)?.name ?? s.agency}`
            : s.skibus
              ? " · KB + Skibus"
              : " · KB";
  const label = document.createElement("span");
  label.textContent = `${displayStopName(s.name)}${s.symbol ? ` (${s.symbol})` : ""}${opBadge}`;
  return label;
}

export class StopsCanvasRenderer {
  private readonly map: L.Map;
  private readonly perf = getDevicePerf();
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly measureCtx: CanvasRenderingContext2D | null;
  private readonly sprites = new SpriteLru<StopSprite>(this.perf.spriteCacheBytes);
  private readonly pt: PixelPoint = { x: 0, y: 0 };

  private grid: SpatialGrid<Stop> = buildSpatialGrid([]);
  private visible = true;
  private only: Stop | null = null;
  private onSelect: (s: Stop) => void = () => {};
  private drawn: DrawnStop[] = [];
  private drawnCount = 0;

  private topLeft = L.point(0, 0);
  private cssW = 0;
  private cssH = 0;
  private padPxX = 0;
  private padPxY = 0;
  /** pixel ratio of the backing store and of every cached sprite */
  private ratio = 0;
  private zooming = false;
  private dirtyRaf = 0;
  private hoverStopId: string | null = null;
  private hoverTooltip: L.Tooltip | null = null;
  private disposed = false;

  private readonly unsubHit: () => void;
  private readonly unsubDpr: () => void;
  private readonly onAssetReady: () => void;

  constructor(map: L.Map) {
    this.map = map;
    ensureStopPaths();

    let pane = map.getPane(STOPS_PANE);
    if (!pane) {
      pane = map.createPane(STOPS_PANE);
      pane.style.zIndex = STOPS_PANE_Z;
      pane.style.pointerEvents = "none";
    }

    const canvas = document.createElement("canvas");
    canvas.className = "leaflet-zoom-animated";
    canvas.style.pointerEvents = "none";
    canvas.style.position = "absolute";
    canvas.style.top = "0";
    canvas.style.left = "0";
    pane.appendChild(canvas);
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: true });

    const mc = document.createElement("canvas");
    mc.width = 1;
    mc.height = 1;
    this.measureCtx = mc.getContext("2d");

    this.onAssetReady = () => {
      if (this.disposed) return;
      this.sprites.clear();
      this.scheduleDraw();
    };
    railImgWaiters.add(this.onAssetReady);
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!this.disposed) {
          this.sprites.clear();
          this.scheduleDraw();
        }
      });
    }

    this.resizeAndPosition();
    map.on("move", this.onMove);
    map.on("moveend viewreset resize", this.onViewChange);
    map.on("zoomstart", this.onZoomStart);
    map.on("zoom", this.onZoom);
    map.on("zoomanim", this.onZoomAnim);
    map.on("zoomend", this.onZoomEnd);
    this.unsubDpr = onPixelRatioChange(this.onViewChange);

    this.unsubHit = registerCanvasHitLayer(map, {
      priority: 10,
      hitTest: (cx, cy, touch) => this.findHit(cx, cy, touch) !== null,
      onClick: (cx, cy, touch) => {
        const hit = this.findHit(cx, cy, touch);
        if (!hit) return false;
        this.onSelect(hit.stop);
        return true;
      },
      onHover: (cx, cy) => this.handleHover(cx, cy),
      // an open stop is drawn alone: naming it beside a bus pulling in would only reopen it
      picksAt: (cx, cy, touch) =>
        this.only ? [] : this.hitsAt(cx, cy, touch, MAX_PICK).map((d) => ({ kind: "stop", s: d.stop })),
    });
  }

  setStops(stops: readonly Stop[]): void {
    if (this.disposed) return;
    this.grid = buildSpatialGrid(stops);
    this.scheduleDraw();
  }

  setVisible(visible: boolean): void {
    if (this.disposed || this.visible === visible) return;
    this.visible = visible;
    if (!visible) {
      this.hoverStopId = null;
      this.closeHoverTooltip();
    }
    this.scheduleDraw();
  }

  /** Draw only this stop (an open one), whatever the zoom; null = every stop in view from STOP_MIN_ZOOM. */
  setOnly(stop: Stop | null): void {
    if (this.disposed || this.only === stop) return;
    this.only = stop;
    this.scheduleDraw();
  }

  setOnSelect(fn: (s: Stop) => void): void {
    this.onSelect = fn;
  }

  /* ------------------------------------------------------------ map events */

  private resizeAndPosition(): void {
    const size = this.map.getSize();
    const pad = this.perf.canvasPad;
    const r = getDevicePerf().canvasPixelRatio;
    const padX = snapPad(size.x, pad, r);
    const padY = snapPad(size.y, pad, r);
    const cssW = size.x + padX * 2;
    const cssH = size.y + padY * 2;

    this.padPxX = padX;
    this.padPxY = padY;
    if (cssW !== this.cssW || cssH !== this.cssH || r !== this.ratio) {
      if (r !== this.ratio) {
        this.ratio = r;
        this.sprites.clear();
      }
      this.cssW = cssW;
      this.cssH = cssH;
      const bw = Math.max(1, Math.round(cssW * r));
      const bh = Math.max(1, Math.round(cssH * r));
      this.canvas.width = bw;
      this.canvas.height = bh;
      // CSS size = backing / ratio, as MapLibre sizes its canvas: the compositor never resamples it
      this.canvas.style.width = `${bw / r}px`;
      this.canvas.style.height = `${bh / r}px`;
    }
    // not rounded in CSS px: at rest the canvas sits at -pad from the container, a whole device pixel whatever fraction the pane carries
    this.topLeft = this.map.containerPointToLayerPoint([0, 0]).subtract([padX, padY]);
    L.DomUtil.setPosition(this.canvas, this.topLeft);
  }

  private readonly onMove = (): void => {
    if (this.zooming || this.disposed) return;
    const cur = this.map.containerPointToLayerPoint([0, 0]).subtract([this.padPxX, this.padPxY]);
    if (
      Math.abs(cur.x - this.topLeft.x) > this.padPxX * 0.8 ||
      Math.abs(cur.y - this.topLeft.y) > this.padPxY * 0.8
    ) {
      this.resizeAndPosition();
      this.draw();
    }
  };

  private readonly onViewChange = (): void => {
    if (this.disposed) return;
    this.resizeAndPosition();
    this.draw();
  };

  private readonly onZoomStart = (): void => {
    this.zooming = true;
  };

  private readonly onZoom = (): void => {
    if (this.disposed) return;
    this.resizeAndPosition();
    this.draw();
  };

  private readonly onZoomAnim = (e: L.ZoomAnimEvent): void => {
    const scale = this.map.getZoomScale(e.zoom);
    const nw = this.map.layerPointToLatLng(this.topLeft);
    const mapInternal = this.map as unknown as {
      _latLngToNewLayerPoint(ll: L.LatLng, z: number, c: L.LatLng): L.Point;
    };
    const offset = mapInternal._latLngToNewLayerPoint(nw, e.zoom, e.center);
    L.DomUtil.setTransform(this.canvas, offset, scale);
  };

  private readonly onZoomEnd = (): void => {
    this.zooming = false;
    L.DomUtil.setTransform(this.canvas, this.topLeft, 1);
    this.resizeAndPosition();
    this.draw();
  };

  private scheduleDraw(): void {
    if (this.disposed || this.dirtyRaf) return;
    this.dirtyRaf = requestAnimationFrame(() => {
      this.dirtyRaf = 0;
      if (!this.disposed) this.draw();
    });
  }

  /* ------------------------------------------------------------ stop sprite cache */

  private getSprite(s: Stop, showPole: boolean): StopSprite {
    const rail = !!s.rail;
    const isStation = rail || isBusStation(s.name, s);
    const tram = !rail && !!s.tram;
    const pole = showPole && s.operator === "GZM" && !rail ? s.name.slice(gzmStopKey(s.name).length).trim() : "";
    const key = rail ? "rail" : `${isStation ? "stn" : "stop"}|${tram ? "tram" : "bus"}|${pole}`;

    const hit = this.sprites.get(key);
    if (hit) return hit;

    const r = this.ratio;
    const color = tram ? TRAM_STOP_COLOR : STOP_COLOR;
    const glyph = tram ? tramPath! : busPath!;
    const hasPole = pole.length > 0;
    const w = 44;
    const topExtra = hasPole ? 14 : 0;
    const h = 44 + topExtra;
    const anchorX = w / 2;
    const anchorY = 22 + topExtra;
    const box = spriteBox(w, h, anchorX, anchorY, r);

    const c = document.createElement("canvas");
    c.width = box.W;
    c.height = box.H;
    const g = c.getContext("2d");

    if (g) {
      // the anchor lands on device pixel (ax, ay), so a whole-pixel blit puts the disc centre on a pixel
      g.setTransform(r, 0, 0, r, box.ax - anchorX * r, box.ay - anchorY * r);

      if (rail) {
        const img = ensureRailStationImg();
        g.save();
        g.shadowColor = "rgba(0, 0, 0, 0.4)";
        g.shadowBlur = 6;
        g.shadowOffsetY = 2;
        if (img) {
          g.drawImage(img, anchorX - 14, anchorY - 14, 28, 28);
        } else {
          // Crisp fallback while /rail-station.svg loads
          g.fillStyle = "#ffffff";
          roundRectPath(g, anchorX - 14, anchorY - 14, 28, 28, 10);
          g.fill();
          g.shadowColor = "transparent";
          g.fillStyle = "#1c1a23";
          roundRectPath(g, anchorX - 12, anchorY - 12, 24, 24, 8);
          g.fill();
        }
        g.restore();
      } else {
        // 1. Central disc or rounded-square station sign
        if (isStation) {
          g.save();
          g.shadowColor = "rgba(0, 0, 0, 0.4)";
          g.shadowBlur = 6;
          g.shadowOffsetY = 2;
          g.fillStyle = color;
          roundRectPath(g, anchorX - 12, anchorY - 12, 24, 24, 8);
          g.fill();
          g.restore();

          g.strokeStyle = "#ffffff";
          g.lineWidth = 2;
          roundRectPath(g, anchorX - 13, anchorY - 13, 26, 26, 9);
          g.stroke();

          fillGlyph(g, glyph, anchorX, anchorY, 20);
        } else {
          // Drop shadow + base disc
          g.save();
          g.shadowColor = "rgba(0, 0, 0, 0.4)";
          g.shadowBlur = 4;
          g.shadowOffsetY = 1;
          g.beginPath();
          g.arc(anchorX, anchorY, STOP_R, 0, TAU);
          g.fillStyle = color;
          g.fill();
          g.restore();

          g.beginPath();
          g.arc(anchorX, anchorY, STOP_R + 1, 0, TAU);
          g.strokeStyle = "#ffffff";
          g.lineWidth = 2;
          g.stroke();

          fillGlyph(g, glyph, anchorX, anchorY, 17);
        }

        // 2. Optional zbiorkom pole number badge above marker
        if (hasPole) {
          const font = `700 10px ${FONT_STACK}`;
          let tw = pole.length * 6;
          if (this.measureCtx) {
            this.measureCtx.font = font;
            tw = Math.ceil(this.measureCtx.measureText(pole).width);
          }
          const bw = Math.min(w - 4, tw + 8);
          const bh = 13;
          const bx = anchorX - bw / 2;
          const by = anchorY - STOP_R - 6 - bh;

          g.save();
          g.shadowColor = "rgba(0, 0, 0, 0.4)";
          g.shadowBlur = 4;
          g.shadowOffsetY = 1;
          g.fillStyle = color;
          roundRectPath(g, bx, by, bw, bh, 5);
          g.fill();
          g.restore();

          g.strokeStyle = "#ffffff";
          g.lineWidth = 1.5;
          roundRectPath(g, bx - 0.75, by - 0.75, bw + 1.5, bh + 1.5, 5.75);
          g.stroke();

          g.font = font;
          g.fillStyle = "#ffffff";
          g.textAlign = "center";
          g.textBaseline = "middle";
          g.fillText(pole, anchorX, by + bh / 2 + 0.5);
        }
      }
    }

    const sprite: StopSprite = {
      canvas: c,
      ax: box.ax,
      ay: box.ay,
      hitR: rail ? 15 : isStation ? 14 : 12.5,
      color,
      carets: !isStation,
    };
    this.sprites.set(key, sprite);
    return sprite;
  }

  /* ------------------------------------------------------------ draw pass */

  private draw(): void {
    const ctx = this.ctx;
    if (!ctx || this.disposed) return;
    const r = this.ratio;
    this.sprites.beginPass();
    // device pixels throughout: sprites are blitted 1:1 at whole pixels
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.drawnCount = 0;

    const zoom = this.map.getZoom();
    const only = this.only;
    // an open stop is drawn alone and at any zoom: it is the map's one stop mark then
    if (!this.visible || (!only && (this.grid.size === 0 || zoom < STOP_MIN_ZOOM))) {
      if (this.hoverStopId !== null) {
        this.hoverStopId = null;
        this.closeHoverTooltip();
      }
      return;
    }

    const b = this.map.getBounds().pad(this.perf.canvasPad + 0.08);
    const inView = only
      ? [only]
      : this.grid.query({
          s: b.getSouth(),
          w: b.getWest(),
          n: b.getNorth(),
          e: b.getEast(),
        });
    if (inView.length === 0) return;

    const scale = mercatorScale(zoom);
    const pixelOrigin = this.map.getPixelOrigin();
    const originX = pixelOrigin.x + this.topLeft.x;
    const originY = pixelOrigin.y + this.topLeft.y;
    const pt = this.pt;
    const showPole = zoom >= POLE_MIN_ZOOM;

    // the pooled drawn[] holds no sprite, so an evicted sprite is not kept alive past this pass
    let hovered: (DrawnStop & { sprite: StopSprite }) | null = null;

    for (let i = 0; i < inView.length; i++) {
      const s = inView[i];
      projectMercator(s.lat, s.lon, scale, originX, originY, pt);
      const cx = pt.x;
      const cy = pt.y;
      const sprite = this.getSprite(s, showPole);
      if (s.id === this.hoverStopId) {
        hovered = { stop: s, cx, cy, hitR: sprite.hitR, sprite };
        continue;
      }
      this.pushDrawn(s, cx, cy, sprite.hitR);
      const ox = blitOrigin(cx, sprite.ax, r);
      const oy = blitOrigin(cy, sprite.ay, r);
      if (sprite.carets && s.dirs?.length) drawCaret(ctx, ox + sprite.ax, oy + sprite.ay, r, s.dirs[0], sprite.color);
      ctx.drawImage(sprite.canvas, ox, oy);
    }

    if (hovered) {
      const { stop, sprite } = hovered;
      this.pushDrawn(stop, hovered.cx, hovered.cy, hovered.hitR);
      ctx.save();
      ctx.translate(blitOrigin(hovered.cx, 0, r), blitOrigin(hovered.cy, 0, r));
      ctx.scale(1.15, 1.15);
      if (sprite.carets && stop.dirs?.length) drawCaret(ctx, 0, 0, r, stop.dirs[0], sprite.color);
      ctx.drawImage(sprite.canvas, -sprite.ax, -sprite.ay);
      ctx.restore();
      this.syncHoverTooltip(hovered.stop);
    } else if (this.hoverStopId !== null) {
      this.hoverStopId = null;
      this.closeHoverTooltip();
    }
  }

  private pushDrawn(stop: Stop, cx: number, cy: number, hitR: number): number {
    const idx = this.drawnCount++;
    if (idx < this.drawn.length) {
      const d = this.drawn[idx];
      d.stop = stop;
      d.cx = cx;
      d.cy = cy;
      d.hitR = hitR;
    } else {
      this.drawn.push({ stop, cx, cy, hitR });
    }
    return idx;
  }

  /* ------------------------------------------------------------ hit test & tooltip */

  private hitsAt(containerX: number, containerY: number, touch: boolean, max: number): DrawnStop[] {
    if (!this.visible || this.drawnCount === 0) return [];
    const lp = this.map.containerPointToLayerPoint([containerX, containerY]);
    return stopsAt(this.drawn, this.drawnCount, lp.x - this.topLeft.x, lp.y - this.topLeft.y, touch, max);
  }

  private findHit(containerX: number, containerY: number, touch: boolean): DrawnStop | null {
    return this.hitsAt(containerX, containerY, touch, 1)[0] ?? null;
  }

  private handleHover(cx: number, cy: number): boolean {
    if (Number.isNaN(cx)) {
      if (this.hoverStopId !== null) {
        this.hoverStopId = null;
        this.closeHoverTooltip();
        this.scheduleDraw();
      }
      return false;
    }
    const hit = this.findHit(cx, cy, false);
    const nextId = hit?.stop.id ?? null;
    if (nextId !== this.hoverStopId) {
      this.hoverStopId = nextId;
      if (hit) this.syncHoverTooltip(hit.stop);
      else this.closeHoverTooltip();
      this.scheduleDraw();
    }
    return hit !== null;
  }

  private syncHoverTooltip(s: Stop): void {
    if (!this.hoverTooltip) {
      this.hoverTooltip = L.tooltip({
        direction: "top",
        offset: [0, -16],
        opacity: 1,
        className: "kb-tooltip",
      });
    }
    this.hoverTooltip.setLatLng([s.lat, s.lon]).setContent(buildStopTooltip(s));
    if (!this.map.hasLayer(this.hoverTooltip)) this.hoverTooltip.addTo(this.map);
  }

  private closeHoverTooltip(): void {
    if (this.hoverTooltip && this.map.hasLayer(this.hoverTooltip)) {
      this.map.removeLayer(this.hoverTooltip);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.dirtyRaf) cancelAnimationFrame(this.dirtyRaf);
    this.closeHoverTooltip();
    this.unsubHit();
    this.unsubDpr();
    railImgWaiters.delete(this.onAssetReady);
    this.map.off("move", this.onMove);
    this.map.off("moveend viewreset resize", this.onViewChange);
    this.map.off("zoomstart", this.onZoomStart);
    this.map.off("zoom", this.onZoom);
    this.map.off("zoomanim", this.onZoomAnim);
    this.map.off("zoomend", this.onZoomEnd);
    this.canvas.remove();
    this.sprites.clear();
  }
}
