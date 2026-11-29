import { describe, expect, it } from 'vitest';
import { BlpError, decodeBlp, readBlpInfo, type BlpErrorCode } from '../src/index.js';
import { mipChainLength } from '../src/header.js';
import { blp1, blp2, rampPalette } from './build.js';

function expectCode(fn: () => unknown, code: BlpErrorCode): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(BlpError);
    expect((error as BlpError).code).toBe(code);
    expect((error as BlpError).name).toBe('BlpError');
    return;
  }
  throw new Error(`expected a BlpError ${code}`);
}

/** One DXT1 block: c0 = red, c1 = blue, every pixel index 0. */
const redBlock = (): Uint8Array => new Uint8Array([0x00, 0xf8, 0x1f, 0x00, 0, 0, 0, 0]);

const paletteFile = (alphaBits: number, mip: Uint8Array, width = 2, height = 2): Uint8Array =>
  blp2({
    colorEncoding: 1,
    alphaBits,
    alphaType: 8,
    width,
    height,
    extended: rampPalette(),
    mips: [mip],
  });

describe('header validation', () => {
  it('rejects non-Uint8Array input', () => {
    expectCode(() => readBlpInfo([1, 2, 3] as unknown as Uint8Array), 'BAD_INPUT');
  });

  it('rejects data shorter than the magic', () => {
    expectCode(() => readBlpInfo(new Uint8Array(3)), 'TRUNCATED');
  });

  it.each([
    ['PNG', [0x89, 0x50, 0x4e, 0x47]],
    ['BLP3', [0x42, 0x4c, 0x50, 0x33]],
    ['BLQ2', [0x42, 0x4c, 0x51, 0x32]],
    ['BMP2', [0x42, 0x4d, 0x50, 0x32]],
    ['CLP2', [0x43, 0x4c, 0x50, 0x32]],
  ])('rejects %s magic', (_, magic) => {
    const bytes = new Uint8Array(0x94);
    bytes.set(magic);
    expectCode(() => readBlpInfo(bytes), 'BAD_MAGIC');
  });

  it.each([0, 1, 2])('rejects a truncated BLP%i header', (version) => {
    const bytes = new Uint8Array(0x1b);
    bytes.set([0x42, 0x4c, 0x50, 0x30 + version]);
    expectCode(() => readBlpInfo(bytes), 'TRUNCATED');
  });

  it('rejects a BLP2 format version other than 1', () => {
    const file = blp2({
      colorEncoding: 2,
      alphaBits: 0,
      alphaType: 0,
      width: 4,
      height: 4,
      mips: [redBlock()],
      formatVersion: 2,
    });
    expectCode(() => readBlpInfo(file), 'BAD_HEADER');
  });

  it('rejects unknown BLP2 colour encodings and DXT pixel formats', () => {
    expectCode(
      () =>
        readBlpInfo(
          blp2({
            colorEncoding: 4,
            alphaBits: 0,
            alphaType: 0,
            width: 4,
            height: 4,
            mips: [redBlock()],
          }),
        ),
      'UNSUPPORTED',
    );
    expectCode(
      () =>
        readBlpInfo(
          blp2({
            colorEncoding: 2,
            alphaBits: 0,
            alphaType: 2,
            width: 4,
            height: 4,
            mips: [redBlock()],
          }),
        ),
      'UNSUPPORTED',
    );
  });

  it('rejects unknown BLP1 content types', () => {
    const file = blp1({
      version: 1,
      content: 2,
      alphaBits: 0,
      width: 1,
      height: 1,
      extended: new Uint8Array(1024),
      mips: [new Uint8Array(1)],
    });
    expectCode(() => readBlpInfo(file), 'UNSUPPORTED');
  });

  it('rejects invalid alpha depths', () => {
    expectCode(() => readBlpInfo(paletteFile(2, new Uint8Array(4))), 'BAD_HEADER');
  });

  it('reads odd alpha depths as 8 where the layout does not depend on them', () => {
    const file = blp2({
      colorEncoding: 3,
      alphaBits: 0x88,
      alphaType: 2,
      width: 1,
      height: 1,
      mips: [new Uint8Array([1, 2, 3, 4])],
    });
    expect(readBlpInfo(file).alphaBits).toBe(8);
    expect(Array.from(decodeBlp(file).mipmaps[0]!.data)).toEqual([3, 2, 1, 4]);
  });

  it('rejects empty and oversized images', () => {
    expectCode(() => readBlpInfo(paletteFile(0, new Uint8Array(4), 0, 2)), 'BAD_HEADER');
    expectCode(() => readBlpInfo(paletteFile(0, new Uint8Array(4), 2, 0)), 'BAD_HEADER');
    expectCode(() => readBlpInfo(paletteFile(0, new Uint8Array(4), 65536, 1)), 'TOO_LARGE');
    expectCode(() => readBlpInfo(paletteFile(0, new Uint8Array(4), 1, 65536)), 'TOO_LARGE');
  });

  it('rejects files without mip level 0, or with a mip past the end', () => {
    expectCode(() => readBlpInfo(paletteFile(0, new Uint8Array(0))), 'BAD_MIP');
    const file = paletteFile(0, new Uint8Array(4));
    new DataView(file.buffer).setUint32(0x54, 5, true);
    expectCode(() => readBlpInfo(file), 'BAD_MIP');
  });

  it('rejects a cut-off palette', () => {
    const withMip = blp2({
      colorEncoding: 1,
      alphaBits: 0,
      alphaType: 8,
      width: 1,
      height: 1,
      extended: new Uint8Array(10),
      mips: [new Uint8Array(1)],
    });
    expectCode(() => readBlpInfo(withMip), 'TRUNCATED');
  });

  it('rejects a cut-off JPEG header', () => {
    // The mip entry points into the header so the file can end inside the size field.
    const noSize = blp2({
      colorEncoding: 0,
      alphaBits: 0,
      alphaType: 8,
      width: 1,
      height: 1,
      extended: new Uint8Array(3),
      mips: [],
    });
    new DataView(noSize.buffer).setUint32(0x14, 1, true);
    new DataView(noSize.buffer).setUint32(0x54, 1, true);
    expectCode(() => readBlpInfo(noSize), 'TRUNCATED');
    const extended = new Uint8Array(8);
    new DataView(extended.buffer).setUint32(0, 100, true);
    const cut = blp2({
      colorEncoding: 0,
      alphaBits: 0,
      alphaType: 8,
      width: 1,
      height: 1,
      extended,
      mips: [new Uint8Array(1)],
    });
    expectCode(() => readBlpInfo(cut), 'TRUNCATED');
  });

  it('caps the mip chain at 16 levels', () => {
    expect(mipChainLength(65535, 1)).toBe(16);
    expect(mipChainLength(1, 1)).toBe(1);
    expect(mipChainLength(100, 37)).toBe(7);
  });

  it('counts mips up to the first empty table entry, never past the chain', () => {
    const levels = [new Uint8Array(16), new Uint8Array(4), new Uint8Array(1)];
    const file = blp2({
      colorEncoding: 1,
      alphaBits: 0,
      alphaType: 8,
      width: 4,
      height: 4,
      extended: rampPalette(),
      mips: levels,
    });
    expect(readBlpInfo(file).mipCount).toBe(3);
    const partial = blp2({
      colorEncoding: 1,
      alphaBits: 0,
      alphaType: 8,
      width: 4,
      height: 4,
      extended: rampPalette(),
      mips: levels.slice(0, 2),
      hasMips: 17,
    });
    expect(readBlpInfo(partial).mipCount).toBe(2);
    const none = blp2({
      colorEncoding: 1,
      alphaBits: 0,
      alphaType: 8,
      width: 4,
      height: 4,
      extended: rampPalette(),
      mips: levels,
      hasMips: 0,
    });
    expect(readBlpInfo(none).mipCount).toBe(1);
  });
});

