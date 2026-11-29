import { fail } from './errors.js';
import type { AlphaBits, BlpEncoding, BlpInfo, BlpVersion } from './types.js';

export const MAX_DIMENSION = 65535;
export const MAX_MIP_LEVELS = 16;
export const PALETTE_BYTES = 256 * 4;

/** Size of the fixed header, before the palette or JPEG header. */
export const HEADER_SIZE: Record<BlpVersion, number> = { 0: 0x1c, 1: 0x9c, 2: 0x94 };

/** BLP2 `colorEncoding` byte. */
export const BLP2_ENCODING = { jpeg: 0, palette: 1, dxt: 2, bgra: 3 } as const;

/** BLP2 `alphaType` (preferred pixel format) byte for each encoding. */
export const BLP2_ALPHA_TYPE: Record<Exclude<BlpEncoding, 'jpeg'>, number> = {
  dxt1: 0,
  dxt3: 1,
  dxt5: 7,
  // PIXEL_UNSPECIFIED, as in the client's palette textures
  palette: 8,
  bgra: 8,
};

export interface BlpHeader extends BlpInfo {
  /** Raw `alphaType` byte (BLP2 only, 0 otherwise). */
  alphaType: number;
  /** Absolute offset and size of each internal mip level (empty for BLP0). */
  mipOffsets: number[];
  mipSizes: number[];
  /** 256 BGRA entries, for palette files. */
  palette?: Uint8Array;
  /** Shared JPEG header that is prepended to each mip level, for JPEG files. */
  jpegHeader?: Uint8Array;
}

export function isAlphaBits(value: number): value is AlphaBits {
  return value === 0 || value === 1 || value === 4 || value === 8;
}

/** Number of levels in a full chain that halves each side (minimum 1) down to 1×1. */
export function mipChainLength(width: number, height: number): number {
  return Math.min(MAX_MIP_LEVELS, Math.floor(Math.log2(Math.max(width, height))) + 1);
}

export function mipDimension(size: number, level: number): number {
  return Math.max(1, size >>> level);
}

function readVersion(bytes: Uint8Array): BlpVersion {
  if (bytes.length < 4) fail('TRUNCATED', `File is ${bytes.length} bytes, too short for a BLP`);
  if (bytes[0] === 0x42 && bytes[1] === 0x4c && bytes[2] === 0x50) {
    const v = bytes[3] - 0x30;
    if (v === 0 || v === 1 || v === 2) return v;
  }
  const magic = Array.from(bytes.subarray(0, 4), (b) => b.toString(16).padStart(2, '0')).join(' ');
  return fail('BAD_MAGIC', `Not a BLP file (magic bytes ${magic})`);
}

export function parseHeader(bytes: Uint8Array): BlpHeader {
  if (!(bytes instanceof Uint8Array))
    fail('BAD_INPUT', 'Expected the file contents as a Uint8Array');
  const version = readVersion(bytes);
  const headerSize = HEADER_SIZE[version];
  if (bytes.length < headerSize) {
    fail('TRUNCATED', `BLP${version} header needs ${headerSize} bytes, file has ${bytes.length}`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (offset: number): number => view.getUint32(offset, true);

  let encoding: BlpEncoding;
  let rawAlphaBits: number;
  let alphaType = 0;
  let hasMips: boolean;
  if (version === 2) {
    if (u32(4) !== 1) fail('BAD_HEADER', `BLP2 format version is ${u32(4)}, expected 1`);
    rawAlphaBits = bytes[9];
    alphaType = bytes[10];
    hasMips = bytes[11] !== 0;
    encoding = blp2Encoding(bytes[8], alphaType);
  } else {
    const content = u32(4);
    if (content > 1) fail('UNSUPPORTED', `BLP${version} content type ${content} is unknown`);
    encoding = content === 0 ? 'jpeg' : 'palette';
    rawAlphaBits = u32(8);
    hasMips = u32(0x18) !== 0;
  }
  let alphaBits: AlphaBits;
  if (isAlphaBits(rawAlphaBits)) {
    alphaBits = rawAlphaBits;
  } else if (encoding === 'palette') {
    fail('BAD_HEADER', `Alpha bit depth ${rawAlphaBits} is invalid`);
  } else {
    // Only the palette layout depends on the depth; some client files store odd values
    // (terrain/textures/SunGlare.blp: BGRA with 136).
    alphaBits = 8;
  }

  const width = u32(0x0c);
  const height = u32(0x10);
  if (width === 0 || height === 0) fail('BAD_HEADER', `Image size ${width}×${height} is empty`);
  if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
    fail('TOO_LARGE', `Image size ${width}×${height} exceeds ${MAX_DIMENSION} per side`);
  }

  const levels = hasMips ? mipChainLength(width, height) : 1;
  const mipOffsets: number[] = [];
  const mipSizes: number[] = [];
  let mipCount = levels;
  if (version !== 0) {
    const tableOffset = version === 2 ? 0x14 : 0x1c;
    for (let i = 0; i < levels; i++) {
      const offset = u32(tableOffset + i * 4);
      const size = u32(tableOffset + 64 + i * 4);
      if (offset === 0 || size === 0) break;
      if (offset + size > bytes.length) {
        fail(
          'BAD_MIP',
          `Mip level ${i} (offset ${offset}, size ${size}) is past the end of the file`,
        );
      }
      mipOffsets.push(offset);
      mipSizes.push(size);
    }
    if (mipOffsets.length === 0) fail('BAD_MIP', 'The file has no mip level 0');
    mipCount = mipOffsets.length;
  }

  const header: BlpHeader = {
    version,
    encoding,
    alphaBits,
    width,
    height,
    mipCount,
    alphaType,
    mipOffsets,
    mipSizes,
  };
  if (encoding === 'palette') {
    if (bytes.length < headerSize + PALETTE_BYTES) fail('TRUNCATED', 'The palette is cut off');
    header.palette = bytes.subarray(headerSize, headerSize + PALETTE_BYTES);
  } else if (encoding === 'jpeg') {
    if (bytes.length < headerSize + 4) fail('TRUNCATED', 'The JPEG header size is cut off');
    const size = u32(headerSize);
    const start = headerSize + 4;
    if (start + size > bytes.length) fail('TRUNCATED', `The ${size}-byte JPEG header is cut off`);
    header.jpegHeader = bytes.subarray(start, start + size);
  }
  return header;
}

function blp2Encoding(colorEncoding: number, alphaType: number): BlpEncoding {
  switch (colorEncoding) {
    case BLP2_ENCODING.jpeg:
      return 'jpeg';
    case BLP2_ENCODING.palette:
      return 'palette';
    case BLP2_ENCODING.bgra:
      return 'bgra';
    case BLP2_ENCODING.dxt:
      if (alphaType === BLP2_ALPHA_TYPE.dxt1) return 'dxt1';
      if (alphaType === BLP2_ALPHA_TYPE.dxt3) return 'dxt3';
      if (alphaType === BLP2_ALPHA_TYPE.dxt5) return 'dxt5';
      return fail('UNSUPPORTED', `DXT pixel format ${alphaType} is not DXT1, DXT3 or DXT5`);
    default:
      return fail('UNSUPPORTED', `BLP2 color encoding ${colorEncoding} is unknown`);
  }
}
