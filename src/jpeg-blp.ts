import { fail } from './errors.js';
import type { AlphaBits, RgbaImage } from './types.js';

export function decodeBlpJpeg(
  _header: Uint8Array,
  _data: Uint8Array,
  _width: number,
  _height: number,
  _alphaBits: AlphaBits,
): Uint8Array {
  return fail('UNSUPPORTED', 'JPEG BLP decoding is not implemented yet');
}

export function encodeBlpJpeg(
  _chain: RgbaImage[],
  _alphaBits: AlphaBits,
  _quality: number,
): { extended: Uint8Array; levels: Uint8Array[] } {
  return fail('UNSUPPORTED', 'JPEG BLP encoding is not implemented yet');
}
