import { BLP_IMAGE_FORMAT, Blp } from '@wowserhq/format';
import { describe, expect, it } from 'vitest';
import {
  BlpError,
  decodeBlp,
  encodeBlp,
  isPowerOfTwo,
  readBlpInfo,
  type BlpErrorCode,
  type EncodeOptions,
  type RgbaImage,
} from '../src/index.js';
import { downsample } from '../src/mipmaps.js';
import { buildPalette, mapToPalette } from '../src/quantize.js';
import { meanAbsError, pattern } from './build.js';

function expectCode(fn: () => unknown, code: BlpErrorCode): void {
  expect(fn).toThrow(BlpError);
  try {
    fn();
  } catch (error) {
    expect((error as BlpError).code).toBe(code);
  }
}

/**
 * Decodes with @wowserhq/format, the independent BLP2 reader. It computes 0-pixel sides for the
 * last levels of non-square images (no minimum of 1), so those come back empty.
 */
function wowser(bytes: Uint8Array, level = 0): Uint8Array {
  return new Blp().load(bytes.slice().buffer).getImage(level, BLP_IMAGE_FORMAT.IMAGE_ABGR8888).data;
}

/** RGBA with the colour of fully transparent pixels zeroed (encoders may store any colour there). */
const visible = (data: Uint8Array): Uint8Array =>
  data.map((v, i) => (data[i - (i % 4) + 3] === 0 && i % 4 !== 3 ? 0 : v));

const u32 = (bytes: Uint8Array, offset: number): number =>
  new DataView(bytes.buffer, bytes.byteOffset).getUint32(offset, true);

describe('input validation', () => {
  const image = pattern(4, 4);

  it.each([
    ['null image', null],
    ['zero width', { width: 0, height: 1, data: new Uint8Array(0) }],
    ['fractional height', { width: 1, height: 1.5, data: new Uint8Array(6) }],
    ['huge width', { width: 65536, height: 1, data: new Uint8Array(4) }],
    ['plain array data', { width: 1, height: 1, data: [0, 0, 0, 0] }],
    ['wrong data length', { width: 2, height: 2, data: new Uint8Array(15) }],
  ])('rejects %s', (_, bad) => {
    expectCode(() => encodeBlp(bad as unknown as RgbaImage), 'BAD_INPUT');
  });

  it('accepts Uint8ClampedArray pixels and subarray views', () => {
    const clamped = { width: 4, height: 4, data: new Uint8ClampedArray(image.data) };
    const backing = new Uint8Array(image.data.length + 8);
    backing.set(image.data, 8);
    const view = { width: 4, height: 4, data: backing.subarray(8) };
    const reference = encodeBlp(image, { encoding: 'bgra' });
    expect(encodeBlp(clamped as unknown as RgbaImage, { encoding: 'bgra' })).toEqual(reference);
    expect(encodeBlp(view, { encoding: 'bgra' })).toEqual(reference);
  });

  it.each<[string, EncodeOptions | null, BlpErrorCode]>([
    ['non-object options', null, 'BAD_INPUT'],
    ['version 3', { version: 3 as 2 }, 'BAD_INPUT'],
    ['jpegQuality 0', { jpegQuality: 0 }, 'BAD_INPUT'],
    ['jpegQuality 50.5', { jpegQuality: 50.5 }, 'BAD_INPUT'],
    ['jpegQuality 101', { jpegQuality: 101 }, 'BAD_INPUT'],
    ['dxtQuality slow', { dxtQuality: 'slow' as 'fast' }, 'BAD_INPUT'],
    ['alphaBits 2', { encoding: 'palette', alphaBits: 2 as 1 }, 'BAD_INPUT'],
    ['BLP2 jpeg', { version: 2, encoding: 'jpeg' }, 'UNSUPPORTED'],
    ['BLP1 dxt5', { version: 1, encoding: 'dxt5' }, 'UNSUPPORTED'],
    ['BLP0 bgra', { version: 0, encoding: 'bgra' }, 'UNSUPPORTED'],
    ['unknown encoding', { encoding: 'webp' as 'bgra' }, 'UNSUPPORTED'],
    ['bgra with 1-bit alpha', { encoding: 'bgra', alphaBits: 1 }, 'UNSUPPORTED'],
    ['dxt1 with 8-bit alpha', { encoding: 'dxt1', alphaBits: 8 }, 'UNSUPPORTED'],
    ['dxt3 with 1-bit alpha', { encoding: 'dxt3', alphaBits: 1 }, 'UNSUPPORTED'],
    ['dxt5 with no alpha', { encoding: 'dxt5', alphaBits: 0 }, 'UNSUPPORTED'],
  ])('rejects %s', (_, options, code) => {
    expectCode(() => encodeBlp(image, options as EncodeOptions), code);
  });
});

