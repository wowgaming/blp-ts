import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import {
  BlpError,
  decodeBlp,
  decodePng,
  encodeBlp,
  readBlpInfo,
  type BlpErrorCode,
} from '../src/index.js';
import { decodeBlpJpeg, encodeBlpJpeg } from '../src/jpeg-blp.js';
import { decodeJpegSamples } from '../src/jpeg-decoder.js';
import { encodeJpegPlanes } from '../src/jpeg-encoder.js';
import { blp1, blp2, jpegBlock, maxChannelDiff, meanAbsError, pattern, psnr } from './build.js';

const fixture = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(join(import.meta.dirname, 'fixtures', 'jpeg', name)));

function expectCode(fn: () => unknown, code: BlpErrorCode, message?: RegExp): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(BlpError);
    expect((error as BlpError).code).toBe(code);
    if (message) expect((error as BlpError).message).toMatch(message);
    return;
  }
  throw new Error(`expected a BlpError ${code}`);
}

const rgba = (samples: Uint8Array, components: number): Uint8Array => {
  const out = new Uint8Array((samples.length / components) * 4);
  for (let i = 0, s = 0; i < out.length; i += 4, s += components) {
    out.set(
      components === 1
        ? [samples[s]!, samples[s]!, samples[s]!, 255]
        : [samples[s]!, samples[s + 1]!, samples[s + 2]!, 255],
      i,
    );
  }
  return out;
};

// Hand-made streams: one 8-bit component, quantization 1, DC code "0" → 0, AC codes "0" → EOB and
// "1" → run 15 / size 1. A block of bits "00" is flat grey (128).
const seg = (marker: number, payload: number[]): number[] => [
  0xff,
  marker,
  (payload.length + 2) >> 8,
  (payload.length + 2) & 0xff,
  ...payload,
];
const zeros = (n: number): number[] => new Array<number>(n).fill(0);
const DQT = seg(0xdb, [0, ...new Array<number>(64).fill(1)]);
const DHT_DC = seg(0xc4, [0x00, 1, ...zeros(15), 0]);
const DHT_AC = seg(0xc4, [0x10, 2, ...zeros(15), 0x00, 0xf1]);
const sof = (
  width: number,
  height: number,
  extra: Partial<{
    precision: number;
    marker: number;
    count: number;
    sampling: number;
    quant: number;
  }> = {},
): number[] =>
  seg(extra.marker ?? 0xc0, [
    extra.precision ?? 8,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
    extra.count ?? 1,
    1,
    extra.sampling ?? 0x11,
    extra.quant ?? 0,
  ]);
const SOS = seg(0xda, [1, 1, 0x00, 0, 63, 0]);
const hand = (...parts: number[][]): Uint8Array => new Uint8Array([0xff, 0xd8, ...parts.flat()]);
const EOI = [0xff, 0xd9];

