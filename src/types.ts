/** BLP format version: 0 and 1 are Warcraft III, 2 is World of Warcraft. */
export type BlpVersion = 0 | 1 | 2;

export type BlpEncoding = 'jpeg' | 'palette' | 'dxt1' | 'dxt3' | 'dxt5' | 'bgra';

export type AlphaBits = 0 | 1 | 4 | 8;

/** Straight (not premultiplied) RGBA pixels, 4 bytes per pixel, rows top to bottom. */
export interface RgbaImage {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface BlpInfo {
  version: BlpVersion;
  encoding: BlpEncoding;
  /** Alpha bit depth declared in the header. */
  alphaBits: AlphaBits;
  width: number;
  height: number;
  /** Number of mipmap levels, including the full-size image. */
  mipCount: number;
}

export interface BlpImage extends BlpInfo {
  /** Decoded levels, largest first. Holds a single level when `mipLevel` was passed. */
  mipmaps: RgbaImage[];
}

export interface DecodeOptions {
  /** Decode only this level (0 is full size). By default every level is decoded. */
  mipLevel?: number;
  /** BLP0 only: the contents of the external mipmap files `name.b00`, `name.b01`, … in order. */
  externalMips?: readonly Uint8Array[];
}

export interface EncodeOptions {
  /** Default 2. */
  version?: BlpVersion;
  /**
   * Default for BLP2: `dxt5` when the image has alpha, `dxt1` when it is opaque.
   * Default for BLP0 and BLP1: `palette`.
   */
  encoding?: BlpEncoding;
  /**
   * Default `'auto'`: the smallest depth that keeps the alpha channel (0 when opaque, 1 when every
   * alpha is 0 or 255, else 8; DXT3 and DXT5 always declare 8).
   */
  alphaBits?: AlphaBits | 'auto';
  /** Write the full mip chain down to 1×1. Default true. */
  mipmaps?: boolean;
  /** DXT only. `high` runs the slower, more precise endpoint search. Default `fast`. */
  dxtQuality?: 'fast' | 'high';
  /** JPEG only, 1–100. Default 90. */
  jpegQuality?: number;
  /** Palette only: Floyd–Steinberg dithering. Default false. */
  dither?: boolean;
}

/** BLP0 output: the main file plus one external file per mip level (`.b00`, `.b01`, …). */
export interface Blp0Files {
  blp: Uint8Array;
  externalMips: Uint8Array[];
}
