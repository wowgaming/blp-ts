import {
  convertIndexedToRgb,
  decode as decodePngRaw,
  encode as encodePngRaw,
  type DecodedPng,
} from 'fast-png';
import decodeJpegRaw from 'jpeg-js/lib/decoder.js';
import { fail } from './errors.js';
import { encodeJpegPlanes, rgbaToYcbcr } from './jpeg-encoder.js';
import { checkImage } from './writer.js';
import type { RgbaImage } from './types.js';

/** Unpacks 1/2/4-bit samples (rows padded to whole bytes) to one byte per sample. */
function unpackSamples(png: DecodedPng): Uint8Array {
  const { width, height, depth, channels } = png;
  const data = png.data as Uint8Array;
  const out = new Uint8Array(width * height * channels);
  const rowBytes = Math.ceil((width * channels * depth) / 8);
  const max = (1 << depth) - 1;
  for (let y = 0; y < height; y++) {
    for (let i = 0; i < width * channels; i++) {
      const bit = i * depth;
      const byte = data[y * rowBytes + (bit >> 3)];
      const value = (byte >> (8 - depth - (bit & 7))) & max;
      out[y * width * channels + i] = Math.round((value * 255) / max);
    }
  }
  return out;
}

/** Decodes a PNG of any bit depth and colour type to 8-bit RGBA. */
export function decodePng(bytes: Uint8Array): RgbaImage {
  let png: DecodedPng;
  try {
    png = decodePngRaw(bytes);
  } catch (error) {
    return fail('BAD_IMAGE', `Could not decode the PNG: ${(error as Error).message}`, error);
  }
  const { width, height } = png;
  let channels = png.channels;
  let samples: Uint8Array;
  if (png.palette) {
    samples = convertIndexedToRgb(png);
    channels = png.palette[0].length;
  } else if (png.depth === 16) {
    samples = Uint8Array.from(png.data as Uint16Array, (v) => v >> 8);
  } else if (png.depth < 8) {
    samples = unpackSamples(png);
  } else {
    samples = png.data as Uint8Array;
  }
  const n = width * height;
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const s = i * channels;
    const grey = channels < 3;
    data[i * 4] = samples[s];
    data[i * 4 + 1] = samples[grey ? s : s + 1];
    data[i * 4 + 2] = samples[grey ? s : s + 2];
    data[i * 4 + 3] = channels === 2 || channels === 4 ? samples[s + channels - 1] : 255;
  }
  return { width, height, data };
}

/** Encodes RGBA as an 8-bit RGBA PNG. */
export function encodePng(image: RgbaImage): Uint8Array {
  const { width, height, data } = checkImage(image);
  return encodePngRaw({ width, height, data, depth: 8, channels: 4 });
}

/** Decodes a baseline or progressive JPEG to RGBA (alpha 255). */
export function decodeJpeg(bytes: Uint8Array): RgbaImage {
  try {
    const { width, height, data } = decodeJpegRaw(bytes, { useTArray: true, formatAsRGBA: true });
    return { width, height, data };
  } catch (error) {
    return fail('BAD_IMAGE', `Could not decode the JPEG: ${(error as Error).message}`, error);
  }
}

export interface JpegOptions {
  /** 1–100, default 90. */
  quality?: number;
  /** RGB colour that transparent pixels are composited onto. Default black. */
  background?: readonly [number, number, number];
}

/** Encodes RGBA as a baseline JFIF JPEG, compositing alpha onto `background`. */
export function encodeJpeg(image: RgbaImage, options: JpegOptions = {}): Uint8Array {
  const { width, height, data } = checkImage(image);
  const { quality = 90, background = [0, 0, 0] } = options;
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) {
    fail('BAD_INPUT', `quality ${quality} must be an integer in 1..100`);
  }
  if (background.length !== 3 || background.some((c) => !Number.isInteger(c) || c < 0 || c > 255)) {
    fail('BAD_INPUT', 'background must be three integers in 0..255');
  }
  const flat = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    for (let c = 0; c < 3; c++) {
      flat[i + c] = Math.round((data[i + c] * a + background[c] * (255 - a)) / 255);
    }
  }
  const planes = rgbaToYcbcr(flat, width * height);
  return encodeJpegPlanes({
    width,
    height,
    planes,
    chroma: [false, true, true],
    quality,
    jfif: true,
  });
}
