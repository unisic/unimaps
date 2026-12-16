/**
 * Shared high-DPI 2D Canvas renderer for live fleet vehicles (both zoomed-out dots and zoomed-in pills).
 *
 * Replaces hundreds of individual DOM `L.Marker` / `L.CircleMarker` layers (each its own GPU composited
 * layer, SVG tree, and CSS `filter: brightness(0) invert(1)` surface) with ONE `<canvas>` per map:
 *  - Zoomed out (< PILL_MIN_ZOOM, or dense viewports below PILL_FORCE_ZOOM): viewport-culled, color-batched
 *    circles (~3–5 draw calls total for 1,500 vehicles, <0.2 ms).
 *  - Zoomed in: pre-rendered offscreen LRU pill sprites (shadow, white ring, white-tinted operator logo or
 *    Phosphor mode glyph, crisp line text baked once), built in device pixels and blitted 1:1, + rotating
 *    `Path2D` heading arrow drawn in place.
 *  - Driven directly by `VehicleAnimator` when smooth motion is on, or a lightweight 900 ms glide when off.
 *  - Pixel-accurate click, desktop hover highlight + rich tooltip, and long-press/contextmenu suppression.
 *
 * CLIENT-ONLY: imports leaflet; reach only from client trees.
 */
import L from "leaflet";

import { registerCanvasHitLayer } from "./canvasHit";
import { CITY, cityOfId, getPageCity, type City } from "./city";
import { blitOrigin, snapPad, SpriteLru, spriteBox } from "./canvasSprite";
import { getDevicePerf, onPixelRatioChange } from "./devicePerf";
import { isXmasVehicle, stadiumPoints, XMAS_BULBS, XMAS_STEP_MS, XMAS_WIRE } from "./festive";
import { shouldUseDots } from "./fleetMarkers";
import { delayClass, delayTxt, displayStopName, transitMode, vehColor, type TransitMode } from "./format";
import { PH_BUS_FILL, PH_NAV_ARROW_FILL, PH_SUBWAY_FILL, PH_TRAIN_FILL } from "./leafletIcons";
import { TRAM_GLYPH } from "./stopGlyphs";
import { mercatorScale, projectMercator, type PixelPoint } from "./mercator";
import { prefersReducedMotion } from "./motion";
import { unwrapDeg } from "./motionSchedule";
import type { Vehicle } from "./types";
import { acquireVehicleAnimator, releaseVehicleAnimator, type VehicleAnimator } from "./vehicleAnimator";
import type { MotionSample } from "./vehicleMotion";
import { hitContains, hitsAt } from "./vehicleHits";
import { agencyStyle, lineAgency } from "../shared/cities";

const FLEET_PANE = "fleetVehicles";
const FLEET_PANE_Z = "610";
const DOT_RADIUS = 5;
const DOT_STROKE = 1.5;
const GLIDE_MS = 900;
const DEG2RAD = Math.PI / 180;
const TAU = Math.PI * 2;
/** most vehicles one tap hands the picker: bounds its list and the per-tap allocation */
const MAX_PICK = 12;
const FONT_STACK = '"Geist", ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif';

interface Bucket {
  vehicles: Vehicle[];
  onVehicleClick: (v: Vehicle) => void;
  onVehiclesPick: ((vs: Vehicle[]) => void) | undefined;
  alwaysPills: boolean;
}

interface PillSprite {
  canvas: HTMLCanvasElement;
  /** center of the pill inside the sprite (device px) */
  ax: number;
  ay: number;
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
  onPick: ((vs: Vehicle[]) => void) | undefined;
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
  onPick: ((vs: Vehicle[]) => void) | undefined;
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
  img: HTMLImageElement | null;
  aspect: number;
  /** white silhouettes by device size `${w}x${h}` */
  bitmaps: Map<string, HTMLCanvasElement>;
}

/* ------------------------------------------------------------ shared Path2D & white logo caches */

let modePaths: Record<TransitMode, Path2D> | null = null;
let arrowPath: Path2D | null = null;
let trolleyPolesPath: Path2D | null = null;