describe('palette encoding', () => {
  it('is pixel-exact for images with at most 256 colours, at every alpha depth', () => {
    for (const alphaBits of [0, 1, 4, 8] as const) {
      const alpha = alphaBits === 0 ? 'opaque' : alphaBits === 1 ? 'binary' : 'partial';
      const image = pattern(19, 11, alpha, 256);
      if (alphaBits === 4) {
        for (let i = 3; i < image.data.length; i += 4) image.data[i] = (image.data[i]! >> 4) * 17;
      }
      const bytes = encodeBlp(image, { encoding: 'palette', alphaBits, mipmaps: false });
      const decoded = decodeBlp(bytes).mipmaps[0]!.data;
      if (alphaBits === 0) {
        expect(meanAbsError(decoded, image.data, [0, 1, 2])).toBe(0);
      } else {
        // Fully transparent pixels may take any colour; compare the rest.
        for (let i = 0; i < image.data.length; i += 4) {
          expect(decoded[i + 3]).toBe(image.data[i + 3]);
          if (image.data[i + 3] !== 0)
            expect(Array.from(decoded.subarray(i, i + 3))).toEqual(
              Array.from(image.data.subarray(i, i + 3)),
            );
        }
      }
      expect(wowser(bytes)).toEqual(decoded);
    }
  });

  it('quantizes images with more than 256 colours to a close palette', () => {
    // Smooth 2D gradient with 4096 colours.
    const image = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) };
    for (let i = 0; i < 64 * 64; i++) image.data.set([(i % 64) * 4, (i >> 6) * 4, 128, 255], i * 4);
    const bytes = encodeBlp(image, { encoding: 'palette', mipmaps: false });
    const decoded = decodeBlp(bytes).mipmaps[0]!.data;
    expect(meanAbsError(decoded, image.data, [0, 1, 2])).toBeLessThan(3);
    const dithered = decodeBlp(
      encodeBlp(image, { encoding: 'palette', mipmaps: false, dither: true }),
    ).mipmaps[0]!.data;
    expect(meanAbsError(dithered, image.data, [0, 1, 2])).toBeLessThan(4);
    expect(dithered).not.toEqual(decoded);
  });

  it('dithering keeps transparent pixels out of the error spread', () => {
    const image = pattern(32, 32, 'binary');
    const bytes = encodeBlp(image, { encoding: 'palette', dither: true, mipmaps: false });
    const decoded = decodeBlp(bytes).mipmaps[0]!.data;
    expect(readBlpInfo(bytes).alphaBits).toBe(1);
    expect(meanAbsError(decoded, image.data, [3])).toBe(0);
  });

  it('writes the client conventions: alphaType 8, palette pad byte 0, hasMipmaps 1', () => {
    const bytes = encodeBlp(pattern(8, 8, 'partial', 200), { encoding: 'palette' });
    expect(Array.from(bytes.subarray(0, 12))).toEqual([
      0x42, 0x4c, 0x50, 0x32, 1, 0, 0, 0, 1, 8, 8, 1,
    ]);
    for (let i = 0; i < 256; i++) expect(bytes[0x94 + i * 4 + 3]).toBe(0);
    expect(u32(bytes, 0x14)).toBe(0x494);
  });

  it('auto alpha picks the smallest depth that keeps the channel', () => {
    const depth = (alpha: 'opaque' | 'binary' | 'partial'): number =>
      readBlpInfo(encodeBlp(pattern(8, 8, alpha), { encoding: 'palette', mipmaps: false }))
        .alphaBits;
    expect([depth('opaque'), depth('binary'), depth('partial')]).toEqual([0, 1, 8]);
  });

  it('builds a single-colour palette when every pixel is transparent', () => {
    const image = { width: 2, height: 2, data: new Uint8Array(16) };
    const decoded = decodeBlp(encodeBlp(image, { encoding: 'palette' })).mipmaps[0]!.data;
    expect(Array.from(decoded)).toEqual(new Array(16).fill(0));
    expect(buildPalette(image.data, 1)).toEqual(new Uint8Array(3));
  });

  it('maps every pixel to its nearest palette entry', () => {
    const palette = new Uint8Array([0, 0, 0, 255, 255, 255]);
    const rgba = new Uint8Array([10, 10, 10, 255, 200, 200, 200, 255, 10, 10, 10, 255]);
    expect(Array.from(mapToPalette(rgba, 3, 1, palette, false, 0))).toEqual([0, 1, 0]);
  });
});

