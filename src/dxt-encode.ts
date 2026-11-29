/*
  DXT1/DXT3/DXT5 block compressor. The colour endpoint search (single-colour tables, principal
  axis, least-squares refinement) and the DXT5 alpha indexing follow stb_dxt by Fabian "ryg"
  Giesen (https://github.com/nothings/stb, public domain / MIT). Changes: indices are chosen by
  exact nearest colour against what decoders produce, and DXT1 blocks with transparent pixels
  use the three-colour mode with index 3 for 1-bit alpha.
*/
import { dxtBlockBytes, type DxtFormat } from './dxt-decode.js';
import type { RgbaImage } from './types.js';

const expand5 = (v: number): number => (v << 3) | (v >> 2);
const expand6 = (v: number): number => (v << 2) | (v >> 4);

/**
 * For every 8-bit target, the endpoint pair (max, min) whose 2/3·max + 1/3·min interpolation,
 * as decoders compute it, comes closest. Like stb_dxt it also charges 3% of the endpoint
 * distance, the interpolation error DX10 hardware is allowed.
 */
function singleColourTable(bits: number): Uint8Array {
  const size = 1 << bits;
  const expand = bits === 5 ? expand5 : expand6;
  const table = new Uint8Array(512);
  for (let target = 0; target < 256; target++) {
    let bestError = Infinity;
    for (let max = 0; max < size; max++) {
      for (let min = 0; min < size; min++) {
        const value = ((2 * expand(max) + expand(min)) / 3) | 0;
        const error = Math.abs(value - target) + (Math.abs(expand(max) - expand(min)) * 3) / 100;
        if (error < bestError) {
          bestError = error;
          table[target * 2] = max;
          table[target * 2 + 1] = min;
        }
      }
    }
  }
  return table;
}

let match5: Uint8Array | undefined;
let match6: Uint8Array | undefined;

/** Endpoints (max, min) that reproduce one colour through index 2. */
function singleColour(r: number, g: number, b: number): [number, number] {
  match5 ??= singleColourTable(5);
  match6 ??= singleColourTable(6);
  const max = (match5[r * 2] << 11) | (match6[g * 2] << 5) | match5[b * 2];
  const min = (match5[r * 2 + 1] << 11) | (match6[g * 2 + 1] << 5) | match5[b * 2 + 1];
  return [max, min];
}

/** 8-bit channel → n-bit with rounding (stb_dxt's Mul8Bit). */
function quantize(v: number, max: number): number {
  const t = v * max + 128;
  return (t + (t >> 8)) >> 8;
}

function to565(block: Uint8Array, p: number): number {
  return (
    (quantize(block[p * 4], 31) << 11) |
    (quantize(block[p * 4 + 1], 63) << 5) |
    quantize(block[p * 4 + 2], 31)
  );
}

/** The colours a decoder builds from the endpoints, as RGB triples (4, or 3 without index 3). */
function blockColours(c0: number, c1: number, fourColour: boolean): number[] {
  const r0 = expand5(c0 >> 11);
  const g0 = expand6((c0 >> 5) & 0x3f);
  const b0 = expand5(c0 & 0x1f);
  const r1 = expand5(c1 >> 11);
  const g1 = expand6((c1 >> 5) & 0x3f);
  const b1 = expand5(c1 & 0x1f);
  if (!fourColour) {
    return [r0, g0, b0, r1, g1, b1, (r0 + r1) >> 1, (g0 + g1) >> 1, (b0 + b1) >> 1];
  }
  return [
    r0,
    g0,
    b0,
    r1,
    g1,
    b1,
    ((2 * r0 + r1) / 3) | 0,
    ((2 * g0 + g1) / 3) | 0,
    ((2 * b0 + b1) / 3) | 0,
    ((r0 + 2 * r1) / 3) | 0,
    ((g0 + 2 * g1) / 3) | 0,
    ((b0 + 2 * b1) / 3) | 0,
  ];
}

/** Indices of the nearest colour for the given pixels; every other pixel gets index 3. */
function matchColours(block: Uint8Array, colours: number[], pixels: readonly number[]): number {
  let mask = 0xffffffff;
  for (const p of pixels) {
    let best = 0;
    let bestDistance = Infinity;
    for (let c = 0; c < colours.length / 3; c++) {
      const dr = block[p * 4] - colours[c * 3];
      const dg = block[p * 4 + 1] - colours[c * 3 + 1];
      const db = block[p * 4 + 2] - colours[c * 3 + 2];
      const d = dr * dr + dg * dg + db * db;
      if (d < bestDistance) {
        bestDistance = d;
        best = c;
      }
    }
    mask = (mask & ~(3 << (p * 2))) | (best << (p * 2));
  }
  return mask >>> 0;
}

