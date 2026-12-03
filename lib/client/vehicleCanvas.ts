/**
 * Shared high-DPI 2D Canvas renderer for live fleet vehicles (both zoomed-out dots and zoomed-in pills).
 *
 * Replaces hundreds of individual DOM `L.Marker` / `L.CircleMarker` layers (each its own GPU composited
 * layer, SVG tree, and CSS `filter: brightness(0) invert(1)` surface) with ONE `<canvas>` per map:
 *  - Zoomed out (< PILL_MIN_ZOOM, or dense viewports below PILL_FORCE_ZOOM): viewport-culled, color-batched
 *    circles (~3–5 draw calls total for 1,500 vehicles, <0.2 ms).
 *  - Zoomed in: pre-rendered offscreen LRU pill sprites (shadow, white ring, white-tinted operator logo or
 *    Phosphor mode glyph, crisp line text baked once) + rotating `Path2D` heading arrow drawn in place.
 *  - Driven directly by `VehicleAnimator` when smooth motion is on, or a lightweight 900 ms glide when off.
 *  - Pixel-accurate click, desktop hover highlight + rich tooltip, and long-press/contextmenu suppression.
 *
 * CLIENT-ONLY: imports leaflet; reach only from client trees.
 */
import L from "leaflet";

import { registerCanvasHitLayer } from "./canvasHit";
import { CITY, cityOfId, getPageCity, type City } from "./city";
import { getDevicePerf } from "./devicePerf";
import { shouldUseDots } from "./fleetMarkers";
import { delayClass, delayTxt, displayStopName, transitMode, vehColor, type TransitMode } from "./format";
import { PH_BUS_FILL, PH_NAV_ARROW_FILL, PH_SUBWAY_FILL, PH_TRAIN_FILL, PH_TRAM_FILL } from "./leafletIcons";
import { mercatorScale, projectMercator, type PixelPoint } from "./mercator";
import { prefersReducedMotion } from "./motion";
import { unwrapDeg } from "./motionSchedule";
import type { Vehicle } from "./types";
import { acquireVehicleAnimator, releaseVehicleAnimator, type VehicleAnimator } from "./vehicleAnimator";
import type { MotionSample } from "./vehicleMotion";
import { agencyStyle, lineAgency } from "../shared/cities";

const FLEET_PANE = "fleetVehicles";
const FLEET_PANE_Z = "610";
const DOT_RADIUS = 5;
const DOT_STROKE = 1.5;
const GLIDE_MS = 900;
const DEG2RAD = Math.PI / 180;
const TAU = Math.PI * 2;
const FONT_STACK = '"Geist", ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif';

interface Bucket {
  vehicles: Vehicle[];
  onVehicleClick: (v: Vehicle) => void;
  alwaysPills: boolean;
}

interface PillSprite {
  canvas: HTMLCanvasElement;
  /** logical CSS size of the sprite (includes shadow margin) */
  w: number;
  h: number;
  /** center of the pill inside the sprite (logical CSS px) */
  anchorX: number;
  anchorY: number;
  /** logical pill dimensions (for hit testing) */
  pillW: number;
  pillH: number;
  /** arrow center offset relative to pill center (logical CSS px, when hasHeading) */
  arrowDx: number;
  arrowSize: number;
}

interface DrawnHit {
  id: string;
  vehicle: Vehicle;
  lat: number;
  lon: number;
  cx: number;
  cy: number;
  hw: number;
  hh: number;
  dot: boolean;
  onClick: (v: Vehicle) => void;
}

interface ResolvedItem {
  vehicle: Vehicle;
  lat: number;
  lon: number;
  heading: number | null;
  cx: number;
  cy: number;
  color: string;
  onClick: (v: Vehicle) => void;
}

interface RawGlide {
  fromLat: number;
  fromLon: number;
  toLat: number;
  toLon: number;
  startT: number;
  curLat: number;
  curLon: number;
  rawBearing: number | null;
  fromDeg: number | null;
  toDeg: number | null;
  curDeg: number | null;
}

interface LogoEntry {
  status: "loading" | "ready" | "error";
  bitmap: HTMLCanvasElement | null;
  aspect: number;
}

/* ------------------------------------------------------------ shared Path2D & white logo caches */

let modePaths: Record<TransitMode, Path2D> | null = null;
let arrowPath: Path2D | null = null;
let trolleyPolesPath: Path2D | null = null;

function ensurePaths(): void {
  if (modePaths) return;
  modePaths = {
    bus: new Path2D(PH_BUS_FILL),
    tram: new Path2D(PH_TRAM_FILL),
    metro: new Path2D(PH_SUBWAY_FILL),
    train: new Path2D(PH_TRAIN_FILL),
    trolleybus: new Path2D(PH_BUS_FILL),
  };
  arrowPath = new Path2D(PH_NAV_ARROW_FILL);
  trolleyPolesPath = new Path2D("M108 80 L76 16 M148 80 L116 16");
}

