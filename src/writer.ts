import { encodeBgra } from './bgra.js';
import { encodeDxt } from './dxt-encode.js';
import { fail } from './errors.js';
import {
  BLP2_ALPHA_TYPE,
  BLP2_ENCODING,
  HEADER_SIZE,
  MAX_DIMENSION,
  PALETTE_BYTES,
  isAlphaBits,
} from './header.js';
import { encodeBlpJpeg } from './jpeg-blp.js';
import { buildMipChain } from './mipmaps.js';
import { packAlpha } from './palette.js';
import { buildPalette, mapToPalette } from './quantize.js';
import type {
  AlphaBits,
  Blp0Files,
  BlpEncoding,
  BlpVersion,
  EncodeOptions,
  RgbaImage,
} from './types.js';

const BLP2_COLOR_ENCODING: Record<BlpEncoding, number> = {
  jpeg: BLP2_ENCODING.jpeg,
  palette: BLP2_ENCODING.palette,
  bgra: BLP2_ENCODING.bgra,
  dxt1: BLP2_ENCODING.dxt,
  dxt3: BLP2_ENCODING.dxt,
  dxt5: BLP2_ENCODING.dxt,
};

/** BLP0/BLP1 content field: 0 JPEG, 1 palette. */
const BLP1_CONTENT: Partial<Record<BlpEncoding, number>> = { jpeg: 0, palette: 1 };

const ENCODINGS: Record<BlpVersion, readonly BlpEncoding[]> = {
  0: ['palette', 'jpeg'],
  1: ['palette', 'jpeg'],
  2: ['palette', 'dxt1', 'dxt3', 'dxt5', 'bgra'],
};

/** Alpha depths each encoding can declare; the first one is used for 'auto' with partial alpha. */
const ALPHA_DEPTHS: Record<BlpEncoding, readonly AlphaBits[]> = {
  palette: [8, 4, 1, 0],
  bgra: [8, 0],
  dxt1: [1, 0],
  dxt3: [8, 4],
  dxt5: [8],
  jpeg: [8, 0],
};

type AlphaKind = 'opaque' | 'binary' | 'partial';

/** Checks an RGBA image argument and returns its pixels as a plain Uint8Array view. */
export function checkImage(image: RgbaImage): RgbaImage {
  if (typeof image !== 'object' || image === null) fail('BAD_INPUT', 'Expected an RGBA image');
  const { width, height } = image;
  const data: unknown = image.data;
  for (const [name, value] of [
    ['width', width],
    ['height', height],
  ] as const) {
    if (!Number.isInteger(value) || value < 1 || value > MAX_DIMENSION) {
      fail('BAD_INPUT', `Image ${name} ${value} must be an integer in 1..${MAX_DIMENSION}`);
    }
  }
  if (!(data instanceof Uint8Array || data instanceof Uint8ClampedArray)) {
    fail('BAD_INPUT', 'Image data must be a Uint8Array or Uint8ClampedArray');
  }
  if (data.length !== width * height * 4) {
    fail(
      'BAD_INPUT',
      `Image data has ${data.length} bytes, ${width}×${height} RGBA needs ${width * height * 4}`,
    );
  }
  return { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.length) };
}

export function alphaKind(rgba: Uint8Array): AlphaKind {
  let kind: AlphaKind = 'opaque';
  for (let i = 3; i < rgba.length; i += 4) {
    const a = rgba[i];
    if (a === 255) continue;
    if (a !== 0) return 'partial';
    kind = 'binary';
  }
  return kind;
}

function resolveAlphaBits(
  requested: AlphaBits | 'auto' | undefined,
  encoding: BlpEncoding,
  rgba: Uint8Array,
): AlphaBits {
  const allowed = ALPHA_DEPTHS[encoding];
  if (requested === undefined || requested === 'auto') {
    const kind = alphaKind(rgba);
    if (encoding === 'dxt3' || encoding === 'dxt5') return 8;
    if (kind === 'opaque') return 0;
    if (kind === 'binary' && allowed.includes(1)) return 1;
    return allowed[0];
  }
  if (!isAlphaBits(requested))
    fail('BAD_INPUT', `alphaBits ${String(requested)} must be 0, 1, 4, 8 or 'auto'`);
  if (!allowed.includes(requested)) {
    fail(
      'UNSUPPORTED',
      `${encoding} cannot store ${requested}-bit alpha (use ${allowed.join(', ')})`,
    );
  }
  return requested;
}

interface Payload {
  /** Palette or `u32 size + JPEG header`, written right after the fixed header. */
  extended: Uint8Array;
  levels: Uint8Array[];
}

