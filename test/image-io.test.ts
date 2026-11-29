import { encode as encodePngRaw } from 'fast-png';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import {
  BlpError,
  blpToJpeg,
  blpToPng,
  decodeBlp,
  decodeJpeg,
  decodePng,
  encodeBlp,
  encodeJpeg,
  encodePng,
  imageToBlp,
  readBlpInfo,
  type BlpErrorCode,
  type ImageMime,
} from '../src/index.js';
import { encodeJpegPlanes } from '../src/jpeg-encoder.js';
import { pattern, psnr } from './build.js';

function expectCode(fn: () => unknown, code: BlpErrorCode): BlpError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(BlpError);
    expect((error as BlpError).code).toBe(code);
    return error as BlpError;
  }
  throw new Error(`expected a BlpError ${code}`);
}

const pixels = (data: Uint8Array): number[][] =>
  Array.from({ length: data.length / 4 }, (_, i) => Array.from(data.subarray(i * 4, i * 4 + 4)));

describe('decodePng', () => {
  it('decodes 8-bit RGBA, RGB, grey and grey + alpha', () => {
    const rgba = encodePngRaw({
      width: 2,
      height: 1,
      data: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
      depth: 8,
      channels: 4,
    });
    expect(pixels(decodePng(rgba).data)).toEqual([
      [1, 2, 3, 4],
      [5, 6, 7, 8],
    ]);
    const rgb = encodePngRaw({
      width: 2,
      height: 1,
      data: new Uint8Array([1, 2, 3, 4, 5, 6]),
      depth: 8,
      channels: 3,
    });
    expect(pixels(decodePng(rgb).data)).toEqual([
      [1, 2, 3, 255],
      [4, 5, 6, 255],
    ]);
    const grey = encodePngRaw({
      width: 2,
      height: 1,
      data: new Uint8Array([9, 200]),
      depth: 8,
      channels: 1,
    });
    expect(pixels(decodePng(grey).data)).toEqual([
      [9, 9, 9, 255],
      [200, 200, 200, 255],
    ]);
    const greyAlpha = encodePngRaw({
      width: 1,
      height: 1,
      data: new Uint8Array([50, 60]),
      depth: 8,
      channels: 2,
    });
    expect(pixels(decodePng(greyAlpha).data)).toEqual([[50, 50, 50, 60]]);
  });

  it('keeps the high byte of 16-bit samples', () => {
    const png = encodePngRaw({
      width: 1,
      height: 1,
      data: new Uint16Array([0x1234, 0xabcd, 0xffff, 0x8000]),
      depth: 16,
      channels: 4,
    });
    expect(pixels(decodePng(png).data)).toEqual([[0x12, 0xab, 0xff, 0x80]]);
  });

  it('unpacks 1-, 2- and 4-bit grey, rows padded to bytes', () => {
    const two = encodePngRaw({
      width: 3,
      height: 2,
      data: new Uint8Array([0b00011011, 0b11100100]),
      depth: 2,
      channels: 1,
    });
    expect(pixels(decodePng(two).data).map((p) => p[0])).toEqual([0, 85, 170, 255, 170, 85]);
    const one = encodePngRaw({
      width: 3,
      height: 1,
      data: new Uint8Array([0b10100000]),
      depth: 1,
      channels: 1,
    });
    expect(pixels(decodePng(one).data).map((p) => p[0])).toEqual([255, 0, 255]);
    const four = encodePngRaw({
      width: 2,
      height: 1,
      data: new Uint8Array([0xf3]),
      depth: 4,
      channels: 1,
    });
    expect(pixels(decodePng(four).data).map((p) => p[0])).toEqual([255, 51]);
  });

  it('expands indexed colour, with and without transparency', () => {
    const opaque = encodePngRaw({
      width: 3,
      height: 1,
      data: new Uint8Array([0x12, 0x00]),
      depth: 4,
      channels: 1,
      palette: [
        [1, 2, 3],
        [4, 5, 6],
        [7, 8, 9],
      ],
    });
    expect(pixels(decodePng(opaque).data)).toEqual([
      [4, 5, 6, 255],
      [7, 8, 9, 255],
      [1, 2, 3, 255],
    ]);
    const alpha = encodePngRaw({
      width: 2,
      height: 1,
      data: new Uint8Array([0, 1]),
      depth: 8,
      channels: 1,
      palette: [
        [255, 0, 0, 128],
        [0, 255, 0, 255],
      ],
    });
    expect(pixels(decodePng(alpha).data)).toEqual([
      [255, 0, 0, 128],
      [0, 255, 0, 255],
    ]);
  });

  it('wraps decoder failures in BAD_IMAGE with the cause', () => {
    const error = expectCode(() => decodePng(new Uint8Array([1, 2, 3])), 'BAD_IMAGE');
    expect(error.cause).toBeInstanceOf(Error);
  });
});

