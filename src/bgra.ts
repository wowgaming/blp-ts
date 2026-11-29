/** BGRA → RGBA. With `alphaBits` 0 the stored alpha is ignored and the result is opaque. */
export function decodeBgra(
  src: Uint8Array,
  width: number,
  height: number,
  hasAlpha: boolean,
): Uint8Array {
  const n = width * height;
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n * 4; i += 4) {
    out[i] = src[i + 2];
    out[i + 1] = src[i + 1];
    out[i + 2] = src[i];
    out[i + 3] = hasAlpha ? src[i + 3] : 255;
  }
  return out;
}

export function bgraSize(width: number, height: number): number {
  return width * height * 4;
}

/** RGBA → BGRA. With `hasAlpha` false every pixel is written opaque. */
export function encodeBgra(rgba: Uint8Array, hasAlpha: boolean): Uint8Array {
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    out[i] = rgba[i + 2];
    out[i + 1] = rgba[i + 1];
    out[i + 2] = rgba[i];
    out[i + 3] = hasAlpha ? rgba[i + 3] : 255;
  }
  return out;
}