function ensurePaths(): void {
  if (modePaths) return;
  modePaths = {
    bus: new Path2D(PH_BUS_FILL),
    // the stops' Material glyph, moved from its 960-unit box into the 256 one the Phosphor paths share
    tram: (() => {
      const p = new Path2D();
      p.addPath(new Path2D(TRAM_GLYPH), new DOMMatrix().scale(256 / 960).translate(0, 960));
      return p;
    })(),
    metro: new Path2D(PH_SUBWAY_FILL),
    train: new Path2D(PH_TRAIN_FILL),
    trolleybus: new Path2D(PH_BUS_FILL),
  };
  arrowPath = new Path2D(PH_NAV_ARROW_FILL);
  trolleyPolesPath = new Path2D("M108 80 L76 16 M148 80 L116 16");
}

const logoCache = new Map<string, LogoEntry>();
const logoWaiters = new Set<() => void>();

/** Load an operator SVG logo once (its white silhouettes are baked per device size by `whiteLogoBitmap`). */
function getWhiteLogo(src: string): LogoEntry {
  const existing = logoCache.get(src);
  if (existing) return existing;
  const entry: LogoEntry = { status: "loading", img: null, aspect: 1, bitmaps: new Map() };
  logoCache.set(src, entry);
  const img = new Image();
  img.decoding = "async";
  img.onload = () => {
    const nw = img.naturalWidth || 64;
    const nh = img.naturalHeight || 64;
    entry.aspect = nw / nh;
    entry.img = img;
    entry.status = "ready";
    for (const cb of logoWaiters) cb();
  };
  img.onerror = () => {
    entry.status = "error";
  };
  img.src = src;
  return entry;
}

