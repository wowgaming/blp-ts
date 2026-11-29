import type { AlphaBits } from './types.js';

/** Bytes used by one palette mip level: one index per pixel, then the packed alpha. */
export function paletteMipSize(width: number, height: number, alphaBits: AlphaBits): number {
  const n = width * height;
  return n + Math.ceil((n * alphaBits) / 8);
}

/** Decodes indices into a 256-entry BGRA palette, plus the separate 0/1/4/8-bit alpha. */
export function decodePalette(
  src: Uint8Array,
  width: number,
  height: number,
  palette: Uint8Array,
  alphaBits: AlphaBits,
): Uint8Array {
  const n = width * height;
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const p = src[i] * 4;
    const o = i * 4;
    out[o] = palette[p + 2];
    out[o + 1] = palette[p + 1];
    out[o + 2] = palette[p];
    out[o + 3] = 255;
  }
  if (alphaBits === 8) {
    for (let i = 0; i < n; i++) out[i * 4 + 3] = src[n + i];
  } else if (alphaBits === 4) {
    for (let i = 0; i < n; i++) out[i * 4 + 3] = ((src[n + (i >> 1)] >> ((i & 1) * 4)) & 0xf) * 17;
  } else if (alphaBits === 1) {
    for (let i = 0; i < n; i++) out[i * 4 + 3] = (src[n + (i >> 3)] >> (i & 7)) & 1 ? 255 : 0;
  }
  return out;
}

/** Packs the alpha channel of `rgba` at the given depth (LSB first, as BLP stores it). */
export function packAlpha(rgba: Uint8Array, alphaBits: AlphaBits): Uint8Array {
  const n = rgba.length / 4;
  const out = new Uint8Array(Math.ceil((n * alphaBits) / 8));
  if (alphaBits === 8) {
    for (let i = 0; i < n; i++) out[i] = rgba[i * 4 + 3];
  } else if (alphaBits === 4) {
    for (let i = 0; i < n; i++) out[i >> 1] |= Math.round(rgba[i * 4 + 3] / 17) << ((i & 1) * 4);
  } else if (alphaBits === 1) {
    for (let i = 0; i < n; i++) if (rgba[i * 4 + 3] >= 128) out[i >> 3] |= 1 << (i & 7);
  }
  return out;
}
