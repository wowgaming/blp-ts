import type { DxtFormat } from './dxt-decode.js';
import { fail } from './errors.js';
import type { RgbaImage } from './types.js';

export function encodeDxt(
  _image: RgbaImage,
  format: DxtFormat,
  _alpha: boolean,
  _quality: 'fast' | 'high',
): Uint8Array {
  return fail('UNSUPPORTED', `${format} encoding is not implemented yet`);
}
