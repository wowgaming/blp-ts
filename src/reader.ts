import { decodeBgra, bgraSize } from './bgra.js';
import { decodeDxt, dxtMipSize } from './dxt-decode.js';
import { fail } from './errors.js';
import { mipDimension, parseHeader, type BlpHeader } from './header.js';
import { decodeBlpJpeg } from './jpeg-blp.js';
import { decodePalette, paletteMipSize } from './palette.js';
import type { BlpImage, BlpInfo, DecodeOptions, RgbaImage } from './types.js';

/** Reads only the header: version, encoding, size and mip count. */
export function readBlpInfo(bytes: Uint8Array): BlpInfo {
  const { version, encoding, alphaBits, width, height, mipCount } = parseHeader(bytes);
  return { version, encoding, alphaBits, width, height, mipCount };
}

/** Decodes a BLP file to RGBA, every mip level by default. */
export function decodeBlp(bytes: Uint8Array, options: DecodeOptions = {}): BlpImage {
  const header = parseHeader(bytes);
  const { mipLevel, externalMips } = options;
  let levels: number[];
  if (mipLevel === undefined) {
    levels = Array.from({ length: header.mipCount }, (_, i) => i);
  } else {
    if (!Number.isInteger(mipLevel) || mipLevel < 0 || mipLevel >= header.mipCount) {
      fail('BAD_INPUT', `mipLevel ${mipLevel} is outside 0..${header.mipCount - 1}`);
    }
    levels = [mipLevel];
  }
  const mipmaps = levels.map((level) => decodeLevel(bytes, header, level, externalMips));
  const { version, encoding, alphaBits, width, height, mipCount } = header;
  return { version, encoding, alphaBits, width, height, mipCount, mipmaps };
}

function levelData(
  bytes: Uint8Array,
  header: BlpHeader,
  level: number,
  externalMips: readonly Uint8Array[] | undefined,
): Uint8Array {
  if (header.version !== 0) {
    const offset = header.mipOffsets[level];
    return bytes.subarray(offset, offset + header.mipSizes[level]);
  }
  const data = externalMips?.[level];
  if (!(data instanceof Uint8Array)) {
    fail(
      'MISSING_MIP',
      `BLP0 mip level ${level} lives in an external .b${pad2(level)} file; pass it in externalMips`,
    );
  }
  return data;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function requireSize(data: Uint8Array, needed: number, level: number): void {
  if (data.length < needed) {
    fail('BAD_MIP', `Mip level ${level} has ${data.length} bytes, its pixels need ${needed}`);
  }
}

function decodeLevel(
  bytes: Uint8Array,
  header: BlpHeader,
  level: number,
  externalMips: readonly Uint8Array[] | undefined,
): RgbaImage {
  const width = mipDimension(header.width, level);
  const height = mipDimension(header.height, level);
  let data = levelData(bytes, header, level, externalMips);
  let pixels: Uint8Array;
  switch (header.encoding) {
    case 'palette':
      requireSize(data, paletteMipSize(width, height, header.alphaBits), level);
      pixels = decodePalette(data, width, height, header.palette as Uint8Array, header.alphaBits);
      break;
    case 'bgra':
      requireSize(data, bgraSize(width, height), level);
      pixels = decodeBgra(data, width, height, header.alphaBits !== 0);
      break;
    case 'jpeg':
      pixels = decodeBlpJpeg(
        header.jpegHeader as Uint8Array,
        data,
        width,
        height,
        header.alphaBits,
      );
      break;
    default: {
      const needed = dxtMipSize(width, height, header.encoding);
      if (data.length < needed) {
        // Client files sometimes declare lower mips too small; the missing blocks read as zero.
        if (level === 0) requireSize(data, needed, level);
        const padded = new Uint8Array(needed);
        padded.set(data);
        data = padded;
      }
      pixels = decodeDxt(data, width, height, header.encoding, header.alphaBits !== 0);
    }
  }
  return { width, height, data: pixels };
}
