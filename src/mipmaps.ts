import { mipChainLength } from './header.js';
import type { RgbaImage } from './types.js';

interface Tap {
  start: number;
  weights: number[];
}

/** Area-average weights for shrinking `from` samples to `to` samples along one axis. */
function axisTaps(from: number, to: number): Tap[] {
  const scale = from / to;
  const taps: Tap[] = [];
  for (let d = 0; d < to; d++) {
    const begin = d * scale;
    const end = begin + scale;
    const start = Math.floor(begin);
    // Guard against float error pushing the footprint one sample past the edge.
    const stop = Math.min(from, Math.ceil(end - 1e-9));
    const weights: number[] = [];
    for (let s = start; s < stop; s++) {
      weights.push((Math.min(end, s + 1) - Math.max(begin, s)) / scale);
    }
    taps.push({ start, weights });
  }
  return taps;
}

/**
 * Halves each side (minimum 1) with an area filter on premultiplied alpha, so fully
 * transparent pixels do not bleed their colour into the next level.
 */
export function downsample(image: RgbaImage): RgbaImage {
  const { width: sw, height: sh, data } = image;
  const dw = Math.max(1, sw >> 1);
  const dh = Math.max(1, sh >> 1);
  const xTaps = axisTaps(sw, dw);
  const yTaps = axisTaps(sh, dh);

  const rows = new Float64Array(dw * sh * 4);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < dw; x++) {
      const { start, weights } = xTaps[x];
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0; k < weights.length; k++) {
        const s = (y * sw + start + k) * 4;
        const w = weights[k] * data[s + 3];
        r += data[s] * w;
        g += data[s + 1] * w;
        b += data[s + 2] * w;
        a += w;
      }
      const o = (y * dw + x) * 4;
      rows[o] = r;
      rows[o + 1] = g;
      rows[o + 2] = b;
      rows[o + 3] = a;
    }
  }

  const out = new Uint8Array(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const { start, weights } = yTaps[y];
    for (let x = 0; x < dw; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0; k < weights.length; k++) {
        const s = ((start + k) * dw + x) * 4;
        const w = weights[k];
        r += rows[s] * w;
        g += rows[s + 1] * w;
        b += rows[s + 2] * w;
        a += rows[s + 3] * w;
      }
      const o = (y * dw + x) * 4;
      if (a > 0) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(g / a);
        out[o + 2] = Math.round(b / a);
      }
      out[o + 3] = Math.round(a);
    }
  }
  return { width: dw, height: dh, data: out };
}

/** The full chain down to 1×1 (at most 16 levels), or just the base image. */
export function buildMipChain(base: RgbaImage, mipmaps: boolean): RgbaImage[] {
  const count = mipmaps ? mipChainLength(base.width, base.height) : 1;
  const chain = [base];
  for (let level = 1; level < count; level++) {
    chain.push(downsample(chain[level - 1]));
  }
  return chain;
}
