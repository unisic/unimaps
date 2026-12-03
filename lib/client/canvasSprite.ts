/**
 * Device-pixel sprite geometry and the byte-bounded sprite LRU shared by the vehicle and stop canvases.
 * A sprite is built in device pixels with its anchor on a whole pixel and blitted 1:1 at a whole
 * pixel, so neither the build nor the blit resamples it at a fractional pixel ratio.
 */

export interface SpriteBox {
  /** backing store size in device pixels */
  W: number;
  H: number;
  /** anchor in device pixels */
  ax: number;
  ay: number;
}

/** Device-pixel box for a `w` x `h` CSS px sprite anchored at (`anchorX`, `anchorY`) CSS px, at pixel ratio `r`. */
export function spriteBox(w: number, h: number, anchorX: number, anchorY: number, r: number): SpriteBox {
  return {
    W: Math.max(1, Math.ceil(w * r)),
    H: Math.max(1, Math.ceil(h * r)),
    ax: Math.round(anchorX * r),
    ay: Math.round(anchorY * r),
  };
}

/** Device-pixel blit origin of a sprite whose anchor sits at CSS px coordinate `c`. */
export function blitOrigin(c: number, anchor: number, r: number): number {
  return Math.round(c * r) - anchor;
}

/** Overscan pad in CSS px that is a whole number of device px, so the canvas at -pad lands on the device grid. */
export function snapPad(size: number, pad: number, r: number): number {
  return Math.round(size * pad * r) / r;
}

interface Entry<T> {
  value: T;
  bytes: number;
  /** last draw pass that fetched or added it */
  pass: number;
}

/**
 * Least recently used map bounded by the summed backing store bytes (width * height * 4) of its canvases.
 * A sprite used in the current or the previous draw pass is never evicted, so a steady frame that needs
 * more than the bound keeps its whole working set; only sprites untouched for a full pass are dropped.
 * Evicted canvases are shrunk to 0 x 0: WebKit counts canvas memory per page until the store is dropped.
 */
export class SpriteLru<T extends { canvas: { width: number; height: number } }> {
  private readonly map = new Map<string, Entry<T>>();
  private used = 0;
  private pass = 0;

  constructor(private readonly maxBytes: number) {}

  get bytes(): number {
    return this.used;
  }

  get size(): number {
    return this.map.size;
  }

  /** Call at the start of every draw pass: drops sprites the pass that just ended did not use, down to the bound. */
  beginPass(): void {
    this.evict(this.pass);
    this.pass++;
  }

  get(key: string): T | undefined {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    this.map.delete(key);
    this.map.set(key, hit);
    hit.pass = this.pass;
    return hit.value;
  }

  set(key: string, value: T): void {
    const prev = this.map.get(key);
    if (prev) this.remove(key, prev);
    const bytes = value.canvas.width * value.canvas.height * 4;
    this.map.set(key, { value, bytes, pass: this.pass });
    this.used += bytes;
    this.evict(this.pass - 1);
  }

  clear(): void {
    for (const [k, e] of this.map) this.remove(k, e);
  }

  /** Evict from the least recent end until within the bound or at an entry used in pass `keepFrom` or later. */
  private evict(keepFrom: number): void {
    // pass stamps never decrease from head to tail: every get and set moves its entry to the tail
    for (const [k, e] of this.map) {
      if (this.used <= this.maxBytes || e.pass >= keepFrom) break;
      this.remove(k, e);
    }
  }

  private remove(key: string, e: Entry<T>): void {
    this.map.delete(key);
    this.used -= e.bytes;
    e.value.canvas.width = 0;
    e.value.canvas.height = 0;
  }
}
