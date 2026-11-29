export type BlpErrorCode =
  /** The data does not start with `BLP0`, `BLP1` or `BLP2`. */
  | 'BAD_MAGIC'
  /** The data ends before a structure it declares. */
  | 'TRUNCATED'
  /** A header field holds a value no BLP file uses. */
  | 'BAD_HEADER'
  /** A mipmap is missing, out of bounds or smaller than its pixels need. */
  | 'BAD_MIP'
  /** A BLP0 external mipmap file (`.b00`…`.b15`) was not provided. */
  | 'MISSING_MIP'
  /** The image is larger than 65535 pixels on a side. */
  | 'TOO_LARGE'
  /** A valid feature this library does not read or write, or an invalid version × encoding pair. */
  | 'UNSUPPORTED'
  /** An argument passed to the API is invalid. */
  | 'BAD_INPUT'
  /** A PNG or JPEG could not be decoded or encoded. */
  | 'BAD_IMAGE';

export class BlpError extends Error {
  readonly code: BlpErrorCode;

  constructor(code: BlpErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'BlpError';
    this.code = code;
  }
}

export function fail(code: BlpErrorCode, message: string, cause?: unknown): never {
  throw new BlpError(code, message, cause === undefined ? undefined : { cause });
}