describe('encodePng', () => {
  it('round-trips RGBA exactly', () => {
    const image = pattern(17, 9, 'partial');
    expect(decodePng(encodePng(image))).toEqual(image);
  });

  it('validates the image', () => {
    expectCode(() => encodePng({ width: 1, height: 1, data: new Uint8Array(3) }), 'BAD_INPUT');
  });
});

describe('JPEG', () => {
  it('encodes a baseline JFIF that decoders read back closely', () => {
    const image = pattern(37, 23);
    const bytes = encodeJpeg(image);
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0xff, 0xd8, 0xff, 0xe0]);
    expect(Array.from(bytes.subarray(-2))).toEqual([0xff, 0xd9]);
    const decoded = decodeJpeg(bytes);
    expect([decoded.width, decoded.height]).toEqual([37, 23]);
    expect(psnr(decoded.data, image.data)).toBeGreaterThan(30);
    expect(psnr(jpeg.decode(bytes, { useTArray: true }).data, image.data)).toBeGreaterThan(30);
  });

  it('gets smaller and worse with lower quality', () => {
    const image = pattern(64, 64);
    const high = encodeJpeg(image, { quality: 95 });
    const low = encodeJpeg(image, { quality: 10 });
    expect(low.length).toBeLessThan(high.length);
    expect(psnr(decodeJpeg(low).data, image.data)).toBeLessThan(
      psnr(decodeJpeg(high).data, image.data),
    );
    expect(psnr(decodeJpeg(encodeJpeg(image, { quality: 100 })).data, image.data)).toBeGreaterThan(
      40,
    );
  });

  it('encodes flat and noisy blocks (long zero runs and large coefficients)', () => {
    const flat = {
      width: 40,
      height: 8,
      data: new Uint8Array(40 * 8 * 4).map((_, i) => (i % 4 === 3 ? 255 : 200)),
    };
    expect(psnr(decodeJpeg(encodeJpeg(flat)).data, flat.data)).toBeGreaterThan(45);
    const noise = { width: 16, height: 16, data: new Uint8Array(16 * 16 * 4) };
    let seed = 1;
    for (let i = 0; i < noise.data.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      noise.data[i] = i % 4 === 3 ? 255 : seed >> 23;
    }
    expect(psnr(decodeJpeg(encodeJpeg(noise, { quality: 100 })).data, noise.data)).toBeGreaterThan(
      30,
    );
    // Only DC and the highest frequency are non-zero: the 62 zeros between them need ZRL codes.
    const cosine = { width: 8, height: 8, data: new Uint8Array(256) };
    for (let i = 0; i < 64; i++) {
      const c = (n: number): number => Math.cos(((2 * n + 1) * 7 * Math.PI) / 16);
      const v = Math.round(128 + 127 * c(i & 7) * c(i >> 3));
      cosine.data.set([v, v, v, 255], i * 4);
    }
    expect(psnr(decodeJpeg(encodeJpeg(cosine, { quality: 50 })).data, cosine.data)).toBeGreaterThan(
      25,
    );
  });

  it('composites alpha onto the background, black by default', () => {
    const image = { width: 8, height: 8, data: new Uint8Array(256) };
    for (let i = 0; i < 64; i++) image.data.set([255, 255, 255, i < 32 ? 0 : 255], i * 4);
    const black = decodeJpeg(encodeJpeg(image, { quality: 100 })).data;
    expect(black[0]).toBeLessThan(8);
    expect(black[255 - 3]).toBeGreaterThan(247);
    const red = decodeJpeg(encodeJpeg(image, { quality: 100, background: [255, 0, 0] })).data;
    expect(red[0]).toBeGreaterThan(240);
    expect(red[1]).toBeLessThan(16);
  });

  it.each<[string, object]>([
    ['quality 0', { quality: 0 }],
    ['quality 1.5', { quality: 1.5 }],
    ['quality 101', { quality: 101 }],
    ['short background', { background: [0, 0] }],
    ['background out of range', { background: [0, 256, 0] }],
    ['fractional background', { background: [0, 0.5, 0] }],
  ])('rejects %s', (_, options) => {
    expectCode(() => encodeJpeg(pattern(2, 2), options), 'BAD_INPUT');
  });

  it('wraps decoder failures in BAD_IMAGE', () => {
    expectCode(() => decodeJpeg(new Uint8Array([0xff, 0xd8, 0xff])), 'BAD_IMAGE');
  });
});

