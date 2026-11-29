export type DxtFormat = 'dxt1' | 'dxt3' | 'dxt5';

export function dxtBlockBytes(format: DxtFormat): number {
  return format === 'dxt1' ? 8 : 16;
}

/** Bytes of one DXT mip level: 4×4 blocks, edge blocks padded. */
export function dxtMipSize(width: number, height: number, format: DxtFormat): number {
  return Math.ceil(width / 4) * Math.ceil(height / 4) * dxtBlockBytes(format);
}

const palette = new Uint8Array(16);
const alphas = new Uint8Array(16);

/**
 * Fills `palette` with the four RGBA colours of the colour block at `o`. DXT1 blocks with
 * c0 ≤ c1 use three colours plus index 3, which is transparent black when `punchThrough` is set
 * and opaque black otherwise. DXT3/DXT5 colour blocks always use four colours.
 */
function colourBlock(
  src: Uint8Array,
  o: number,
  threeColour: boolean,
  punchThrough: boolean,
): void {
  const c0 = src[o] | (src[o + 1] << 8);
  const c1 = src[o + 2] | (src[o + 3] << 8);
  const r0 = ((c0 >> 11) << 3) | (c0 >> 13);
  const g0 = (((c0 >> 5) & 0x3f) << 2) | ((c0 >> 9) & 3);
  const b0 = ((c0 & 0x1f) << 3) | ((c0 >> 2) & 7);
  const r1 = ((c1 >> 11) << 3) | (c1 >> 13);
  const g1 = (((c1 >> 5) & 0x3f) << 2) | ((c1 >> 9) & 3);
  const b1 = ((c1 & 0x1f) << 3) | ((c1 >> 2) & 7);
  palette[0] = r0;
  palette[1] = g0;
  palette[2] = b0;
  palette[4] = r1;
  palette[5] = g1;
  palette[6] = b1;
  palette[3] = palette[7] = palette[11] = 255;
  if (c0 > c1 || !threeColour) {
    palette[8] = ((2 * r0 + r1) / 3) | 0;
    palette[9] = ((2 * g0 + g1) / 3) | 0;
    palette[10] = ((2 * b0 + b1) / 3) | 0;
    palette[12] = ((r0 + 2 * r1) / 3) | 0;
    palette[13] = ((g0 + 2 * g1) / 3) | 0;
    palette[14] = ((b0 + 2 * b1) / 3) | 0;
    palette[15] = 255;
  } else {
    palette[8] = (r0 + r1) >> 1;
    palette[9] = (g0 + g1) >> 1;
    palette[10] = (b0 + b1) >> 1;
    palette[12] = palette[13] = palette[14] = 0;
    palette[15] = punchThrough ? 0 : 255;
  }
}

/** Fills `alphas` with the 16 alpha values of the DXT3 alpha block at `o`. */
function explicitAlphaBlock(src: Uint8Array, o: number): void {
  for (let i = 0; i < 8; i++) {
    const b = src[o + i];
    alphas[i * 2] = (b & 0xf) * 17;
    alphas[i * 2 + 1] = (b >> 4) * 17;
  }
}

const alphaTable = new Uint8Array(8);

/** Fills `alphas` with the 16 alpha values of the DXT5 interpolated alpha block at `o`. */
function interpolatedAlphaBlock(src: Uint8Array, o: number): void {
  const a0 = src[o];
  const a1 = src[o + 1];
  alphaTable[0] = a0;
  alphaTable[1] = a1;
  if (a0 > a1) {
    for (let i = 1; i < 7; i++) alphaTable[i + 1] = (((7 - i) * a0 + i * a1) / 7) | 0;
  } else {
    for (let i = 1; i < 5; i++) alphaTable[i + 1] = (((5 - i) * a0 + i * a1) / 5) | 0;
    alphaTable[6] = 0;
    alphaTable[7] = 255;
  }
  // 48 bits of 3-bit indices, split into two 24-bit halves (8 pixels each)
  for (let half = 0; half < 2; half++) {
    const p = o + 2 + half * 3;
    const bits = src[p] | (src[p + 1] << 8) | (src[p + 2] << 16);
    for (let i = 0; i < 8; i++) alphas[half * 8 + i] = alphaTable[(bits >> (i * 3)) & 7];
  }
}

/**
 * Decodes DXT1/3/5 data to RGBA. `src` must hold every block of the level. For DXT1,
 * `punchThrough` makes index 3 of three-colour blocks transparent (files with 1-bit alpha).
 */
export function decodeDxt(
  src: Uint8Array,
  width: number,
  height: number,
  format: DxtFormat,
  punchThrough: boolean,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const blocksX = Math.ceil(width / 4);
  const blocksY = Math.ceil(height / 4);
  const blockBytes = dxtBlockBytes(format);
  let o = 0;
  for (let by = 0; by < blocksY; by++) {
    for (let bx = 0; bx < blocksX; bx++, o += blockBytes) {
      const colourOffset = format === 'dxt1' ? o : o + 8;
      colourBlock(src, colourOffset, format === 'dxt1', punchThrough);
      if (format === 'dxt3') explicitAlphaBlock(src, o);
      else if (format === 'dxt5') interpolatedAlphaBlock(src, o);
      const indices =
        src[colourOffset + 4] |
        (src[colourOffset + 5] << 8) |
        (src[colourOffset + 6] << 16) |
        (src[colourOffset + 7] << 24);
      for (let py = 0; py < 4; py++) {
        const y = by * 4 + py;
        if (y >= height) break;
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          if (x >= width) break;
          const i = py * 4 + px;
          const c = ((indices >>> (i * 2)) & 3) * 4;
          const d = (y * width + x) * 4;
          out[d] = palette[c];
          out[d + 1] = palette[c + 1];
          out[d + 2] = palette[c + 2];
          out[d + 3] = format === 'dxt1' ? palette[c + 3] : alphas[i];
        }
      }
    }
  }
  return out;
}