const logoCache = new Map<string, LogoEntry>();
const logoWaiters = new Set<() => void>();

/** Load an operator SVG logo once and pre-bake a crisp white silhouette bitmap (eliminates CSS filter passes). */
function getWhiteLogo(src: string): LogoEntry {
  const existing = logoCache.get(src);
  if (existing) return existing;
  const entry: LogoEntry = { status: "loading", bitmap: null, aspect: 1 };
  logoCache.set(src, entry);
  const img = new Image();
  img.decoding = "async";
  img.onload = () => {
    const nw = img.naturalWidth || 64;
    const nh = img.naturalHeight || 64;
    entry.aspect = nw / nh;
    // Render at 48 px tall (plenty crisp for 8–14 px display at DPR 2) and tint white once
    const bh = 48;
    const bw = Math.max(1, Math.round(bh * entry.aspect));
    const c = document.createElement("canvas");
    c.width = bw;
    c.height = bh;
    const g = c.getContext("2d");
    if (g) {
      g.drawImage(img, 0, 0, bw, bh);
      g.globalCompositeOperation = "source-in";
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, bw, bh);
      entry.bitmap = c;
      entry.status = "ready";
    } else {
      entry.status = "error";
    }
    for (const cb of logoWaiters) cb();
  };
  img.onerror = () => {
    entry.status = "error";
  };
  img.src = src;
  return entry;
}