describe('baseline JPEG decoder', () => {
  const source = decodePng(fixture('source.png'));

  it.each(['420.jpg', '422.jpg', 'restart.jpg', 'q16.jpg'])(
    'decodes %s close to the source and to jpeg-js',
    (name) => {
      const bytes = fixture(name);
      const ours = decodeJpegSamples(bytes);
      expect([ours.width, ours.height, ours.components]).toEqual([37, 21, 3]);
      const image = rgba(ours.data, 3);
      expect(psnr(image, source.data)).toBeGreaterThan(name === 'q16.jpg' ? 20 : 30);
      expect(
        meanAbsError(image, jpeg.decode(bytes, { useTArray: true }).data, [0, 1, 2]),
      ).toBeLessThan(1);
    },
  );

  it('decodes greyscale as one component', () => {
    const ours = decodeJpegSamples(fixture('grey.jpg'));
    expect(ours.components).toBe(1);
    expect(
      maxChannelDiff(
        rgba(ours.data, 1),
        jpeg.decode(fixture('grey.jpg'), { useTArray: true }).data,
      ),
    ).toBeLessThanOrEqual(2);
  });

  it('decodes hand-made streams, with restart markers and fill bytes', () => {
    expect(
      Array.from(decodeJpegSamples(hand(DQT, sof(8, 8), DHT_DC, DHT_AC, SOS, [0x3f], EOI)).data),
    ).toEqual(new Array(64).fill(128));
    const dri = seg(0xdd, [0, 1]);
    const twoBlocks = hand(
      DQT,
      sof(16, 8),
      DHT_DC,
      DHT_AC,
      dri,
      SOS,
      [0x3f, 0xff, 0xd0, 0x3f, 0xff, 0xd1],
      [0xff],
      EOI,
    );
    expect(decodeJpegSamples(twoBlocks).data.every((v) => v === 128)).toBe(true);
  });

  it('applies the colour transform the markers ask for', () => {
    const planes = [
      new Uint8Array(64).fill(200),
      new Uint8Array(64).fill(100),
      new Uint8Array(64).fill(50),
    ];
    const raw = encodeJpegPlanes({
      width: 8,
      height: 8,
      planes,
      chroma: [false, false, false],
      quality: 100,
      jfif: false,
    });
    // Three components without an Adobe marker are YCbCr.
    const ycc = decodeJpegSamples(raw).data;
    expect(Math.abs(ycc[0]! - Math.round(200 + 1.402 * -78))).toBeLessThanOrEqual(2);
    // An Adobe marker with transform 0 keeps the samples as stored.
    const adobe = (transform: number): number[] =>
      seg(0xee, [0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0, transform]);
    const withAdobe = (stream: Uint8Array, transform: number): Uint8Array =>
      new Uint8Array([0xff, 0xd8, ...adobe(transform), ...stream.subarray(2)]);
    expect(
      maxChannelDiff(
        decodeJpegSamples(withAdobe(raw, 0)).data.subarray(0, 3),
        new Uint8Array([200, 100, 50]),
      ),
    ).toBeLessThanOrEqual(1);
    // Four components are stored as-is, unless the Adobe marker says YCCK.
    const four = encodeJpegPlanes({
      width: 8,
      height: 8,
      planes: [...planes, new Uint8Array(64).fill(9)],
      chroma: [false, false, false, false],
      quality: 100,
      jfif: false,
    });
    expect(
      maxChannelDiff(
        decodeJpegSamples(four).data.subarray(0, 4),
        new Uint8Array([200, 100, 50, 9]),
      ),
    ).toBeLessThanOrEqual(1);
    const ycck = decodeJpegSamples(withAdobe(four, 2)).data;
    expect(Math.abs(ycck[0]! - ycc[0]!)).toBeLessThanOrEqual(1);
    expect(ycck[3]).toBeCloseTo(9, -1);
    // Other APP14 segments are ignored.
    const notAdobe = new Uint8Array([
      0xff,
      0xd8,
      ...seg(0xee, [1, 2, 3, 4, 0, 0, 0, 0, 0, 0, 0, 0]),
      ...four.subarray(2),
    ]);
    expect(decodeJpegSamples(notAdobe).data[0]).toBe(decodeJpegSamples(four).data[0]);
  });

  it.each<[string, Uint8Array, BlpErrorCode, RegExp]>([
    ['no SOI', new Uint8Array([0, 0]), 'BAD_IMAGE', /start of image/],
    ['no EOI', hand(), 'BAD_IMAGE', /end of image/],
    ['junk between markers', hand([0x00]), 'BAD_IMAGE', /expected a marker/],
    ['cut length', hand([0xff, 0xe0, 0x00]), 'BAD_IMAGE', /cut off/],
    ['length below 2', hand([0xff, 0xe0, 0x00, 0x01]), 'BAD_IMAGE', /cut off/],
    ['segment past the end', hand([0xff, 0xe0, 0x00, 0x09, 1]), 'BAD_IMAGE', /cut off/],
    ['no frame', hand(EOI), 'BAD_IMAGE', /no frame header/],
    ['scan before frame', hand(SOS, EOI), 'BAD_IMAGE', /before the frame/],
    ['0 components', hand(sof(8, 8, { count: 0 }), EOI), 'BAD_IMAGE', /frame header/],
    [
      'short frame',
      hand(seg(0xc0, [8, 0, 8, 0, 8, 2, 1, 0x11, 0]), EOI),
      'BAD_IMAGE',
      /frame header/,
    ],
    ['horizontal sampling 0', hand(sof(8, 8, { sampling: 0x01 }), EOI), 'BAD_IMAGE', /sampling/],
    ['horizontal sampling 5', hand(sof(8, 8, { sampling: 0x51 }), EOI), 'BAD_IMAGE', /sampling/],
    ['vertical sampling 0', hand(sof(8, 8, { sampling: 0x10 }), EOI), 'BAD_IMAGE', /sampling/],
    ['vertical sampling 5', hand(sof(8, 8, { sampling: 0x15 }), EOI), 'BAD_IMAGE', /sampling/],
    ['12-bit samples', hand(sof(8, 8, { precision: 12 }), EOI), 'UNSUPPORTED', /12-bit/],
    ['DNL height', hand(sof(8, 0), EOI), 'UNSUPPORTED', /DNL/],
    ['DNL width', hand(sof(0, 8), EOI), 'UNSUPPORTED', /DNL/],
    ['lossless frame', hand(sof(8, 8, { marker: 0xc3 }), EOI), 'UNSUPPORTED', /lossless/],
    ['size larger than the data', hand(sof(4000, 4000), EOI), 'BAD_IMAGE', /more data/],
    ['cut Huffman table', hand(seg(0xc4, [0x00, 1, 0])), 'BAD_IMAGE', /Huffman table/],
    [
      'Huffman values past the segment',
      hand(seg(0xc4, [0x00, 5, ...zeros(15)])),
      'BAD_IMAGE',
      /Huffman table/,
    ],
    ['cut quantization table', hand(seg(0xdb, [0, 1, 2])), 'BAD_IMAGE', /quantization table/],
    [
      'unknown scan component',
      hand(DQT, sof(8, 8), DHT_DC, DHT_AC, seg(0xda, [1, 9, 0, 0, 63, 0]), EOI),
      'BAD_IMAGE',
      /unknown component/,
    ],
    [
      'missing Huffman table',
      hand(DQT, sof(8, 8), DHT_DC, seg(0xda, [1, 1, 0x01, 0, 63, 0]), EOI),
      'BAD_IMAGE',
      /missing Huffman/,
    ],
    ['missing DC table', hand(DQT, sof(8, 8), DHT_AC, SOS, EOI), 'BAD_IMAGE', /missing Huffman/],
    [
      'missing quantization table',
      hand(sof(8, 8), DHT_DC, DHT_AC, SOS, [0x3f], EOI),
      'BAD_IMAGE',
      /missing quantization/,
    ],
    [
      'invalid Huffman code',
      hand(DQT, sof(8, 8), DHT_DC, DHT_AC, SOS, [0xff, 0x00, 0xff, 0x00], EOI),
      'BAD_IMAGE',
      /Huffman code/,
    ],
    [
      'coefficient past 63',
      hand(DQT, sof(8, 8), DHT_DC, DHT_AC, SOS, [0x7f, 0xff, 0x00], EOI),
      'BAD_IMAGE',
      /past 63/,
    ],
    [
      'missing restart marker',
      hand(DQT, sof(16, 8), DHT_DC, DHT_AC, seg(0xdd, [0, 1]), SOS, [0x3f, 0x3f], EOI),
      'BAD_IMAGE',
      /restart marker/,
    ],
    [
      'scan cut by a marker',
      hand(DQT, sof(16, 8), DHT_DC, DHT_AC, SOS, [0x3f], EOI),
      'BAD_IMAGE',
      /ends early/,
    ],
    [
      'scan cut by the end of data',
      hand(DQT, sof(16, 8), DHT_DC, DHT_AC, SOS),
      'BAD_IMAGE',
      /cut off/,
    ],
  ])('rejects %s', (_, bytes, code, message) => {
    expectCode(() => decodeJpegSamples(bytes), code, message);
  });

  it('rejects progressive files', () => {
    expectCode(() => decodeJpegSamples(fixture('progressive.jpg')), 'UNSUPPORTED', /progressive/);
  });

  it('rejects a frame smaller than the BLP level', () => {
    expectCode(() => decodeJpegSamples(fixture('420.jpg'), { width: 38, height: 21 }), 'BAD_MIP');
    expectCode(() => decodeJpegSamples(fixture('420.jpg'), { width: 37, height: 22 }), 'BAD_MIP');
    expect(decodeJpegSamples(fixture('420.jpg'), { width: 37, height: 21 }).width).toBe(37);
  });
});