describe('readBlpInfo', () => {
  it('reports the header fields', () => {
    const file = blp2({
      colorEncoding: 2,
      alphaBits: 8,
      alphaType: 7,
      width: 8,
      height: 4,
      mips: [new Uint8Array(32)],
      hasMips: 0,
    });
    expect(readBlpInfo(file)).toEqual({
      version: 2,
      encoding: 'dxt5',
      alphaBits: 8,
      width: 8,
      height: 4,
      mipCount: 1,
    });
  });

  it('reads BLP1 and BLP0 headers', () => {
    const v1 = blp1({
      version: 1,
      content: 1,
      alphaBits: 8,
      width: 2,
      height: 2,
      extended: rampPalette(),
      mips: [new Uint8Array(8), new Uint8Array(2)],
    });
    expect(readBlpInfo(v1)).toEqual({
      version: 1,
      encoding: 'palette',
      alphaBits: 8,
      width: 2,
      height: 2,
      mipCount: 2,
    });
    const v0 = blp1({
      version: 0,
      content: 1,
      alphaBits: 0,
      width: 4,
      height: 2,
      hasMips: 1,
      extended: rampPalette(),
    });
    expect(readBlpInfo(v0)).toEqual({
      version: 0,
      encoding: 'palette',
      alphaBits: 0,
      width: 4,
      height: 2,
      mipCount: 3,
    });
  });
});

