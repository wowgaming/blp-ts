/** Hand-written BLP builders, independent of the library's writer. */

export interface RawBlp2 {
  colorEncoding: number;
  alphaBits: number;
  alphaType: number;
  hasMips?: number;
  width: number;
  height: number;
  formatVersion?: number;
  /** 1024 bytes, or for JPEG the `u32 size + header` block. Default 1024 zero bytes. */
  extended?: Uint8Array;
  mips: Uint8Array[];
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function blp2(spec: RawBlp2): Uint8Array {
  const header = new Uint8Array(0x94);
  const view = new DataView(header.buffer);
  header.set([0x42, 0x4c, 0x50, 0x32]);
  view.setUint32(4, spec.formatVersion ?? 1, true);
  header[8] = spec.colorEncoding;
  header[9] = spec.alphaBits;
  header[10] = spec.alphaType;
  header[11] = spec.hasMips ?? (spec.mips.length > 1 ? 1 : 0);
  view.setUint32(12, spec.width, true);
  view.setUint32(16, spec.height, true);
  const extended = spec.extended ?? new Uint8Array(1024);
  let offset = header.length + extended.length;
  spec.mips.forEach((mip, i) => {
    view.setUint32(0x14 + i * 4, offset, true);
    view.setUint32(0x54 + i * 4, mip.length, true);
    offset += mip.length;
  });
  return concat([header, extended, ...spec.mips]);
}

export interface RawBlp1 {
  version: 0 | 1;
  content: number;
  alphaBits: number;
  width: number;
  height: number;
  hasMips?: number;
  extra?: number;
  extended: Uint8Array;
  /** Internal mips for BLP1; ignored for BLP0. */
  mips?: Uint8Array[];
}

export function blp1(spec: RawBlp1): Uint8Array {
  const size = spec.version === 1 ? 0x9c : 0x1c;
  const header = new Uint8Array(size);
  const view = new DataView(header.buffer);
  header.set([0x42, 0x4c, 0x50, 0x30 + spec.version]);
  view.setUint32(4, spec.content, true);
  view.setUint32(8, spec.alphaBits, true);
  view.setUint32(12, spec.width, true);
  view.setUint32(16, spec.height, true);
  view.setUint32(0x14, spec.extra ?? 5, true);
  const mips = spec.version === 1 ? (spec.mips ?? []) : [];
  view.setUint32(0x18, spec.hasMips ?? (mips.length > 1 ? 1 : 0), true);
  let offset = size + spec.extended.length;
  mips.forEach((mip, i) => {
    view.setUint32(0x1c + i * 4, offset, true);
    view.setUint32(0x5c + i * 4, mip.length, true);
    offset += mip.length;
  });
  return concat([header, spec.extended, ...mips]);
}

/** `u32 size` followed by the bytes, the BLP JPEG header block. */
export function jpegBlock(header: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + header.length);
  new DataView(out.buffer).setUint32(0, header.length, true);
  out.set(header, 4);
  return out;
}

/** A BGRA palette whose entry i is (r = i, g = 255 - i, b = i ^ 0x55). */
export function rampPalette(): Uint8Array {
  const palette = new Uint8Array(1024);
  for (let i = 0; i < 256; i++) palette.set([i ^ 0x55, 255 - i, i, 0], i * 4);
  return palette;
}

/** Deterministic RGBA test pattern; `alpha` picks the alpha channel shape. */
export function pattern(
  width: number,
  height: number,
  alpha: 'opaque' | 'binary' | 'partial' = 'opaque',
  colours = Infinity,
): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      let r = (x * 255) / Math.max(1, width - 1);
      let g = (y * 255) / Math.max(1, height - 1);
      let b = ((x + y) * 97) % 256;
      if (colours !== Infinity) {
        const k = (x * 31 + y * 17) % colours;
        r = (k * 53) % 256;
        g = (k * 101) % 256;
        b = (k * 29 + 7) % 256;
      }
      data[o] = Math.round(r);
      data[o + 1] = Math.round(g);
      data[o + 2] = Math.round(b);
      data[o + 3] =
        alpha === 'opaque'
          ? 255
          : alpha === 'binary'
            ? ((x >> 2) + (y >> 2)) % 2
              ? 255
              : 0
            : (x * 40 + y * 13) % 256;
    }
  }
  return { width, height, data };
}

export function maxChannelDiff(a: Uint8Array, b: Uint8Array): number {
  let max = 0;
  for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i]! - b[i]!));
  return max;
}

export function meanAbsError(a: Uint8Array, b: Uint8Array, channels = [0, 1, 2, 3]): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    for (const c of channels) {
      sum += Math.abs(a[i + c]! - b[i + c]!);
      n++;
    }
  }
  return sum / n;
}

export function psnr(a: Uint8Array, b: Uint8Array, channels = [0, 1, 2]): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    for (const c of channels) {
      const d = a[i + c]! - b[i + c]!;
      sum += d * d;
      n++;
    }
  }
  return sum === 0 ? Infinity : 10 * Math.log10((255 * 255) / (sum / n));
}