function pillLogoSrc(
  line: string,
  operator: Vehicle["operator"],
  mode: TransitMode,
  agency: string | undefined,
  rail: boolean,
): string | null {
  if (rail) return "/ks-logo.svg";
  if (mode !== "bus") return null;
  if (operator === "MZK") return "/mzk-logo.svg";
  if (operator !== "GZM") return "/brand.svg";
  const page = getPageCity();
  if (page === "gzm") return "/gzm-logo.svg";
  return agencyStyle(page, lineAgency(page, agency, line))?.logo ?? null;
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

/** Tooltip DOM (textContent only: upstream strings are never parsed as HTML). */
function buildVehicleTooltip(v: Vehicle | undefined): HTMLElement {
  const root = document.createElement("div");
  root.className = "flex w-max max-w-[260px] flex-col gap-1.5";
  if (!v) return root;
  const el = (tag: "div" | "span", className: string, ...children: (HTMLElement | string)[]) => {
    const e = document.createElement(tag);
    e.className = className;
    e.append(...children);
    return e;
  };
  const badge = el(
    "span",
    "flex h-6 min-w-8 shrink-0 items-center justify-center rounded-md px-1.5 text-[12px] font-bold tabular-nums tracking-tight text-white",
    v.line || "?",
  );
  badge.style.background = vehColor(v);
  root.append(
    el(
      "div",
      "flex items-center gap-2",
      badge,
      el(
        "span",
        "line-clamp-2 whitespace-normal text-[13px] font-semibold leading-tight tracking-tight text-text",
        v.headsign ? displayStopName(v.headsign) : `Linia ${v.line || "?"}`,
      ),
    ),
  );
  const chip = (tone: string, text: string) =>
    el("span", `shrink-0 rounded-full bg-current/12 px-2 py-0.5 font-semibold tabular-nums ${tone}`, text);
  const state = v.not_started
    ? chip("text-late", "czeka na odjazd")
    : v.scheduled
      ? chip("text-text-mute", "z rozkładu")
      : v.delay != null
        ? chip(delayClass(v.delay), delayTxt(v.delay))
        : null;
  const who = [v.side_number && `${CITY[cityOfId(v.id)].rail ? "" : "#"}${v.side_number}`, v.model].filter(Boolean).join(" · ");
  if (state || who) {
    const row = el("div", "flex items-center gap-2 text-[11.5px] leading-tight text-text-mute");
    if (state) row.append(state);
    if (who) row.append(el("span", "min-w-0 truncate tabular-nums", who));
    root.append(row);
  }
  return root;
}

/* ------------------------------------------------------------ renderer class */

export class VehicleCanvasRenderer {
  private readonly map: L.Map;
  private readonly anim: VehicleAnimator;
  private readonly perf = getDevicePerf();
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly measureCtx: CanvasRenderingContext2D | null;
  private readonly buckets = new Map<symbol, Bucket>();
  private readonly sprites = new Map<string, PillSprite>();
  private readonly rawGlides = new Map<string, RawGlide>();
  private readonly colorGroups = new Map<string, ResolvedItem[]>();
  private readonly pt: PixelPoint = { x: 0, y: 0 };
  private readonly sampleBuf: MotionSample = { lat: 0, lon: 0, heading: null, moving: false };

  private resolved: ResolvedItem[] = [];
  private resolvedCount = 0;
  private hits: DrawnHit[] = [];
  private hitCount = 0;
  private topLeft = L.point(0, 0);
  private cssW = 0;
  private cssH = 0;
  private padPxX = 0;
  private padPxY = 0;
  private zooming = false;
  private dirtyRaf = 0;
  private glideRaf = 0;
  private lastGlideDraw = 0;
  private lastSampleT = 0;
  private hoverId: string | null = null;
  private hoverTooltip: L.Tooltip | null = null;
  private disposed = false;

  private unsubAnim: (() => void) | null = null;
  private readonly unsubHit: () => void;
  private readonly onLogoReady: () => void;

  constructor(map: L.Map) {
    this.map = map;
    this.anim = acquireVehicleAnimator(map);
    ensurePaths();

    let pane = map.getPane(FLEET_PANE);
    if (!pane) {
      pane = map.createPane(FLEET_PANE);
      pane.style.zIndex = FLEET_PANE_Z;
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

    const measureCanvas = document.createElement("canvas");
    measureCanvas.width = 1;
    measureCanvas.height = 1;
    this.measureCtx = measureCanvas.getContext("2d");

    this.onLogoReady = () => {
      if (this.disposed) return;
      this.sprites.clear();
      this.scheduleDraw();
    };
    logoWaiters.add(this.onLogoReady);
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

    this.unsubHit = registerCanvasHitLayer(map, {
      priority: 20,
      hitTest: (cx, cy, touch) => this.findHit(cx, cy, touch) !== null,
      onClick: (cx, cy, touch) => {
        const hit = this.findHit(cx, cy, touch);
        if (!hit) return false;
        const cur = this.anim.latest(hit.id) ?? hit.vehicle;
        hit.onClick(cur);
        return true;
      },
      onHover: (cx, cy) => this.handleHover(cx, cy),
    });
  }

  private syncAnimSubscription(): void {
    if (this.buckets.size > 0) {
      if (!this.unsubAnim) {
        this.unsubAnim = this.anim.addFleetListener((t, smooth) => {
          this.lastSampleT = t;
          if (!smooth) this.syncRawGlides(t);
          else {
            this.stopGlideLoop();
            this.rawGlides.clear();
          }
          if (!this.zooming) this.draw(t);
        });
      }
    } else if (this.unsubAnim) {
      // No visible fleet buckets (e.g. a trip is open): stop fleet frame work without affecting tracked views
      this.unsubAnim();
      this.unsubAnim = null;
      this.stopGlideLoop();
      this.rawGlides.clear();
    }
  }

  /** Set or update one VehicleLayer's filtered vehicles (called independently for own fleet and rail overlay). */
  setBucket(key: symbol, vehicles: Vehicle[], onVehicleClick: (v: Vehicle) => void, alwaysPills = false): void {
    if (this.disposed) return;
    if (vehicles.length === 0) {
      this.buckets.delete(key);
    } else {
      this.buckets.set(key, { vehicles, onVehicleClick, alwaysPills });
    }
    this.syncAnimSubscription();
    if (this.buckets.size > 0 && !this.anim.isSmoothEnabled()) this.syncRawGlides(performance.now());
    this.scheduleDraw();
  }

  removeBucket(key: symbol): void {
    if (!this.buckets.delete(key)) return;
    this.syncAnimSubscription();
    this.scheduleDraw();
  }

  /* ------------------------------------------------------------ map events */

  private resizeAndPosition(): void {
    const size = this.map.getSize();
    const pad = this.perf.canvasPad;
    const padX = Math.round(size.x * pad);
    const padY = Math.round(size.y * pad);
    const cssW = size.x + padX * 2;
    const cssH = size.y + padY * 2;
    const dpr = this.perf.canvasPixelRatio;

    this.padPxX = padX;
    this.padPxY = padY;
    if (cssW !== this.cssW || cssH !== this.cssH) {
      this.cssW = cssW;
      this.cssH = cssH;
      this.canvas.width = Math.max(1, Math.round(cssW * dpr));
      this.canvas.height = Math.max(1, Math.round(cssH * dpr));
      this.canvas.style.width = `${cssW}px`;
      this.canvas.style.height = `${cssH}px`;
    }
    this.topLeft = this.map.containerPointToLayerPoint([0, 0]).subtract([padX, padY]).round();
    L.DomUtil.setPosition(this.canvas, this.topLeft);
  }

  private readonly onMove = (): void => {
    if (this.zooming || this.disposed) return;
    // During short drags the GPU translates mapPane with 0 ms JS; only recenter if dragged past overscan buffer
    const cur = this.map.containerPointToLayerPoint([0, 0]).subtract([this.padPxX, this.padPxY]);
    if (
      Math.abs(cur.x - this.topLeft.x) > this.padPxX * 0.8 ||
      Math.abs(cur.y - this.topLeft.y) > this.padPxY * 0.8
    ) {
      this.resizeAndPosition();
      this.draw(performance.now());
    }
  };

  private readonly onViewChange = (): void => {
    if (this.disposed) return;
    this.resizeAndPosition();
    this.draw(performance.now());
  };

  private readonly onZoomStart = (): void => {
    this.zooming = true;
  };

  private readonly onZoom = (): void => {
    if (this.disposed) return;
    // Frame-by-frame smooth zoom (mapGlide / pinch): redraw crisply at current zoom; in raw mode use now so glides don't rewind
    this.resizeAndPosition();
    this.draw(this.anim.isSmoothEnabled() ? (this.lastSampleT || performance.now()) : performance.now());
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
    this.draw(performance.now());
  };

  private scheduleDraw(): void {
    if (this.disposed || this.dirtyRaf) return;
    this.dirtyRaf = requestAnimationFrame(() => {
      this.dirtyRaf = 0;
      if (!this.disposed) this.draw(performance.now());
    });
  }

  /* ------------------------------------------------------------ passthrough glide (smooth motion OFF) */

  private syncRawGlides(now: number): void {
    const reduce = prefersReducedMotion();
    const alive = new Set<string>();
    let anyMoving = false;
    for (const bucket of this.buckets.values()) {
      for (const v of bucket.vehicles) {
        alive.add(v.id);
        const prev = this.rawGlides.get(v.id);
        if (!prev) {
          this.rawGlides.set(v.id, {
            fromLat: v.lat,
            fromLon: v.lon,
            toLat: v.lat,
            toLon: v.lon,
            startT: now - GLIDE_MS,
            curLat: v.lat,
            curLon: v.lon,
            rawBearing: v.bearing,
            fromDeg: v.bearing,
            toDeg: v.bearing,
            curDeg: v.bearing,
          });
          continue;
        }
        const dLat = Math.abs(v.lat - prev.toLat);
        const dLon = Math.abs(v.lon - prev.toLon);
        // Compare against the last raw wire bearing (not the unwrapped angle) so 350->10 doesn't re-trigger every poll
        if (dLat > 1e-7 || dLon > 1e-7 || v.bearing !== prev.rawBearing) {
          // Teleport (>~500 m) or reduced motion snaps immediately
          const bigJump = reduce || dLat > 0.005 || dLon > 0.008;
          prev.fromLat = bigJump ? v.lat : prev.curLat;
          prev.fromLon = bigJump ? v.lon : prev.curLon;
          prev.toLat = v.lat;
          prev.toLon = v.lon;
          prev.rawBearing = v.bearing;
          prev.fromDeg = bigJump ? v.bearing : prev.curDeg;
          prev.toDeg = v.bearing !== null ? unwrapDeg(prev.fromDeg, v.bearing) : null;
          prev.startT = bigJump ? now - GLIDE_MS : now;
          if (bigJump) {
            prev.curLat = v.lat;
            prev.curLon = v.lon;
            prev.curDeg = prev.toDeg;
          } else {
            anyMoving = true;
          }
        } else if (now - prev.startT < GLIDE_MS) {
          anyMoving = true;
        }
      }
    }
    for (const id of this.rawGlides.keys()) {
      if (!alive.has(id)) this.rawGlides.delete(id);
    }
    if (anyMoving && !this.glideRaf && !this.anim.isSmoothEnabled()) {
      this.glideRaf = requestAnimationFrame(this.glideTick);
    }
  }

  private readonly glideTick = (now: number): void => {
    this.glideRaf = 0;
    if (this.disposed || this.anim.isSmoothEnabled() || document.hidden) return;
    let active = false;
    for (const g of this.rawGlides.values()) {
      if (now - g.startT < GLIDE_MS) {
        active = true;
        break;
      }
    }
    // Always flush the final resting position when the last glide finishes, even if throttled mid-interval
    if (!active || now - this.lastGlideDraw >= this.perf.minFleetFrameMs - 4) {
      this.lastGlideDraw = now;
      if (!this.zooming) this.draw(now);
      else if (!active) this.scheduleDraw();
    }
    if (active) this.glideRaf = requestAnimationFrame(this.glideTick);
  };

  private stopGlideLoop(): void {
    if (this.glideRaf) {
      cancelAnimationFrame(this.glideRaf);
      this.glideRaf = 0;
    }
  }

  /* ------------------------------------------------------------ pill sprite cache */

  private getPillSprite(
    line: string,
    color: string,
    operator: Vehicle["operator"],
    agency: string | undefined,
    mode: TransitMode,
    hasHeading: boolean,
    scheduled: boolean,
    net: City,
    mobile: boolean,
  ): PillSprite {
    const rail = CITY[net].rail === true;
    const key = `${line}|${color}|${operator ?? ""}|${agency ?? ""}|${mode}|${hasHeading ? 1 : 0}|${scheduled ? 1 : 0}|${rail ? 1 : 0}|${mobile ? 1 : 0}`;
    const hit = this.sprites.get(key);
    if (hit) {
      // Refresh LRU recency
      this.sprites.delete(key);
      this.sprites.set(key, hit);
      return hit;
    }

    const dpr = this.perf.canvasPixelRatio;
    const pillH = mobile ? 25 : 22;
    const fontSize = mobile ? 13 : 12;
    const padL = mobile ? (hasHeading ? 6 : 8) : hasHeading ? 5 : 7;
    const padR = mobile ? 9 : 8;
    const gap = 3;
    const arrowSize = mobile ? 12 : 11;
    const modeSize = mobile ? 14 : 13;
    const railH = mobile ? 9 : 8;
    const busH = mobile ? 14 : 13;

    const logoSrc = pillLogoSrc(line, operator, mode, agency, rail);
    const logoEntry = logoSrc ? getWhiteLogo(logoSrc) : null;
    const useBitmapLogo = logoEntry?.status === "ready" && logoEntry.bitmap !== null;

    let iconW: number;
    let iconH: number;
    if (useBitmapLogo && logoEntry) {
      iconH = rail ? railH : busH;
      iconW = Math.max(8, Math.round(iconH * logoEntry.aspect));
    } else if (rail) {
      iconH = railH;
      iconW = Math.round(railH * 3.8);
    } else {
      iconH = modeSize;
      iconW = modeSize;
    }

    const label = line || "?";
    const font = `650 ${fontSize}px ${FONT_STACK}`;
    let textW = label.length * fontSize * 0.62;
    if (this.measureCtx) {
      this.measureCtx.font = font;
      textW = Math.ceil(this.measureCtx.measureText(label).width);
    }

    const pillW = Math.ceil(padL + (hasHeading ? arrowSize + gap : 0) + iconW + gap + textW + padR);
    // Margin for 1.5 px white ring + drop shadow
    const marginX = 6;
    const marginTop = 5;
    const marginBot = 8;
    const w = pillW + marginX * 2;
    const h = pillH + marginTop + marginBot;

    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * dpr));
    c.height = Math.max(1, Math.round(h * dpr));
    const g = c.getContext("2d");

    const px = marginX;
    const py = marginTop;
    const midY = py + pillH / 2;

    if (g) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);

      // 1. Pill body with baked drop shadow
      g.save();
      g.shadowColor = "rgba(0, 0, 0, 0.45)";
      g.shadowBlur = 5;
      g.shadowOffsetX = 0;
      g.shadowOffsetY = 2;
      g.fillStyle = color;
      roundRectPath(g, px, py, pillW, pillH, pillH / 2);
      g.fill();
      g.restore();

      // 2. White outer ring (dashed for timetable-only scheduled vehicles like metro)
      g.save();
      g.strokeStyle = "#ffffff";
      g.lineWidth = 1.5;
      if (scheduled) g.setLineDash([3.5, 2.5]);
      roundRectPath(g, px - 0.75, py - 0.75, pillW + 1.5, pillH + 1.5, (pillH + 1.5) / 2);
      g.stroke();
      g.restore();

      let curX = px + padL;
      if (hasHeading) curX += arrowSize + gap;

      // 3. Operator logo or transit mode icon (white)
      if (useBitmapLogo && logoEntry?.bitmap) {
        g.drawImage(logoEntry.bitmap, curX, midY - iconH / 2, iconW, iconH);
      } else {
        g.save();
        g.translate(curX, midY - modeSize / 2);
        const s = modeSize / 256;
        g.scale(s, s);
        g.fillStyle = "#ffffff";
        if (mode === "trolleybus") {
          g.save();
          g.translate(32, 56);
          g.scale(0.75, 0.75);
          g.fill(modePaths!.bus);
          g.restore();
          g.strokeStyle = "#ffffff";
          g.lineWidth = 16;
          g.lineCap = "round";
          g.stroke(trolleyPolesPath!);
        } else {
          g.fill(modePaths![rail ? "train" : mode]);
        }
        g.restore();
      }
      curX += iconW + gap;

      // 4. Line number
      g.font = font;
      g.fillStyle = "#ffffff";
      g.textAlign = "left";
      g.textBaseline = "middle";
      g.fillText(label, curX, midY + 0.5);
    }

    const anchorX = px + pillW / 2;
    const anchorY = midY;
    const arrowDx = px + padL + arrowSize / 2 - anchorX;
    const sprite: PillSprite = { canvas: c, w, h, anchorX, anchorY, pillW, pillH, arrowDx, arrowSize };

    // Evict oldest entry when over device LRU cap
    if (this.sprites.size >= this.perf.spriteCacheLimit) {
      const oldest = this.sprites.keys().next().value;
      if (oldest !== undefined) this.sprites.delete(oldest);
    }
    this.sprites.set(key, sprite);
    return sprite;
  }

  private drawArrow(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, deg: number): void {
    ctx.save();
    ctx.translate(x, y);
    // PH_NAV_ARROW_FILL points north-west; +45 deg aligns 0 deg to north
    ctx.rotate((deg + 45) * DEG2RAD);
    const s = size / 256;
    ctx.scale(s, s);
    ctx.translate(-128, -128);
    ctx.fillStyle = "#ffffff";
    ctx.fill(arrowPath!);
    ctx.restore();
  }

  /* ------------------------------------------------------------ main draw pass */

  private draw(t: number): void {
    const ctx = this.ctx;
    if (!ctx || this.disposed) return;
    const dpr = this.perf.canvasPixelRatio;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.cssW, this.cssH);
    this.hitCount = 0;
    this.resolvedCount = 0;

    if (this.buckets.size === 0) {
      this.hoverId = null;
      this.closeHoverTooltip();
      return;
    }

    const zoom = this.map.getZoom();
    const bounds = this.map.getBounds().pad(this.perf.canvasPad + 0.08);
    const sLat = bounds.getSouth();
    const nLat = bounds.getNorth();
    const wLon = bounds.getWest();
    const eLon = bounds.getEast();

    const scale = mercatorScale(zoom);
    const pixelOrigin = this.map.getPixelOrigin();
    const originX = pixelOrigin.x + this.topLeft.x;
    const originY = pixelOrigin.y + this.topLeft.y;
    const smooth = this.anim.isSmoothEnabled();

    // Single pass: resolve each vehicle once, cull to padded viewport, project, and pool for rendering
    const scratch = this.sampleBuf;
    const pt = this.pt;
    let alwaysPills = false;
    for (const bucket of this.buckets.values()) {
      if (bucket.alwaysPills) alwaysPills = true;
      const list = bucket.vehicles;
      for (let i = 0; i < list.length; i++) {
        const v = list[i];
        const pos = this.resolvePosition(v, t, smooth, scratch);
        if (pos.lat < sLat || pos.lat > nLat || pos.lon < wLon || pos.lon > eLon) continue;
        projectMercator(pos.lat, pos.lon, scale, originX, originY, pt);
        const idx = this.resolvedCount++;
        const color = vehColor(v);
        if (idx < this.resolved.length) {
          const item = this.resolved[idx];
          item.vehicle = v;
          item.lat = pos.lat;
          item.lon = pos.lon;
          item.heading = pos.heading;
          item.cx = pt.x;
          item.cy = pt.y;
          item.color = color;
          item.onClick = bucket.onVehicleClick;
        } else {
          this.resolved.push({
            vehicle: v,
            lat: pos.lat,
            lon: pos.lon,
            heading: pos.heading,
            cx: pt.x,
            cy: pt.y,
            color,
            onClick: bucket.onVehicleClick,
          });
        }
      }
    }

    const useDots = shouldUseDots(zoom, this.resolvedCount, this.perf.maxPillsInView, alwaysPills);
    const mobile = this.map.getSize().x < 768;

    if (useDots) {
      // Batched dot mode: group visible resolved items by fill color (~3–6 draw calls total)
      for (const arr of this.colorGroups.values()) arr.length = 0;
      let hoveredItem: ResolvedItem | null = null;

      for (let i = 0; i < this.resolvedCount; i++) {
        const item = this.resolved[i];
        if (item.vehicle.id === this.hoverId) {
          hoveredItem = item;
          continue;
        }
        let grp = this.colorGroups.get(item.color);
        if (!grp) {
          grp = [];
          this.colorGroups.set(item.color, grp);
        }
        grp.push(item);
      }

      // Draw each color group and push hits in the EXACT paint order
      ctx.lineWidth = DOT_STROKE;
      ctx.strokeStyle = "#ffffff";
      for (const [color, group] of this.colorGroups) {
        if (group.length === 0) continue;
        ctx.beginPath();
        for (let i = 0; i < group.length; i++) {
          const item = group[i];
          ctx.moveTo(item.cx + DOT_RADIUS, item.cy);
          ctx.arc(item.cx, item.cy, DOT_RADIUS, 0, TAU);
          this.pushHit(item.vehicle, item.lat, item.lon, item.cx, item.cy, DOT_RADIUS, DOT_RADIUS, true, item.onClick);
        }
        ctx.fillStyle = color;
        ctx.fill();
        ctx.stroke();
      }

      // Hovered dot drawn last AND recorded last so hit-test always matches top-most paint order
      if (hoveredItem) {
        const idx = this.pushHit(
          hoveredItem.vehicle,
          hoveredItem.lat,
          hoveredItem.lon,
          hoveredItem.cx,
          hoveredItem.cy,
          DOT_RADIUS,
          DOT_RADIUS,
          true,
          hoveredItem.onClick,
        );
        ctx.beginPath();
        ctx.arc(hoveredItem.cx, hoveredItem.cy, DOT_RADIUS + 1.5, 0, TAU);
        ctx.fillStyle = hoveredItem.color;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();
        this.syncHoverTooltip(this.hits[idx]);
      } else if (this.hoverId !== null) {
        this.hoverId = null;
        this.closeHoverTooltip();
      }
      return;
    }

    // Pill mode: blit cached offscreen pill sprites + rotating Path2D arrows in exact paint order
    let hoveredItem: ResolvedItem | null = null;
    let hoveredSprite: PillSprite | null = null;
    let hoveredHeading: number | null = null;

    for (let i = 0; i < this.resolvedCount; i++) {
      const item = this.resolved[i];
      const v = item.vehicle;
      const cx = Math.round(item.cx);
      const cy = Math.round(item.cy);
      const hasHeading = item.heading !== null || this.anim.headingKnown(v.id) || v.bearing != null;
      const mode = transitMode(v.operator, v.vehicle_type);
      const net = cityOfId(v.id);
      const sprite = this.getPillSprite(v.line, item.color, v.operator, v.agency, mode, hasHeading, !!v.scheduled, net, mobile);

      if (v.id === this.hoverId) {
        hoveredItem = item;
        hoveredSprite = sprite;
        hoveredHeading = hasHeading ? (item.heading ?? v.bearing ?? 0) : null;
        continue;
      }

      ctx.drawImage(sprite.canvas, cx - sprite.anchorX, cy - sprite.anchorY, sprite.w, sprite.h);
      if (hasHeading) {
        this.drawArrow(ctx, cx + sprite.arrowDx, cy, sprite.arrowSize, item.heading ?? v.bearing ?? 0);
      }
      this.pushHit(v, item.lat, item.lon, cx, cy, sprite.pillW / 2, sprite.pillH / 2, false, item.onClick);
    }

    // Draw hovered pill on top at 1.08x scale AND record its hit last so clicks always hit the visible top pill
    if (hoveredItem && hoveredSprite) {
      const cx = Math.round(hoveredItem.cx);
      const cy = Math.round(hoveredItem.cy);
      const idx = this.pushHit(
        hoveredItem.vehicle,
        hoveredItem.lat,
        hoveredItem.lon,
        cx,
        cy,
        hoveredSprite.pillW / 2,
        hoveredSprite.pillH / 2,
        false,
        hoveredItem.onClick,
      );
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1.08, 1.08);
      ctx.drawImage(hoveredSprite.canvas, -hoveredSprite.anchorX, -hoveredSprite.anchorY, hoveredSprite.w, hoveredSprite.h);
      if (hoveredHeading !== null) {
        this.drawArrow(ctx, hoveredSprite.arrowDx, 0, hoveredSprite.arrowSize, hoveredHeading);
      }
      ctx.restore();
      this.syncHoverTooltip(this.hits[idx]);
    } else if (this.hoverId !== null) {
      this.hoverId = null;
      this.closeHoverTooltip();
    }
  }

  private resolvePosition(
    v: Vehicle,
    t: number,
    smooth: boolean,
    out: MotionSample,
  ): { lat: number; lon: number; heading: number | null } {
    if (smooth) {
      if (this.anim.sampleTrack(v.id, t, out)) return out;
      const d = this.anim.displayed(v.id);
      if (d) return d;
      return { lat: v.lat, lon: v.lon, heading: v.bearing };
    }
    const g = this.rawGlides.get(v.id);
    if (!g) return { lat: v.lat, lon: v.lon, heading: v.bearing };
    const u = Math.min(1, Math.max(0, (t - g.startT) / GLIDE_MS));
    g.curLat = g.fromLat + (g.toLat - g.fromLat) * u;
    g.curLon = g.fromLon + (g.toLon - g.fromLon) * u;
    g.curDeg = g.fromDeg !== null && g.toDeg !== null ? g.fromDeg + (g.toDeg - g.fromDeg) * u : g.toDeg;
    return { lat: g.curLat, lon: g.curLon, heading: g.curDeg };
  }

  private pushHit(
    vehicle: Vehicle,
    lat: number,
    lon: number,
    cx: number,
    cy: number,
    hw: number,
    hh: number,
    dot: boolean,
    onClick: (v: Vehicle) => void,
  ): number {
    const idx = this.hitCount++;
    if (idx < this.hits.length) {
      const h = this.hits[idx];
      h.id = vehicle.id;
      h.vehicle = vehicle;
      h.lat = lat;
      h.lon = lon;
      h.cx = cx;
      h.cy = cy;
      h.hw = hw;
      h.hh = hh;
      h.dot = dot;
      h.onClick = onClick;
    } else {
      this.hits.push({ id: vehicle.id, vehicle, lat, lon, cx, cy, hw, hh, dot, onClick });
    }
    return idx;
  }

  /* ------------------------------------------------------------ hit test & tooltip */

  private findHit(containerX: number, containerY: number, touch: boolean): DrawnHit | null {
    if (this.hitCount === 0) return null;
    const lp = this.map.containerPointToLayerPoint([containerX, containerY]);
    const px = lp.x - this.topLeft.x;
    const py = lp.y - this.topLeft.y;
    const padX = touch ? 8 : 3;
    const padY = touch ? 8 : 3;

    // Reverse paint order: top-most painted item (including hovered item) wins
    for (let i = this.hitCount - 1; i >= 0; i--) {
      const h = this.hits[i];
      if (h.dot) {
        const r = touch ? 16 : 9;
        const dx = px - h.cx;
        const dy = py - h.cy;
        if (dx * dx + dy * dy <= r * r) return h;
      } else {
        const hw = Math.max(h.hw + padX, touch ? 20 : h.hw + padX);
        const hh = Math.max(h.hh + padY, touch ? 18 : h.hh + padY);
        if (Math.abs(px - h.cx) <= hw && Math.abs(py - h.cy) <= hh) return h;
      }
    }
    return null;
  }

  private handleHover(cx: number, cy: number): boolean {
    if (Number.isNaN(cx)) {
      if (this.hoverId !== null) {
        this.hoverId = null;
        this.closeHoverTooltip();
        this.scheduleDraw();
      }
      return false;
    }
    const hit = this.findHit(cx, cy, false);
    const nextId = hit?.id ?? null;
    if (nextId !== this.hoverId) {
      this.hoverId = nextId;
      if (hit) this.syncHoverTooltip(hit);
      else this.closeHoverTooltip();
      this.scheduleDraw();
    } else if (hit) {
      this.syncHoverTooltip(hit);
    }
    return hit !== null;
  }

  private syncHoverTooltip(hit: DrawnHit): void {
    const v = this.anim.latest(hit.id) ?? hit.vehicle;
    const offset: L.PointExpression = [0, hit.dot ? -6 : -16];
    if (!this.hoverTooltip) {
      this.hoverTooltip = L.tooltip({
        direction: "top",
        offset,
        opacity: 1,
        className: "kb-tooltip veh-tooltip",
      });
    } else {
      this.hoverTooltip.options.offset = offset;
    }
    this.hoverTooltip.setLatLng([hit.lat, hit.lon]).setContent(buildVehicleTooltip(v));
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
    this.stopGlideLoop();
    this.closeHoverTooltip();
    this.unsubAnim?.();
    this.unsubAnim = null;
    this.unsubHit();
    logoWaiters.delete(this.onLogoReady);
    this.map.off("move", this.onMove);
    this.map.off("moveend viewreset resize", this.onViewChange);
    this.map.off("zoomstart", this.onZoomStart);
    this.map.off("zoom", this.onZoom);
    this.map.off("zoomanim", this.onZoomAnim);
    this.map.off("zoomend", this.onZoomEnd);
    this.canvas.remove();
    this.sprites.clear();
    this.buckets.clear();
    this.rawGlides.clear();
    releaseVehicleAnimator(this.map);
  }
}

/* ------------------------------------------------------------ per-map ref-counted registry */

const registry = new WeakMap<L.Map, { renderer: VehicleCanvasRenderer; refs: number }>();

export function acquireVehicleCanvas(map: L.Map): VehicleCanvasRenderer {
  let e = registry.get(map);
  if (!e) {
    e = { renderer: new VehicleCanvasRenderer(map), refs: 0 };
    registry.set(map, e);
  }
  e.refs += 1;
  return e.renderer;
}

export function releaseVehicleCanvas(map: L.Map): void {
  const e = registry.get(map);
  if (!e) return;
  e.refs -= 1;
  if (e.refs <= 0) {
    e.renderer.dispose();
    registry.delete(map);
  }
}