describe('palette decoding', () => {
  const indices = [0, 1, 254, 255];
  const rgb = (i: number): number[] => [i, 255 - i, i ^ 0x55];

  it('decodes indices through the BGRA palette, opaque without alpha', () => {
    const { mipmaps } = decodeBlp(paletteFile(0, new Uint8Array(indices)));
    expect(Array.from(mipmaps[0]!.data)).toEqual(indices.flatMap((i) => [...rgb(i), 255]));
  });

  it.each([
    [8, [0x10, 0x80, 0xff, 0x00], [0x10, 0x80, 0xff, 0x00]],
    [4, [0x3f, 0xa0], [0xff, 0x33, 0x00, 0xaa]],
    [1, [0b0101], [255, 0, 255, 0]],
  ])('decodes %i-bit alpha', (bits, packed, expected) => {
    const { mipmaps } = decodeBlp(paletteFile(bits, new Uint8Array([...indices, ...packed])));
    expect(Array.from(mipmaps[0]!.data.filter((_, i) => i % 4 === 3))).toEqual(expected);
  });

  it('rejects a level smaller than its indices and alpha', () => {
    expectCode(() => decodeBlp(paletteFile(8, new Uint8Array(7))), 'BAD_MIP');
  });
});

describe('BGRA decoding', () => {
  const pixel = new Uint8Array([10, 20, 30, 40]);
  it('swaps BGRA to RGBA and keeps alpha when declared', () => {
    const file = blp2({
      colorEncoding: 3,
      alphaBits: 8,
      alphaType: 8,
      width: 1,
      height: 1,
      mips: [pixel],
    });
    expect(Array.from(decodeBlp(file).mipmaps[0]!.data)).toEqual([30, 20, 10, 40]);
  });
  it('forces opaque pixels when no alpha is declared', () => {
    const file = blp2({
      colorEncoding: 3,
      alphaBits: 0,
      alphaType: 8,
      width: 1,
      height: 1,
      mips: [pixel],
    });
    expect(Array.from(decodeBlp(file).mipmaps[0]!.data)).toEqual([30, 20, 10, 255]);
  });
  it('rejects short levels', () => {
    const file = blp2({
      colorEncoding: 3,
      alphaBits: 0,
      alphaType: 8,
      width: 2,
      height: 1,
      mips: [pixel],
    });
    expectCode(() => decodeBlp(file), 'BAD_MIP');
  });
});

