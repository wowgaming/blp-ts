import { BLP_IMAGE_FORMAT, Blp } from '@wowserhq/format';
import { describe, expect, it } from 'vitest';
import {
  decodeBlp,
  encodeBlp,
  readBlpInfo,
  type BlpEncoding,
  type RgbaImage,
} from '../src/index.js';
import { encodeDxt } from '../src/dxt-encode.js';
import { decodeDxt } from '../src/dxt-decode.js';
import { maxChannelDiff, meanAbsError, pattern } from './build.js';

const roundTrip = (
  image: RgbaImage,
  encoding: BlpEncoding,
  dxtQuality: 'fast' | 'high' = 'fast',
): Uint8Array =>
  decodeBlp(encodeBlp(image, { encoding, mipmaps: false, dxtQuality })).mipmaps[0]!.data;

/** Smooth, photo-like content: gradients plus a soft circle. */
function smooth(width: number, height: number, alpha = false): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = Math.hypot(x - width / 2, y - height / 2) / Math.max(width, height);
      data.set(
        [
          Math.round((x / width) * 255),
          Math.round((y / height) * 200 + 30),
          Math.round(255 * (1 - d)),
          alpha ? Math.round(255 * Math.min(1, d * 2)) : 255,
        ],
        (y * width + x) * 4,
      );
    }
  }
  return { width, height, data };
}