describe('BGRA encoding', () => {
  it('round-trips exactly, with and without alpha', () => {
    const partial = pattern(13, 7, 'partial');
    const bytes = encodeBlp(partial, { encoding: 'bgra' });
    expect(decodeBlp(bytes).mipmaps[0]!.data).toEqual(partial.data);
    expect(bytes[8]).toBe(3);
    expect(bytes[9]).toBe(8);
    expect(wowser(bytes)).toEqual(partial.data);

    const opaque = pattern(13, 7);
    const flat = encodeBlp(opaque, { encoding: 'bgra' });
    expect(flat[9]).toBe(0);
    expect(decodeBlp(flat).mipmaps[0]!.data).toEqual(opaque.data);
  });

  it('writes opaque pixels when alphaBits is 0', () => {
    const bytes = encodeBlp(pattern(4, 4, 'partial'), {
      encoding: 'bgra',
      alphaBits: 0,
      mipmaps: false,
    });
    const decoded = decodeBlp(bytes).mipmaps[0]!.data;
    expect(decoded.filter((_, i) => i % 4 === 3).every((a) => a === 255)).toBe(true);
    expect(bytes[0x494 + 3]).toBe(255);
  });

  it('auto alpha uses 8 bits for binary alpha', () => {
    expect(readBlpInfo(encodeBlp(pattern(8, 8, 'binary'), { encoding: 'bgra' })).alphaBits).toBe(8);
  });
});