describe('DXT decoding', () => {
  const dxt = (
    alphaType: number,
    alphaBits: number,
    blocks: number[],
    width = 4,
    height = 4,
    mips?: Uint8Array[],
  ): Uint8Array =>
    blp2({
      colorEncoding: 2,
      alphaBits,
      alphaType,
      width,
      height,
      mips: mips ?? [new Uint8Array(blocks)],
    });
  const pixels = (file: Uint8Array): number[][] => {
    const data = decodeBlp(file).mipmaps[0]!.data;
    return Array.from({ length: data.length / 4 }, (_, i) =>
      Array.from(data.subarray(i * 4, i * 4 + 4)),
    );
  };
  // Indices 0,1,2,3 repeated on every row.
  const ramp = [0b11100100, 0b11100100, 0b11100100, 0b11100100];

  it('DXT1 four-colour block (c0 > c1)', () => {
    const p = pixels(dxt(0, 0, [0x00, 0xf8, 0x1f, 0x00, ...ramp]));
    expect(p.slice(0, 4)).toEqual([
      [255, 0, 0, 255],
      [0, 0, 255, 255],
      [170, 0, 85, 255],
      [85, 0, 170, 255],
    ]);
  });

  it('DXT1 three-colour block (c0 <= c1): index 3 is opaque black without alpha', () => {
    const p = pixels(dxt(0, 0, [0x1f, 0x00, 0x00, 0xf8, ...ramp]));
    expect(p.slice(0, 4)).toEqual([
      [0, 0, 255, 255],
      [255, 0, 0, 255],
      [127, 0, 127, 255],
      [0, 0, 0, 255],
    ]);
  });

  it('DXT1 three-colour block with 1-bit alpha: index 3 is transparent', () => {
    const p = pixels(dxt(0, 1, [0x1f, 0x00, 0x1f, 0x00, ...ramp]));
    expect(p[2]).toEqual([0, 0, 255, 255]);
    expect(p[3]).toEqual([0, 0, 0, 0]);
  });

  it('expands RGB565 with bit replication', () => {
    // c0 = white (0xffff), c1 = 0x0841 (r=1, g=2, b=1)
    const p = pixels(dxt(0, 0, [0xff, 0xff, 0x41, 0x08, 0b0100, 0, 0, 0]));
    expect(p[0]).toEqual([255, 255, 255, 255]);
    expect(p[1]).toEqual([8, 8, 8, 255]);
  });

  it('DXT3 explicit 4-bit alpha, low nibble first', () => {
    const alpha = [0x10, 0x32, 0x54, 0x76, 0x98, 0xba, 0xdc, 0xfe];
    const p = pixels(dxt(1, 8, [...alpha, 0x1f, 0x00, 0x00, 0xf8, ...ramp]));
    expect(p.map((px) => px[3])).toEqual(Array.from({ length: 16 }, (_, i) => i * 17));
    // DXT3 colour blocks always use four colours, even when c0 <= c1.
    expect(p[3]).toEqual([170, 0, 85, 51]);
  });

  it.each([
    ['a0 > a1, eight-value mode', 200, 100, [200, 100, 185, 171, 157, 142, 128, 114]],
    ['a0 <= a1, six-value mode', 100, 200, [100, 200, 120, 140, 160, 180, 0, 255]],
  ])('DXT5 interpolated alpha, %s, every row', (_, a0, a1, table) => {
    // Pixel i uses alpha index i % 8; 48 bits packed little endian.
    let bits = 0n;
    for (let i = 0; i < 16; i++) bits |= BigInt(i % 8) << BigInt(i * 3);
    const packed = Array.from({ length: 6 }, (_, i) => Number((bits >> BigInt(i * 8)) & 0xffn));
    const p = pixels(dxt(7, 8, [a0, a1, ...packed, 0x00, 0xf8, 0x1f, 0x00, 0, 0, 0, 0]));
    expect(p.map((px) => px[3])).toEqual(Array.from({ length: 16 }, (_, i) => table[i % 8]));
  });

  it('crops edge blocks of sizes that are not multiples of 4', () => {
    const file = dxt(0, 0, [...redBlock(), 0x1f, 0x00, 0x1f, 0x00, 0, 0, 0, 0], 5, 3);
    const p = pixels(file);
    expect(p).toHaveLength(15);
    expect(p[3]).toEqual([255, 0, 0, 255]);
    expect(p[4]).toEqual([0, 0, 255, 255]);
    expect(p[14]).toEqual([0, 0, 255, 255]);
  });

  it('zero-fills lower mips that are declared too small', () => {
    const file = dxt(0, 0, [], 8, 8, [new Uint8Array(32).fill(0xff), new Uint8Array(4)]);
    const image = decodeBlp(file);
    expect(image.mipmaps[1]!.width).toBe(4);
    expect(Array.from(image.mipmaps[1]!.data.subarray(0, 4))).toEqual([0, 0, 0, 255]);
  });

  it('rejects a short level 0', () => {
    expectCode(() => decodeBlp(dxt(0, 0, [], 8, 8, [new Uint8Array(31)])), 'BAD_MIP');
  });
});

describe('decodeBlp options', () => {
  const file = blp2({
    colorEncoding: 1,
    alphaBits: 0,
    alphaType: 8,
    width: 4,
    height: 2,
    extended: rampPalette(),
    mips: [new Uint8Array(8).fill(1), new Uint8Array(2).fill(2), new Uint8Array(1).fill(3)],
  });

  it('decodes every level by default with halving sizes', () => {
    const image = decodeBlp(file);
    expect(image.mipCount).toBe(3);
    expect(image.mipmaps.map((m) => [m.width, m.height])).toEqual([
      [4, 2],
      [2, 1],
      [1, 1],
    ]);
  });

  it('decodes a single level with mipLevel', () => {
    const image = decodeBlp(file, { mipLevel: 2 });
    expect(image.mipmaps).toHaveLength(1);
    expect(Array.from(image.mipmaps[0]!.data)).toEqual([3, 252, 0x56, 255]);
  });

  it.each([-1, 3, 1.5, Number.NaN])('rejects mipLevel %s', (mipLevel) => {
    expectCode(() => decodeBlp(file, { mipLevel }), 'BAD_INPUT');
  });
});