/** Endpoints at the extremes of the pixels' principal axis (power iteration on the covariance). */
function principalEndpoints(block: Uint8Array, pixels: readonly number[]): [number, number] {
  const mu = [0, 0, 0];
  const min = [255, 255, 255];
  const max = [0, 0, 0];
  for (const p of pixels) {
    for (let c = 0; c < 3; c++) {
      const v = block[p * 4 + c];
      mu[c] += v;
      if (v < min[c]) min[c] = v;
      if (v > max[c]) max[c] = v;
    }
  }
  for (let c = 0; c < 3; c++) mu[c] /= pixels.length;
  const cov = [0, 0, 0, 0, 0, 0];
  for (const p of pixels) {
    const r = block[p * 4] - mu[0];
    const g = block[p * 4 + 1] - mu[1];
    const b = block[p * 4 + 2] - mu[2];
    cov[0] += r * r;
    cov[1] += r * g;
    cov[2] += r * b;
    cov[3] += g * g;
    cov[4] += g * b;
    cov[5] += b * b;
  }
  let vr = max[0] - min[0];
  let vg = max[1] - min[1];
  let vb = max[2] - min[2];
  for (let i = 0; i < 4; i++) {
    const r = vr * cov[0] + vg * cov[1] + vb * cov[2];
    const g = vr * cov[1] + vg * cov[3] + vb * cov[4];
    const b = vr * cov[2] + vg * cov[4] + vb * cov[5];
    vr = r;
    vg = g;
    vb = b;
  }
  const magnitude = Math.max(Math.abs(vr), Math.abs(vg), Math.abs(vb));
  if (magnitude < 4) {
    // Too little spread to trust the axis: use luminance.
    vr = 299;
    vg = 587;
    vb = 114;
  } else {
    const scale = 512 / magnitude;
    vr = Math.trunc(vr * scale);
    vg = Math.trunc(vg * scale);
    vb = Math.trunc(vb * scale);
  }
  let minDot = Infinity;
  let maxDot = -Infinity;
  let minPixel = pixels[0];
  let maxPixel = pixels[0];
  for (const p of pixels) {
    const dot = block[p * 4] * vr + block[p * 4 + 1] * vg + block[p * 4 + 2] * vb;
    if (dot < minDot) {
      minDot = dot;
      minPixel = p;
    }
    if (dot > maxDot) {
      maxDot = dot;
      maxPixel = p;
    }
  }
  return [to565(block, maxPixel), to565(block, minPixel)];
}

const clamp = (v: number, max: number): number => Math.min(max, Math.max(0, Math.trunc(v)));

/** Least-squares endpoints for the current four-colour indices (stb_dxt's RefineBlock). */
function refine(block: Uint8Array, mask: number): [number, number] {
  // All 16 indices are equal exactly when (mask ^ (mask << 2)) < 4.
  if ((mask ^ (mask << 2)) >>> 0 < 4) {
    let r = 8;
    let g = 8;
    let b = 8;
    for (let p = 0; p < 16; p++) {
      r += block[p * 4];
      g += block[p * 4 + 1];
      b += block[p * 4 + 2];
    }
    return singleColour(r >> 4, g >> 4, b >> 4);
  }
  // Weight of the max endpoint, ×3, for indices 0 (max), 1 (min), 2 (2/3 max), 3 (1/3 max).
  const weights = [3, 0, 2, 1];
  let xx = 0;
  let yy = 0;
  let xy = 0;
  const at1 = [0, 0, 0];
  const at2 = [0, 0, 0];
  for (let p = 0; p < 16; p++) {
    const w1 = weights[(mask >>> (p * 2)) & 3];
    const w2 = 3 - w1;
    xx += w1 * w1;
    yy += w2 * w2;
    xy += w1 * w2;
    for (let c = 0; c < 3; c++) {
      at1[c] += w1 * block[p * 4 + c];
      at2[c] += w2 * block[p * 4 + c];
    }
  }
  const f = 3 / 255 / (xx * yy - xy * xy);
  const solve = (c: number, bits: number, max: boolean): number => {
    const v = max ? at1[c] * yy - at2[c] * xy : at2[c] * xx - at1[c] * xy;
    return clamp(v * f * bits + 0.5, bits);
  };
  const endpoint = (max: boolean): number =>
    (solve(0, 31, max) << 11) | (solve(1, 63, max) << 5) | solve(2, 31, max);
  return [endpoint(true), endpoint(false)];
}

const ALL = Array.from({ length: 16 }, (_, i) => i);

/** Writes the four-colour block (DXT1 opaque, DXT3, DXT5) for 16 RGBA pixels. */
function colourBlock(block: Uint8Array, out: Uint8Array, o: number, passes: number): void {
  let max: number;
  let min: number;
  let mask: number;
  let constant = true;
  for (let i = 4; i < 64 && constant; i++) {
    constant = (i & 3) === 3 || block[i] === block[i & 3];
  }
  if (constant) {
    [max, min] = singleColour(block[0], block[1], block[2]);
    mask = 0xaaaaaaaa;
  } else {
    [max, min] = principalEndpoints(block, ALL);
    mask = max === min ? 0 : matchColours(block, blockColours(max, min, true), ALL);
    for (let pass = 0; pass < passes; pass++) {
      const previous = mask;
      const [nextMax, nextMin] = refine(block, mask);
      if (nextMax !== max || nextMin !== min) {
        max = nextMax;
        min = nextMin;
        if (max === min) {
          mask = 0;
          break;
        }
        mask = matchColours(block, blockColours(max, min, true), ALL);
      }
      if (mask === previous) break;
    }
  }
  // Four-colour mode needs c0 > c1; swapping the endpoints swaps indices 0↔1 and 2↔3.
  if (max < min) {
    [max, min] = [min, max];
    mask = (mask ^ 0x55555555) >>> 0;
  }
  writeColourBlock(out, o, max, min, mask);
}

