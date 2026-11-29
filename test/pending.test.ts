import { describe, expect, it } from 'vitest';
import { decodeBlp, encodeBlp, readBlpInfo } from '../src/index.js';
import { blp1, blp2, jpegBlock, pattern } from './build.js';

describe('not implemented yet', () => {
  it('DXT and BLP JPEG encoding throw UNSUPPORTED', () => {
    expect(() => encodeBlp(pattern(4, 4), { encoding: 'dxt1' })).toThrow(/not implemented/);
    expect(() => encodeBlp(pattern(4, 4), { version: 1, encoding: 'jpeg' })).toThrow(
      /not implemented/,
    );
    expect(() => encodeBlp(pattern(4, 4))).toThrow(/dxt1 encoding/);
    expect(() => encodeBlp(pattern(4, 4, 'partial'))).toThrow(/dxt5 encoding/);
    expect(() => encodeBlp(pattern(4, 4), { encoding: 'dxt3' })).toThrow(/dxt3 encoding/);
  });

  it('reads BLP1 JPEG headers', () => {
    const file = blp1({
      version: 1,
      content: 0,
      alphaBits: 8,
      width: 2,
      height: 2,
      extended: jpegBlock(new Uint8Array(4)),
      mips: [new Uint8Array(4)],
    });
    expect(readBlpInfo(file)).toMatchObject({ version: 1, encoding: 'jpeg', alphaBits: 8 });
  });

  it('BLP JPEG decoding throws UNSUPPORTED', () => {
    const file = blp2({
      colorEncoding: 0,
      alphaBits: 0,
      alphaType: 8,
      width: 1,
      height: 1,
      extended: jpegBlock(new Uint8Array(2)),
      mips: [new Uint8Array(1)],
    });
    expect(() => decodeBlp(file)).toThrow(/not implemented/);
  });
});
