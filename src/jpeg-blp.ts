import { fail } from './errors.js';
import { decodeJpegSamples } from './jpeg-decoder.js';
import { encodeJpegPlanes } from './jpeg-encoder.js';
import type { AlphaBits, RgbaImage } from './types.js';

/**
 * Decodes one BLP JPEG level: the shared header from the file followed by the level's data.
 * Components are stored in B, G, R, A order; the fourth one is alpha when alpha is declared.
 */
export function decodeBlpJpeg(
  header: Uint8Array,
  data: Uint8Array,
  width: number,
  height: number,
  alphaBits: AlphaBits,
): Uint8Array {
  const stream = new Uint8Array(header.length + data.length);
  stream.set(header);
  stream.set(data, header.length);
  // Warcraft III stores levels below 8×8 as 8×8 JPEGs; the level is the top-left corner.
  const jpeg = decodeJpegSamples(stream, { width, height });
  const n = jpeg.components;
  if (n === 2) fail('UNSUPPORTED', 'Two-component BLP JPEGs are not supported');
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const s = (y * jpeg.width + x) * n;
      if (n === 1) {
        out[i] = out[i + 1] = out[i + 2] = jpeg.data[s];
      } else {
        out[i] = jpeg.data[s + 2];
        out[i + 1] = jpeg.data[s + 1];
        out[i + 2] = jpeg.data[s];
      }
      out[i + 3] = n === 4 && alphaBits !== 0 ? jpeg.data[s + 3] : 255;
    }
  }
  return out;
}

/**
 * Encodes every level as a four-component (B, G, R, A) baseline JPEG with no colour transform,
 * as Warcraft III does. The tables before the frame header are identical for every level and
 * become the shared JPEG header; each level keeps the rest of its stream.
 */
export function encodeBlpJpeg(
  chain: RgbaImage[],
  alphaBits: AlphaBits,
  quality: number,
): { extended: Uint8Array; levels: Uint8Array[] } {
  const streams = chain.map((level) => {
    // Like Warcraft III, levels under 8 pixels on a side are stored as at least 8×8 JPEGs.
    const width = Math.max(8, level.width);
    const height = Math.max(8, level.height);
    const planes = [0, 1, 2, 3].map(() => new Uint8Array(width * height));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const s = (Math.min(y, level.height - 1) * level.width + Math.min(x, level.width - 1)) * 4;
        const i = y * width + x;
        planes[0][i] = level.data[s + 2];
        planes[1][i] = level.data[s + 1];
        planes[2][i] = level.data[s];
        planes[3][i] = alphaBits === 0 ? 255 : level.data[s + 3];
      }
    }
    return encodeJpegPlanes({
      width,
      height,
      planes,
      chroma: [false, false, false, false],
      quality,
      jfif: false,
    });
  });
  const headerLength = frameHeaderOffset(streams[0]);
  const extended = new Uint8Array(4 + headerLength);
  new DataView(extended.buffer).setUint32(0, headerLength, true);
  extended.set(streams[0].subarray(0, headerLength), 4);
  return { extended, levels: streams.map((s) => s.slice(headerLength)) };
}

/** Offset of the SOF0 marker in a stream written by encodeJpegPlanes. */
function frameHeaderOffset(stream: Uint8Array): number {
  let pos = 2;
  while (stream[pos + 1] !== 0xc0) pos += 2 + ((stream[pos + 2] << 8) | stream[pos + 3]);
  return pos;
}