describe('BLP JPEG', () => {
  it('BLP1 stores B, G, R, A components and a shared header made of the tables', () => {
    const image = pattern(64, 32, 'partial');
    const bytes = encodeBlp(image, { version: 1, encoding: 'jpeg' });
    expect(readBlpInfo(bytes)).toEqual({
      version: 1,
      encoding: 'jpeg',
      alphaBits: 8,
      width: 64,
      height: 32,
      mipCount: 7,
    });
    const view = new DataView(bytes.buffer);
    expect([view.getUint32(4, true), view.getUint32(0x14, true)]).toEqual([0, 5]);
    const headerSize = view.getUint32(0x9c, true);
    const header = bytes.subarray(0xa0, 0xa0 + headerSize);
    expect(Array.from(header.subarray(0, 4))).toEqual([0xff, 0xd8, 0xff, 0xdb]);
    expect(view.getUint32(0x1c, true)).toBe(0xa0 + headerSize);
    const level0 = bytes.subarray(
      view.getUint32(0x1c, true),
      view.getUint32(0x1c, true) + view.getUint32(0x5c, true),
    );
    expect(Array.from(level0.subarray(0, 2))).toEqual([0xff, 0xc0]);
    // The stream as a JPEG: four components, B first.
    const stream = new Uint8Array([...header, ...level0]);
    const raw = decodeJpegSamples(stream);
    expect(raw.components).toBe(4);
    expect(Math.abs(raw.data[0]! - image.data[2]!)).toBeLessThanOrEqual(8);

    const decoded = decodeBlp(bytes);
    expect(psnr(decoded.mipmaps[0]!.data, image.data)).toBeGreaterThan(35);
    expect(meanAbsError(decoded.mipmaps[0]!.data, image.data, [3])).toBeLessThan(5);
    expect(decoded.mipmaps.map((m) => m.width)).toEqual([64, 32, 16, 8, 4, 2, 1]);
    // Levels below 8×8 are stored as 8×8 JPEGs and cropped on read.
    const last = bytes.subarray(
      view.getUint32(0x1c + 6 * 4, true),
      view.getUint32(0x1c + 6 * 4, true) + view.getUint32(0x5c + 6 * 4, true),
    );
    const frame = decodeJpegSamples(new Uint8Array([...header, ...last]));
    expect([frame.width, frame.height]).toEqual([8, 8]);
    expect(
      maxChannelDiff(
        decoded.mipmaps[6]!.data,
        decodeBlp(encodeBlp(image, { encoding: 'bgra' })).mipmaps[6]!.data,
      ),
    ).toBeLessThanOrEqual(8);
  });

  it('writes opaque components without alpha and lower quality makes smaller files', () => {
    const image = pattern(32, 32, 'partial');
    const opaque = encodeBlp(image, { version: 1, encoding: 'jpeg', alphaBits: 0, mipmaps: false });
    expect(
      decodeBlp(opaque)
        .mipmaps[0]!.data.filter((_, i) => i % 4 === 3)
        .every((a) => a === 255),
    ).toBe(true);
    const small = encodeBlp(image, {
      version: 1,
      encoding: 'jpeg',
      jpegQuality: 20,
      mipmaps: false,
    });
    expect(small.length).toBeLessThan(
      encodeBlp(image, { version: 1, encoding: 'jpeg', mipmaps: false }).length,
    );
  });

  it('BLP0 JPEG keeps the header in the main file and the levels outside', () => {
    const image = pattern(16, 8);
    const { blp, externalMips } = encodeBlp(image, { version: 0, encoding: 'jpeg' });
    expect(readBlpInfo(blp)).toMatchObject({
      version: 0,
      encoding: 'jpeg',
      alphaBits: 0,
      mipCount: 5,
    });
    expect(blp.length).toBe(0x1c + 4 + new DataView(blp.buffer).getUint32(0x1c, true));
    expect(externalMips).toHaveLength(5);
    expect(psnr(decodeBlp(blp, { externalMips }).mipmaps[0]!.data, image.data)).toBeGreaterThan(35);
    expectCode(() => decodeBlp(blp), 'MISSING_MIP');
  });

  it('reads BLP2 JPEG files, which it never writes', () => {
    const image = pattern(8, 8);
    const { extended, levels } = encodeBlpJpeg([image], 0, 90);
    const file = blp2({
      colorEncoding: 0,
      alphaBits: 0,
      alphaType: 8,
      width: 8,
      height: 8,
      extended,
      mips: levels,
    });
    expect(readBlpInfo(file).encoding).toBe('jpeg');
    expect(psnr(decodeBlp(file).mipmaps[0]!.data, image.data)).toBeGreaterThan(35);
  });

  it('reads greyscale and three-component BLP JPEGs, and rejects two components', () => {
    const plane = new Uint8Array(64).fill(90);
    const grey = encodeJpegPlanes({
      width: 8,
      height: 8,
      planes: [plane],
      chroma: [false],
      quality: 100,
      jfif: false,
    });
    expect(Array.from(decodeBlpJpeg(new Uint8Array(0), grey, 8, 8, 8).subarray(0, 4))).toEqual([
      90, 90, 90, 255,
    ]);
    // Three components (as other tools write them) are YCbCr; here Y=90, Cb=Cr=128 is grey.
    const three = encodeJpegPlanes({
      width: 8,
      height: 8,
      planes: [plane, plane.map(() => 128), plane.map(() => 128)],
      chroma: [false, true, true],
      quality: 100,
      jfif: true,
    });
    expect(Array.from(decodeBlpJpeg(new Uint8Array(0), three, 8, 8, 0).subarray(0, 4))).toEqual([
      90, 90, 90, 255,
    ]);
    const two = encodeJpegPlanes({
      width: 8,
      height: 8,
      planes: [plane, plane],
      chroma: [false, false],
      quality: 100,
      jfif: false,
    });
    const file = blp1({
      version: 1,
      content: 0,
      alphaBits: 0,
      width: 8,
      height: 8,
      extended: jpegBlock(new Uint8Array(0)),
      mips: [two],
    });
    expectCode(() => decodeBlp(file), 'UNSUPPORTED');
  });
});