function encodePayload(
  chain: RgbaImage[],
  encoding: BlpEncoding,
  alphaBits: AlphaBits,
  options: EncodeOptions,
): Payload {
  switch (encoding) {
    case 'palette': {
      const cutoff = alphaBits === 0 ? 0 : alphaBits === 1 ? 128 : 1;
      const rgb = buildPalette(chain[0].data, cutoff);
      const extended = new Uint8Array(PALETTE_BYTES);
      for (let p = 0; p < rgb.length / 3; p++) {
        extended[p * 4] = rgb[p * 3 + 2];
        extended[p * 4 + 1] = rgb[p * 3 + 1];
        extended[p * 4 + 2] = rgb[p * 3];
      }
      const levels = chain.map(({ width, height, data }) => {
        const indices = mapToPalette(data, width, height, rgb, options.dither === true, cutoff);
        const alpha = packAlpha(data, alphaBits);
        const level = new Uint8Array(indices.length + alpha.length);
        level.set(indices);
        level.set(alpha, indices.length);
        return level;
      });
      return { extended, levels };
    }
    case 'bgra':
      return {
        extended: new Uint8Array(PALETTE_BYTES),
        levels: chain.map((level) => encodeBgra(level.data, alphaBits !== 0)),
      };
    case 'jpeg':
      return encodeBlpJpeg(chain, alphaBits, options.jpegQuality ?? 90);
    default:
      return {
        extended: new Uint8Array(PALETTE_BYTES),
        levels: chain.map((level) =>
          encodeDxt(level, encoding, alphaBits !== 0, options.dxtQuality ?? 'fast'),
        ),
      };
  }
}

function validateOptions(options: EncodeOptions): void {
  if (typeof options !== 'object' || options === null)
    fail('BAD_INPUT', 'Options must be an object');
  const { version, jpegQuality, dxtQuality } = options;
  if (version !== undefined && version !== 0 && version !== 1 && version !== 2) {
    fail('BAD_INPUT', `version ${String(version)} must be 0, 1 or 2`);
  }
  if (
    jpegQuality !== undefined &&
    !(Number.isInteger(jpegQuality) && jpegQuality >= 1 && jpegQuality <= 100)
  ) {
    fail('BAD_INPUT', `jpegQuality ${jpegQuality} must be an integer in 1..100`);
  }
  if (dxtQuality !== undefined && dxtQuality !== 'fast' && dxtQuality !== 'high') {
    fail('BAD_INPUT', `dxtQuality ${String(dxtQuality)} must be 'fast' or 'high'`);
  }
}

/**
 * Encodes an RGBA image as a BLP file. BLP0 keeps its mip levels in external files, so for
 * version 0 the result also holds the `.b00`… contents.
 */
export function encodeBlp(image: RgbaImage, options: EncodeOptions & { version: 0 }): Blp0Files;
export function encodeBlp(
  image: RgbaImage,
  options?: EncodeOptions & { version?: 1 | 2 },
): Uint8Array;
export function encodeBlp(image: RgbaImage, options?: EncodeOptions): Uint8Array | Blp0Files;
export function encodeBlp(image: RgbaImage, options: EncodeOptions = {}): Uint8Array | Blp0Files {
  validateOptions(options);
  const base = checkImage(image);
  const version = options.version ?? 2;
  const encoding =
    options.encoding ??
    (version === 2 ? (alphaKind(base.data) === 'opaque' ? 'dxt1' : 'dxt5') : 'palette');
  if (!ENCODINGS[version].includes(encoding)) {
    fail(
      'UNSUPPORTED',
      `BLP${version} cannot be written as ${String(encoding)} (use ${ENCODINGS[version].join(', ')})`,
    );
  }
  const alphaBits = resolveAlphaBits(options.alphaBits, encoding, base.data);
  const chain = buildMipChain(base, options.mipmaps ?? true);
  const { extended, levels } = encodePayload(chain, encoding, alphaBits, options);

  const headerSize = HEADER_SIZE[version];
  const dataStart = headerSize + extended.length;
  const internal = version === 0 ? [] : levels;
  const total = internal.reduce((sum, level) => sum + level.length, dataStart);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set([0x42, 0x4c, 0x50, 0x30 + version]);
  if (version === 2) {
    view.setUint32(4, 1, true);
    out[8] = BLP2_COLOR_ENCODING[encoding];
    out[9] = alphaBits;
    out[10] = BLP2_ALPHA_TYPE[encoding as Exclude<BlpEncoding, 'jpeg'>];
    out[11] = levels.length > 1 ? 1 : 0;
  } else {
    view.setUint32(4, BLP1_CONTENT[encoding] as number, true);
    view.setUint32(8, alphaBits, true);
    // "Picture type" in Warcraft III files: 4 for palette with alpha, 5 otherwise.
    view.setUint32(0x14, encoding === 'palette' && alphaBits !== 0 ? 4 : 5, true);
    view.setUint32(0x18, levels.length > 1 ? 1 : 0, true);
  }
  view.setUint32(0x0c, base.width, true);
  view.setUint32(0x10, base.height, true);
  out.set(extended, headerSize);

  const tableOffset = version === 2 ? 0x14 : 0x1c;
  let offset = dataStart;
  internal.forEach((level, i) => {
    view.setUint32(tableOffset + i * 4, offset, true);
    view.setUint32(tableOffset + 64 + i * 4, level.length, true);
    out.set(level, offset);
    offset += level.length;
  });
  return version === 0 ? { blp: out, externalMips: levels } : out;
}

/** True when both sides are powers of two, the sizes the game clients expect. */
export function isPowerOfTwo(width: number, height: number): boolean {
  const pot = (n: number): boolean => Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
  return pot(width) && pot(height);
}
