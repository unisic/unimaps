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

/** Least recently used map bounded by the summed backing store bytes (width * height * 4) of its canvases. */
export class SpriteLru<T extends { canvas: { width: number; height: number } }> {
  private readonly map = new Map<string, T>();
  private used = 0;

  constructor(private readonly maxBytes: number) {}

  get bytes(): number {
    return this.used;
  }

  get size(): number {
    return this.map.size;
  }

  get(key: string): T | undefined {
    const hit = this.map.get(key);
    if (hit) {
      this.map.delete(key);
      this.map.set(key, hit);
    }
    return hit;
  }

  set(key: string, value: T): void {
    const prev = this.map.get(key);
    if (prev) {
      this.used -= spriteBytes(prev);
      this.map.delete(key);
    }
    this.map.set(key, value);
    this.used += spriteBytes(value);
    // the newest entry always stays, even alone above the bound: the caller blits it right away
    for (const [k, v] of this.map) {
      if (this.used <= this.maxBytes || k === key) break;
      this.map.delete(k);
      this.used -= spriteBytes(v);
    }
  }

  clear(): void {
    this.map.clear();
    this.used = 0;
  }
}

function spriteBytes(s: { canvas: { width: number; height: number } }): number {
  return s.canvas.width * s.canvas.height * 4;
}