/** The logo rasterised at exactly `w` x `h` device px and tinted white once (no CSS filter, no downscale). */
function whiteLogoBitmap(entry: LogoEntry, w: number, h: number): HTMLCanvasElement | null {
  if (!entry.img) return null;
  const key = `${w}x${h}`;
  let c = entry.bitmaps.get(key);
  if (c) return c;
  c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (!g) return null;
  g.drawImage(entry.img, 0, 0, w, h);
  g.globalCompositeOperation = "source-in";
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, w, h);
  // a few sizes per logo (pill height x pixel ratio); a ratio change starts a new set
  if (entry.bitmaps.size >= 8) entry.bitmaps.clear();
  entry.bitmaps.set(key, c);
  return c;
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
  private readonly sprites = new SpriteLru<PillSprite>(this.perf.spriteCacheBytes);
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
  /** pixel ratio of the backing store and of every cached sprite */
  private ratio = 0;
  private zooming = false;
  private dirtyRaf = 0;
  private glideRaf = 0;
  private lastGlideDraw = 0;
  private lastSampleT = 0;
  private hoverId: string | null = null;
  private hoverTooltip: L.Tooltip | null = null;
  /** the vehicle data the tooltip content was built from */
  private tooltipVehicle: Vehicle | null = null;
  private disposed = false;

  private unsubAnim: (() => void) | null = null;
  private readonly unsubHit: () => void;
  private readonly unsubDpr: () => void;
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
    this.unsubDpr = onPixelRatioChange(this.onViewChange);

    this.unsubHit = registerCanvasHitLayer(map, {
      priority: 20,
      hitTest: (cx, cy, touch) => this.findHit(cx, cy, touch) !== null,
      onClick: (cx, cy, touch) => {
        if (this.hitCount === 0) return false;
        const lp = this.map.containerPointToLayerPoint([cx, cy]);
        const under = hitsAt(this.hits, this.hitCount, lp.x - this.topLeft.x, lp.y - this.topLeft.y, touch, MAX_PICK);
        if (under.length === 0) return false;
        const top = under[0];
        // markers overlapping under the tap: the rider picks one from a list instead of aiming between them
        if (under.length > 1 && top.onPick) top.onPick(under.map((h) => this.anim.latest(h.id) ?? h.vehicle));
        else top.onClick(this.anim.latest(top.id) ?? top.vehicle);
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

  /** Set or update one VehicleLayer's filtered vehicles (called independently for own fleet and rail overlay).
   *  `onVehiclesPick` gets every vehicle under a tap that hits more than one; without it the top one opens. */
  setBucket(
    key: symbol,
    vehicles: Vehicle[],
    onVehicleClick: (v: Vehicle) => void,
    alwaysPills = false,
    onVehiclesPick?: (vs: Vehicle[]) => void,
  ): void {
    if (this.disposed) return;
    if (vehicles.length === 0) {
      this.buckets.delete(key);
    } else {
      this.buckets.set(key, { vehicles, onVehicleClick, onVehiclesPick, alwaysPills });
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
    /** the Christmas light string's chase step (0..2), -1 = no lights */
    xmasPhase: number,
  ): PillSprite {
    const rail = CITY[net].rail === true;
    const key = `${line}|${color}|${operator ?? ""}|${agency ?? ""}|${mode}|${hasHeading ? 1 : 0}|${scheduled ? 1 : 0}|${rail ? 1 : 0}|${mobile ? 1 : 0}|${xmasPhase}`;
    const hit = this.sprites.get(key);
    if (hit) return hit;

    const r = this.ratio;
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
    const logoH = rail ? railH : busH;
    const logoW = logoEntry ? Math.max(8, Math.round(logoH * logoEntry.aspect)) : 0;
    // null (not loaded, or no 2D context for the bitmap) falls back to the mode glyph
    const logoBmp =
      logoEntry?.status === "ready" ? whiteLogoBitmap(logoEntry, Math.round(logoW * r), Math.round(logoH * r)) : null;

    let iconW: number;
    let iconH: number;
    if (logoBmp) {
      iconH = logoH;
      iconW = logoW;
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

    const px = marginX;
    const py = marginTop;
    const midY = py + pillH / 2;
    const anchorX = px + pillW / 2;
    const anchorY = midY;
    const box = spriteBox(w, h, anchorX, anchorY, r);
    // device px = CSS px * r + (offX, offY): puts the anchor on device pixel (ax, ay)
    const offX = box.ax - anchorX * r;
    const offY = box.ay - anchorY * r;

    const c = document.createElement("canvas");
    c.width = box.W;
    c.height = box.H;
    const g = c.getContext("2d");

    if (g) {
      g.setTransform(r, 0, 0, r, offX, offY);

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

      // 2b. Christmas lights: a wire 2 px outside the ring, bulbs on it (the margins hold their 1.75 px radius)
      if (xmasPhase >= 0) {
        g.save();
        g.strokeStyle = XMAS_WIRE;
        g.lineWidth = 1;
        roundRectPath(g, px - 2, py - 2, pillW + 4, pillH + 4, (pillH + 4) / 2);
        g.stroke();
        const pts = stadiumPoints(px - 2, py - 2, pillW + 4, pillH + 4, 6);
        for (let i = 0; i < pts.length; i++) {
          g.fillStyle = XMAS_BULBS[(i + 3 - xmasPhase) % 3];
          g.beginPath();
          g.arc(pts[i].x, pts[i].y, 1.75, 0, TAU);
          g.fill();
        }
        g.restore();
      }

      let curX = px + padL;
      if (hasHeading) curX += arrowSize + gap;

      // 3. Operator logo or transit mode icon (white)
      if (logoBmp) {
        g.save();
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.drawImage(logoBmp, Math.round(curX * r + offX), Math.round((midY - iconH / 2) * r + offY));
        g.restore();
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

    const arrowDx = px + padL + arrowSize / 2 - anchorX;
    const sprite: PillSprite = { canvas: c, ax: box.ax, ay: box.ay, pillW, pillH, arrowDx, arrowSize };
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
    const r = this.ratio;
    this.sprites.beginPass();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    // dots are drawn in CSS px, pills in device px
    ctx.setTransform(r, 0, 0, r, 0, 0);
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
          item.onPick = bucket.onVehiclesPick;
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
            onPick: bucket.onVehiclesPick,
          });
        }
      }
    }

    const useDots = shouldUseDots(zoom, this.resolvedCount, this.perf.maxPillsInView, alwaysPills);
    const mobile = this.map.getSize().x < 768;
    // the lights chase on the frames the fleet draws anyway (~4 Hz at city zoom); still under reduced motion
    const xmasPhase = prefersReducedMotion() ? 0 : Math.floor(performance.now() / XMAS_STEP_MS) % 3;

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
          this.pushHit(item.vehicle, item.lat, item.lon, item.cx, item.cy, DOT_RADIUS, DOT_RADIUS, true, item.onClick, item.onPick);
        }
        ctx.fillStyle = color;
        ctx.fill();
        ctx.stroke();
      }

      // a Christmas vehicle's dot: its white ring split into the three bulb colours, turning with the chase
      ctx.lineWidth = 2;
      for (let i = 0; i < this.resolvedCount; i++) {
        const item = this.resolved[i];
        if (item.vehicle.id === this.hoverId || !isXmasVehicle(item.vehicle, cityOfId(item.vehicle.id))) continue;
        for (let k = 0; k < 3; k++) {
          const a = ((k + xmasPhase) * TAU) / 3 - Math.PI / 2;
          ctx.beginPath();
          ctx.arc(item.cx, item.cy, DOT_RADIUS + 1, a, a + TAU / 3);
          ctx.strokeStyle = XMAS_BULBS[k];
          ctx.stroke();
        }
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
          hoveredItem.onPick,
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

    // Pill mode: blit cached offscreen pill sprites 1:1 at whole device pixels + rotating Path2D arrows in exact paint order
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    let hoveredItem: ResolvedItem | null = null;
    let hoveredSprite: PillSprite | null = null;
    let hoveredHeading: number | null = null;

    for (let i = 0; i < this.resolvedCount; i++) {
      const item = this.resolved[i];
      const v = item.vehicle;
      const cx = item.cx;
      const cy = item.cy;
      const hasHeading = item.heading !== null || this.anim.headingKnown(v.id) || v.bearing != null;
      const mode = transitMode(v.operator, v.vehicle_type);
      const net = cityOfId(v.id);
      const xmas = isXmasVehicle(v, net) ? xmasPhase : -1;
      const sprite = this.getPillSprite(v.line, item.color, v.operator, v.agency, mode, hasHeading, !!v.scheduled, net, mobile, xmas);

      if (v.id === this.hoverId) {
        hoveredItem = item;
        hoveredSprite = sprite;
        hoveredHeading = hasHeading ? (item.heading ?? v.bearing ?? 0) : null;
        continue;
      }

      const ox = blitOrigin(cx, sprite.ax, r);
      const oy = blitOrigin(cy, sprite.ay, r);
      ctx.drawImage(sprite.canvas, ox, oy);
      if (hasHeading) {
        this.drawArrow(ctx, ox + sprite.ax + sprite.arrowDx * r, oy + sprite.ay, sprite.arrowSize * r, item.heading ?? v.bearing ?? 0);
      }
      this.pushHit(v, item.lat, item.lon, cx, cy, sprite.pillW / 2, sprite.pillH / 2, false, item.onClick, item.onPick);
    }

    // Draw hovered pill on top at 1.08x scale AND record its hit last so clicks always hit the visible top pill
    if (hoveredItem && hoveredSprite) {
      const cx = hoveredItem.cx;
      const cy = hoveredItem.cy;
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
        hoveredItem.onPick,
      );
      ctx.save();
      ctx.translate(blitOrigin(cx, 0, r), blitOrigin(cy, 0, r));
      ctx.scale(1.08, 1.08);
      ctx.drawImage(hoveredSprite.canvas, -hoveredSprite.ax, -hoveredSprite.ay);
      if (hoveredHeading !== null) {
        this.drawArrow(ctx, hoveredSprite.arrowDx * r, 0, hoveredSprite.arrowSize * r, hoveredHeading);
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
    onPick: ((vs: Vehicle[]) => void) | undefined,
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
      h.onPick = onPick;
    } else {
      this.hits.push({ id: vehicle.id, vehicle, lat, lon, cx, cy, hw, hh, dot, onClick, onPick });
    }
    return idx;
  }

  /* ------------------------------------------------------------ hit test & tooltip */

  private findHit(containerX: number, containerY: number, touch: boolean): DrawnHit | null {
    if (this.hitCount === 0) return null;
    const lp = this.map.containerPointToLayerPoint([containerX, containerY]);
    const px = lp.x - this.topLeft.x;
    const py = lp.y - this.topLeft.y;

    // Reverse paint order: top-most painted item (including hovered item) wins
    for (let i = this.hitCount - 1; i >= 0; i--) {
      if (hitContains(this.hits[i], px, py, touch)) return this.hits[i];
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
    this.hoverTooltip.setLatLng([hit.lat, hit.lon]);
    // every fleet frame lands here while hovering: rebuild the DOM only for new data (a new id is new data)
    if (v !== this.tooltipVehicle) {
      this.tooltipVehicle = v;
      this.hoverTooltip.setContent(buildVehicleTooltip(v));
    }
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
    this.unsubDpr();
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