describe('one-call helpers', () => {
  const image = pattern(16, 8, 'partial', 100);
  const blp = encodeBlp(image, { encoding: 'palette' });

  it('blpToPng writes the full-size level by default, or the chosen one', () => {
    const level0 = decodePng(blpToPng(blp));
    expect(level0).toEqual(decodeBlp(blp, { mipLevel: 0 }).mipmaps[0]);
    const level2 = decodePng(blpToPng(blp, { mipLevel: 2 }));
    expect([level2.width, level2.height]).toEqual([4, 2]);
  });

  it('blpToJpeg passes the JPEG options through', () => {
    const jpg = decodeJpeg(blpToJpeg(blp, { quality: 100, background: [0, 0, 255] }));
    expect([jpg.width, jpg.height]).toEqual([16, 8]);
    expect(blpToJpeg(blp, { quality: 10 }).length).toBeLessThan(blpToJpeg(blp).length);
  });

  it('imageToBlp converts PNG and JPEG input', () => {
    const fromPng = imageToBlp(encodePng(image), 'image/png', { encoding: 'palette' });
    expect(decodeBlp(fromPng).mipmaps[0]).toEqual(decodeBlp(blp).mipmaps[0]);
    for (const mime of ['image/jpeg', 'image/jpg'] as const) {
      const fromJpeg = imageToBlp(encodeJpeg(image), mime, { encoding: 'bgra', mipmaps: false });
      expect(readBlpInfo(fromJpeg)).toMatchObject({
        encoding: 'bgra',
        alphaBits: 0,
        width: 16,
        height: 8,
      });
    }
    const v0 = imageToBlp(encodePng(image), 'image/png', { version: 0 });
    expect(v0.externalMips).toHaveLength(5);
  });

  it('imageToBlp rejects other image types', () => {
    expectCode(() => imageToBlp(new Uint8Array(4), 'image/gif' as ImageMime), 'UNSUPPORTED');
  });
});

describe('encodeJpegPlanes', () => {
  it('writes planes without JFIF or chroma tables', () => {
    const plane = Uint8Array.from({ length: 16 * 8 }, (_, i) => (i * 5) % 256);
    const bytes = encodeJpegPlanes({
      width: 16,
      height: 8,
      planes: [plane],
      chroma: [false],
      quality: 90,
      jfif: false,
    });
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0xff, 0xd8, 0xff, 0xdb]);
    const decoded = jpeg.decode(bytes, { useTArray: true });
    const grey = new Uint8Array(16 * 8 * 4);
    plane.forEach((v, i) => grey.set([v, v, v, 255], i * 4));
    expect(psnr(decoded.data, grey)).toBeGreaterThan(30);
  });
});