describe('mipmaps', () => {
  it('writes the full chain by default, also for non-power-of-two sizes', () => {
    const bytes = encodeBlp(pattern(100, 37), { encoding: 'bgra' });
    const image = decodeBlp(bytes);
    expect(image.mipmaps.map((m) => `${m.width}x${m.height}`)).toEqual([
      '100x37',
      '50x18',
      '25x9',
      '12x4',
      '6x2',
      '3x1',
      '1x1',
    ]);
    for (let level = 0; level < image.mipCount - 1; level++) {
      expect(wowser(bytes, level)).toEqual(image.mipmaps[level]!.data);
    }
    expect(wowser(bytes, image.mipCount - 1)).toHaveLength(0);
  });

  it('writes one level with mipmaps: false, and hasMipmaps 0', () => {
    const bytes = encodeBlp(pattern(16, 16), { encoding: 'bgra', mipmaps: false });
    expect(readBlpInfo(bytes).mipCount).toBe(1);
    expect(bytes[11]).toBe(0);
    expect(u32(bytes, 0x18)).toBe(0);
  });

  it('averages 2×2 blocks and keeps transparent colours out', () => {
    const data = new Uint8Array([
      ...[255, 0, 0, 255],
      ...[0, 255, 0, 255],
      ...[0, 0, 255, 0],
      ...[255, 255, 255, 255],
    ]);
    const half = downsample({ width: 2, height: 2, data });
    expect(Array.from(half.data)).toEqual([170, 170, 85, 191]);
    expect(Array.from(downsample({ width: 1, height: 1, data: new Uint8Array(4) }).data)).toEqual([
      0, 0, 0, 0,
    ]);
  });

  it('area-averages odd sizes', () => {
    const data = new Uint8Array(3 * 4);
    data.set([0, 0, 0, 255, 90, 90, 90, 255, 180, 180, 180, 255]);
    expect(Array.from(downsample({ width: 3, height: 1, data }).data)).toEqual([90, 90, 90, 255]);
    const seven = downsample(pattern(7, 7));
    expect([seven.width, seven.height]).toEqual([3, 3]);
  });
});

describe('isPowerOfTwo', () => {
  it.each([
    [1, 1, true],
    [256, 64, true],
    [100, 64, false],
    [64, 0, false],
    [2.5, 2, false],
  ])('%s×%s → %s', (w, h, expected) => {
    expect(isPowerOfTwo(w, h)).toBe(expected);
  });
});

describe('Warcraft III palette files', () => {
  const image = pattern(8, 4, 'partial', 50);

  it('BLP1 palette round-trips with an internal mip table', () => {
    const bytes = encodeBlp(image, { version: 1 });
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0x42, 0x4c, 0x50, 0x31]);
    expect([u32(bytes, 4), u32(bytes, 8), u32(bytes, 0x14), u32(bytes, 0x18)]).toEqual([
      1, 8, 4, 1,
    ]);
    expect(u32(bytes, 0x1c)).toBe(0x9c + 1024);
    const decoded = decodeBlp(bytes);
    expect(decoded).toMatchObject({ version: 1, encoding: 'palette', alphaBits: 8, mipCount: 4 });
    expect(visible(decoded.mipmaps[0]!.data)).toEqual(visible(image.data));
  });

  it('writes picture type 5 for opaque palette files', () => {
    const bytes = encodeBlp(pattern(4, 4), { version: 1, mipmaps: false });
    expect([u32(bytes, 8), u32(bytes, 0x14), u32(bytes, 0x18)]).toEqual([0, 5, 0]);
  });

  it('BLP0 keeps every level in external files', () => {
    const { blp, externalMips } = encodeBlp(image, { version: 0 });
    expect(blp.length).toBe(0x1c + 1024);
    expect(externalMips.map((m) => m.length)).toEqual([64, 16, 4, 2]);
    expect(readBlpInfo(blp)).toMatchObject({ version: 0, mipCount: 4 });
    const decoded = decodeBlp(blp, { externalMips });
    expect(visible(decoded.mipmaps[0]!.data)).toEqual(visible(image.data));
    expect(decodeBlp(blp, { externalMips, mipLevel: 3 }).mipmaps[0]!.width).toBe(1);
  });

  it('BLP0 decoding needs the external mip files', () => {
    const { blp, externalMips } = encodeBlp(image, { version: 0 });
    expectCode(() => decodeBlp(blp), 'MISSING_MIP');
    expectCode(() => decodeBlp(blp, { externalMips: externalMips.slice(0, 3) }), 'MISSING_MIP');
    expect(() => decodeBlp(blp, { externalMips: externalMips.slice(0, 3) })).toThrow(/\.b03/);
    const many = encodeBlp(pattern(1024, 1), { version: 0, encoding: 'palette' });
    expect(() => decodeBlp(many.blp, { externalMips: many.externalMips.slice(0, 10) })).toThrow(
      /\.b10/,
    );
  });
});