/** DXT1 block with transparent pixels: three colours (c0 ≤ c1) plus index 3 for alpha < 128. */
function punchThroughBlock(block: Uint8Array, out: Uint8Array, o: number): void {
  const opaque = ALL.filter((p) => block[p * 4 + 3] >= 128);
  if (opaque.length === 0) {
    writeColourBlock(out, o, 0, 0, 0xffffffff);
    return;
  }
  let [c0, c1] = principalEndpoints(block, opaque);
  if (c0 > c1) [c0, c1] = [c1, c0];
  writeColourBlock(out, o, c0, c1, matchColours(block, blockColours(c0, c1, false), opaque));
}

function writeColourBlock(out: Uint8Array, o: number, c0: number, c1: number, mask: number): void {
  out[o] = c0 & 0xff;
  out[o + 1] = c0 >> 8;
  out[o + 2] = c1 & 0xff;
  out[o + 3] = c1 >> 8;
  out[o + 4] = mask & 0xff;
  out[o + 5] = (mask >>> 8) & 0xff;
  out[o + 6] = (mask >>> 16) & 0xff;
  out[o + 7] = mask >>> 24;
}

/** DXT3 alpha: 4 bits per pixel, low nibble first. */
function explicitAlphaBlock(block: Uint8Array, out: Uint8Array, o: number): void {
  for (let i = 0; i < 8; i++) {
    out[o + i] = Math.round(block[i * 8 + 3] / 17) | (Math.round(block[i * 8 + 7] / 17) << 4);
  }
}

/** DXT5 alpha: max/min endpoints (eight-value mode) and stb_dxt's optimal index selection. */
function interpolatedAlphaBlock(block: Uint8Array, out: Uint8Array, o: number): void {
  let min = 255;
  let max = 0;
  for (let p = 0; p < 16; p++) {
    const a = block[p * 4 + 3];
    if (a < min) min = a;
    if (a > max) max = a;
  }
  out[o] = max;
  out[o + 1] = min;
  const dist = max - min;
  const dist4 = dist * 4;
  const dist2 = dist * 2;
  const bias = (dist < 8 ? dist - 1 : (dist >> 1) + 2) - min * 7;
  let bits = 0;
  let acc = 0;
  let d = o + 2;
  for (let p = 0; p < 16; p++) {
    let a = block[p * 4 + 3] * 7 + bias;
    // Linear position 0 (min) … 7 (max), then mapped to the DXT5 index order.
    let index = 0;
    if (a >= dist4) {
      index += 4;
      a -= dist4;
    }
    if (a >= dist2) {
      index += 2;
      a -= dist2;
    }
    if (a >= dist) index += 1;
    index = -index & 7;
    if (index < 2) index ^= 1;
    acc |= index << bits;
    bits += 3;
    if (bits >= 8) {
      out[d++] = acc & 0xff;
      acc >>= 8;
      bits -= 8;
    }
  }
}

/**
 * Encodes RGBA as DXT1/3/5 blocks. Edge blocks of sizes that are not multiples of 4 repeat the
 * last row and column. For DXT1, `alpha` makes pixels with alpha < 128 transparent.
 */
export function encodeDxt(
  image: RgbaImage,
  format: DxtFormat,
  alpha: boolean,
  quality: 'fast' | 'high',
): Uint8Array {
  const { width, height, data } = image;
  const blocksX = Math.ceil(width / 4);
  const blocksY = Math.ceil(height / 4);
  const blockBytes = dxtBlockBytes(format);
  const out = new Uint8Array(blocksX * blocksY * blockBytes);
  const block = new Uint8Array(64);
  const passes = quality === 'high' ? 2 : 1;
  let o = 0;
  for (let by = 0; by < blocksY; by++) {
    for (let bx = 0; bx < blocksX; bx++, o += blockBytes) {
      let transparent = false;
      for (let p = 0; p < 16; p++) {
        const x = Math.min(bx * 4 + (p & 3), width - 1);
        const y = Math.min(by * 4 + (p >> 2), height - 1);
        const s = (y * width + x) * 4;
        block.set(data.subarray(s, s + 4), p * 4);
        if (block[p * 4 + 3] < 128) transparent = true;
      }
      if (format === 'dxt1') {
        if (alpha && transparent) punchThroughBlock(block, out, o);
        else colourBlock(block, out, o, passes);
      } else {
        if (format === 'dxt3') explicitAlphaBlock(block, out, o);
        else interpolatedAlphaBlock(block, out, o);
        colourBlock(block, out, o + 8, passes);
      }
    }
  }
  return out;
}