describe('DXT encoding', () => {
  it.each(['dxt1', 'dxt3', 'dxt5'] as const)(
    '%s stays close to the source (MAE ≤ 3)',
    (encoding) => {
      const image = smooth(64, 64);
      for (const quality of ['fast', 'high'] as const) {
        expect(
          meanAbsError(roundTrip(image, encoding, quality), image.data, [0, 1, 2]),
        ).toBeLessThanOrEqual(3);
      }
    },
  );

  it('keeps alpha: DXT5 interpolated, DXT3 at 4 bits', () => {
    const image = smooth(32, 32, true);
    expect(meanAbsError(roundTrip(image, 'dxt5'), image.data, [3])).toBeLessThanOrEqual(2);
    const dxt3 = roundTrip(image, 'dxt3');
    expect(
      maxChannelDiff(
        dxt3.filter((_, i) => i % 4 === 3),
        image.data.filter((_, i) => i % 4 === 3),
      ),
    ).toBeLessThanOrEqual(8);
  });

  it('writes the client header bytes for each format', () => {
    const header = (image: RgbaImage, encoding: BlpEncoding, alphaBits?: 4): number[] =>
      Array.from(encodeBlp(image, { encoding, alphaBits }).subarray(8, 12));
    expect(header(smooth(8, 8), 'dxt1')).toEqual([2, 0, 0, 1]);
    expect(header(pattern(8, 8, 'binary'), 'dxt1')).toEqual([2, 1, 0, 1]);
    expect(header(smooth(8, 8), 'dxt3')).toEqual([2, 8, 1, 1]);
    expect(header(smooth(8, 8), 'dxt3', 4)).toEqual([2, 4, 1, 1]);
    expect(header(smooth(8, 8), 'dxt5')).toEqual([2, 8, 7, 1]);
  });

  it('defaults to DXT1 for opaque images and DXT5 with alpha', () => {
    expect(readBlpInfo(encodeBlp(smooth(8, 8))).encoding).toBe('dxt1');
    expect(readBlpInfo(encodeBlp(smooth(8, 8, true)))).toMatchObject({
      encoding: 'dxt5',
      alphaBits: 8,
    });
    expect(readBlpInfo(encodeBlp(pattern(8, 8, 'partial'), { encoding: 'dxt1' })).alphaBits).toBe(
      1,
    );
  });

  it('decodes the same with @wowserhq/format, on every level of 4 pixels or more', () => {
    for (const encoding of ['dxt1', 'dxt3', 'dxt5'] as const) {
      const bytes = encodeBlp(smooth(32, 16, encoding !== 'dxt1'), { encoding });
      const blp = new Blp().load(bytes.slice().buffer);
      const ours = decodeBlp(bytes);
      for (let level = 0; level < 3; level++) {
        expect(blp.getImage(level, BLP_IMAGE_FORMAT.IMAGE_ABGR8888).data).toEqual(
          ours.mipmaps[level]!.data,
        );
      }
    }
  });

  it('reproduces solid colours through the single-colour tables', () => {
    for (const rgb of [
      [0, 0, 0],
      [255, 255, 255],
      [17, 130, 201],
      [128, 64, 250],
    ]) {
      const image = { width: 4, height: 4, data: new Uint8Array(64) };
      for (let i = 0; i < 16; i++) image.data.set([...rgb, 255], i * 4);
      for (const encoding of ['dxt1', 'dxt5'] as const) {
        expect(maxChannelDiff(roundTrip(image, encoding), image.data)).toBeLessThanOrEqual(2);
      }
    }
  });

  it('handles nearly flat blocks (luminance fallback, equal endpoints)', () => {
    const image = { width: 4, height: 4, data: new Uint8Array(64).fill(100) };
    for (let i = 3; i < 64; i += 4) image.data[i] = 255;
    image.data[0] = 101;
    expect(maxChannelDiff(roundTrip(image, 'dxt1'), image.data)).toBeLessThanOrEqual(2);
    expect(maxChannelDiff(roundTrip(image, 'dxt1', 'high'), image.data)).toBeLessThanOrEqual(2);
  });

  it('handles refinement that lands both endpoints on the same colour', () => {
    // Found by random search: the least-squares pass collapses the two endpoints.
    const data = new Uint8Array([
      229, 151, 52, 255, 233, 146, 53, 255, 230, 146, 51, 255, 233, 150, 52, 255, 234, 147, 48, 255,
      234, 150, 51, 255, 230, 150, 51, 255, 232, 149, 50, 255, 234, 147, 52, 255, 233, 149, 48, 255,
      230, 148, 52, 255, 233, 150, 48, 255, 233, 149, 50, 255, 229, 149, 48, 255, 233, 146, 48, 255,
      233, 149, 49, 255,
    ]);
    const out = encodeDxt({ width: 4, height: 4, data }, 'dxt1', false, 'fast');
    expect(out[0]! | (out[1]! << 8)).toBe(out[2]! | (out[3]! << 8));
    expect(maxChannelDiff(decodeDxt(out, 4, 4, 'dxt1', false), data)).toBeLessThanOrEqual(6);
  });

  it('encodes many random blocks within bounds, in both quality modes', () => {
    let seed = 7;
    const random = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed >> 23;
    };
    const image = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) };
    for (let b = 0; b < 256; b++) {
      // Each block: two random colours, mixed per pixel with a random weight.
      const c0 = [random(), random(), random()];
      const c1 = [random(), random(), random()];
      for (let p = 0; p < 16; p++) {
        const x = (b % 16) * 4 + (p & 3);
        const y = (b >> 4) * 4 + (p >> 2);
        const t = (random() & 3) / 3;
        image.data.set(
          [...c0.map((v, c) => Math.round(v * (1 - t) + c1[c]! * t)), 255],
          (y * 64 + x) * 4,
        );
      }
    }
    for (const quality of ['fast', 'high'] as const) {
      expect(meanAbsError(roundTrip(image, 'dxt1', quality), image.data, [0, 1, 2])).toBeLessThan(
        6,
      );
    }
  });

  it('DXT1 with 1-bit alpha: transparent pixels use index 3, opaque ones three colours', () => {
    const image = pattern(16, 16, 'binary');
    const decoded = roundTrip(image, 'dxt1');
    for (let i = 3; i < image.data.length; i += 4) expect(decoded[i]).toBe(image.data[i]);
    // A block with no opaque pixel decodes as transparent black.
    const clear = { width: 4, height: 4, data: new Uint8Array(64) };
    expect(Array.from(roundTrip(clear, 'dxt1'))).toEqual(new Array(64).fill(0));
    // Endpoints in either order end up as c0 <= c1.
    for (const [a, b] of [
      [
        [250, 10, 10],
        [10, 10, 250],
      ],
      [
        [10, 10, 250],
        [250, 10, 10],
      ],
    ]) {
      const block = { width: 4, height: 4, data: new Uint8Array(64) };
      for (let p = 0; p < 16; p++)
        block.data.set([...(p < 8 ? a! : b!), p === 15 ? 0 : 255], p * 4);
      const out = encodeDxt(block, 'dxt1', true, 'fast');
      expect(out[0]! | (out[1]! << 8)).toBeLessThanOrEqual(out[2]! | (out[3]! << 8));
      const back = decodeDxt(out, 4, 4, 'dxt1', true);
      expect(back[63]).toBe(0);
      expect(maxChannelDiff(back.subarray(0, 60), block.data.subarray(0, 60))).toBeLessThanOrEqual(
        8,
      );
    }
  });

  it('DXT5 alpha covers narrow and wide ranges', () => {
    for (const [lo, hi] of [
      [100, 104],
      [0, 255],
      [77, 77],
    ]) {
      const image = { width: 4, height: 4, data: new Uint8Array(64) };
      for (let p = 0; p < 16; p++)
        image.data.set([50, 50, 50, Math.round(lo! + ((hi! - lo!) * p) / 15)], p * 4);
      const back = roundTrip(image, 'dxt5');
      expect(
        maxChannelDiff(
          back.filter((_, i) => i % 4 === 3),
          image.data.filter((_, i) => i % 4 === 3),
        ),
      ).toBeLessThanOrEqual(Math.max(1, Math.ceil((hi! - lo!) / 14)));
    }
  });

  it('pads edge blocks of sizes that are not multiples of 4', () => {
    // A 2D gradient this steep cannot fit DXT's four colours per block, so use one colour per
    // column: the padded columns and rows must not leak into the visible pixels.
    const image = { width: 5, height: 3, data: new Uint8Array(5 * 3 * 4) };
    for (let i = 0; i < 15; i++)
      image.data.set(i % 5 < 4 ? [200, 40, 40, 255] : [40, 40, 200, 128], i * 4);
    const bytes = encodeBlp(image, { encoding: 'dxt5', mipmaps: false });
    expect(bytes.length).toBe(0x494 + 2 * 16);
    expect(maxChannelDiff(decodeBlp(bytes).mipmaps[0]!.data, image.data)).toBeLessThanOrEqual(2);
    const chain = decodeBlp(encodeBlp(smooth(100, 37), { encoding: 'dxt1' }));
    expect(chain.mipmaps.map((m) => m.width)).toEqual([100, 50, 25, 12, 6, 3, 1]);
  });
});
