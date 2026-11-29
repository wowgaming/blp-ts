import { fail } from './errors.js';
import { decodeJpeg, decodePng, encodeJpeg, encodePng, type JpegOptions } from './image-io.js';
import { decodeBlp } from './reader.js';
import type { Blp0Files, DecodeOptions, EncodeOptions, RgbaImage } from './types.js';
import { encodeBlp } from './writer.js';

export type ImageMime = 'image/png' | 'image/jpeg' | 'image/jpg';

function decodeLevel(bytes: Uint8Array, options: DecodeOptions): RgbaImage {
  return decodeBlp(bytes, { ...options, mipLevel: options.mipLevel ?? 0 }).mipmaps[0];
}

/** Decodes one BLP level (the full-size image by default) and encodes it as PNG. */
export function blpToPng(bytes: Uint8Array, options: DecodeOptions = {}): Uint8Array {
  return encodePng(decodeLevel(bytes, options));
}

/** Decodes one BLP level (the full-size image by default) and encodes it as JPEG. */
export function blpToJpeg(
  bytes: Uint8Array,
  options: DecodeOptions & JpegOptions = {},
): Uint8Array {
  return encodeJpeg(decodeLevel(bytes, options), options);
}

/** Decodes a PNG or JPEG and encodes it as BLP. */
export function imageToBlp(
  bytes: Uint8Array,
  mime: ImageMime,
  options: EncodeOptions & { version: 0 },
): Blp0Files;
export function imageToBlp(
  bytes: Uint8Array,
  mime: ImageMime,
  options?: EncodeOptions & { version?: 1 | 2 },
): Uint8Array;
export function imageToBlp(
  bytes: Uint8Array,
  mime: ImageMime,
  options?: EncodeOptions,
): Uint8Array | Blp0Files;
export function imageToBlp(
  bytes: Uint8Array,
  mime: ImageMime,
  options: EncodeOptions = {},
): Uint8Array | Blp0Files {
  let image: RgbaImage;
  if (mime === 'image/png') image = decodePng(bytes);
  else if (mime === 'image/jpeg' || mime === 'image/jpg') image = decodeJpeg(bytes);
  else
    return fail(
      'UNSUPPORTED',
      `Cannot convert ${String(mime)} to BLP (use image/png or image/jpeg)`,
    );
  return encodeBlp(image, options);
}
