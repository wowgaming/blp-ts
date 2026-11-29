/**
 * Baseline JPEG decoder (sequential Huffman, 8-bit samples) that returns the raw component
 * samples. BLP JPEGs store B, G, R and A as four components with no colour transform, which
 * general-purpose decoders treat as CMYK, so BLP decoding uses this one.
 */
import { fail } from './errors.js';
import { ZIGZAG } from './jpeg-encoder.js';

/** Start-of-frame markers other than baseline/extended sequential Huffman, plus DHP. */
const UNSUPPORTED_FRAMES = new Set([
  0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf, 0xde,
]);

const NATURAL = new Uint8Array(64);
ZIGZAG.forEach((zz, natural) => (NATURAL[zz] = natural));

/** cos((2x + 1)uπ/16) · C(u) / 2, indexed [x * 8 + u]. */
const IDCT = new Float64Array(64);
for (let x = 0; x < 8; x++) {
  for (let u = 0; u < 8; u++) {
    IDCT[x * 8 + u] =
      ((u === 0 ? Math.SQRT1_2 : 1) * Math.cos(((2 * x + 1) * u * Math.PI) / 16)) / 2;
  }
}

interface Huffman {
  maxCode: Int32Array;
  valuePointer: Int32Array;
  minCode: Int32Array;
  values: Uint8Array;
}

interface Component {
  id: number;
  h: number;
  v: number;
  quant: number;
  blocksPerLine: number;
  blocksPerColumn: number;
  samples: Uint8Array;
  dcTable?: Huffman;
  acTable?: Huffman;
  prediction: number;
}

export interface JpegSamples {
  width: number;
  height: number;
  components: number;
  /** Interleaved samples, `components` bytes per pixel, after any Adobe/JFIF colour transform. */
  data: Uint8Array;
}

function corrupt(message: string): never {
  return fail('BAD_IMAGE', `Corrupt JPEG: ${message}`);
}

function buildHuffman(counts: Uint8Array, values: Uint8Array): Huffman {
  const maxCode = new Int32Array(18).fill(-1);
  const minCode = new Int32Array(17);
  const valuePointer = new Int32Array(17);
  let code = 0;
  let k = 0;
  for (let length = 1; length <= 16; length++) {
    valuePointer[length] = k;
    minCode[length] = code;
    code += counts[length - 1];
    k += counts[length - 1];
    if (counts[length - 1]) maxCode[length] = code - 1;
    code <<= 1;
  }
  return { maxCode, minCode, valuePointer, values };
}

class BitReader {
  private bits = 0;
  private count = 0;

  constructor(
    private readonly data: Uint8Array,
    public pos: number,
  ) {}

  private bit(): number {
    if (this.count === 0) {
      if (this.pos >= this.data.length) corrupt('scan data is cut off');
      const byte = this.data[this.pos];
      if (byte === 0xff) {
        const next = this.data[this.pos + 1];
        if (next !== 0) corrupt('scan data ends early');
        this.pos++;
      }
      this.pos++;
      this.bits = byte;
      this.count = 8;
    }
    this.count--;
    return (this.bits >> this.count) & 1;
  }

  receive(length: number): number {
    let v = 0;
    for (let i = 0; i < length; i++) v = (v << 1) | this.bit();
    return v;
  }

  /** Reads `length` bits as a signed coefficient (JPEG "EXTEND"). */
  extend(length: number): number {
    const v = this.receive(length);
    return v < 1 << (length - 1) ? v - (1 << length) + 1 : v;
  }

  decode(table: Huffman): number {
    let code = this.bit();
    for (let length = 1; length < 16; length++) {
      if (code <= table.maxCode[length]) {
        return table.values[table.valuePointer[length] + code - table.minCode[length]];
      }
      code = (code << 1) | this.bit();
    }
    if (code <= table.maxCode[16])
      return table.values[table.valuePointer[16] + code - table.minCode[16]];
    return corrupt('invalid Huffman code');
  }

  /** Drops the bits left in the current byte and expects the restart marker that follows. */
  restart(): void {
    this.count = 0;
    if (this.data[this.pos] !== 0xff || (this.data[this.pos + 1] & 0xf8) !== 0xd0) {
      corrupt('missing restart marker');
    }
    this.pos += 2;
  }
}

function decodeBlock(
  reader: BitReader,
  component: Component,
  quant: Uint16Array,
  out: Float64Array,
): void {
  out.fill(0);
  const t = reader.decode(component.dcTable as Huffman);
  component.prediction += t === 0 ? 0 : reader.extend(t);
  out[0] = component.prediction * quant[0];
  for (let k = 1; k < 64;) {
    const rs = reader.decode(component.acTable as Huffman);
    const r = rs >> 4;
    const s = rs & 15;
    if (s === 0) {
      if (r !== 15) break;
      k += 16;
      continue;
    }
    k += r;
    if (k > 63) corrupt('coefficient index past 63');
    out[NATURAL[k]] = reader.extend(s) * quant[k];
    k++;
  }
}

const temp = new Float64Array(64);

function inverseDct(
  coefficients: Float64Array,
  samples: Uint8Array,
  offset: number,
  stride: number,
): void {
  for (let y = 0; y < 8; y++) {
    for (let u = 0; u < 8; u++) {
      let sum = 0;
      for (let v = 0; v < 8; v++) sum += IDCT[y * 8 + v] * coefficients[v * 8 + u];
      temp[y * 8 + u] = sum;
    }
  }
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      let sum = 0;
      for (let u = 0; u < 8; u++) sum += IDCT[x * 8 + u] * temp[y * 8 + u];
      const v = Math.round(sum + 128);
      samples[offset + y * stride + x] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
}

/** Decodes a baseline JPEG. With `minimum`, a frame smaller than that size is rejected. */
export function decodeJpegSamples(
  bytes: Uint8Array,
  minimum?: { width: number; height: number },
): JpegSamples {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) corrupt('missing start of image');
  const quantTables: Uint16Array[] = [];
  const dcTables: Huffman[] = [];
  const acTables: Huffman[] = [];
  let components: Component[] = [];
  let width = 0;
  let height = 0;
  let hMax = 1;
  let vMax = 1;
  let restartInterval = 0;
  let adobeTransform: number | undefined;
  let pos = 2;
  const u16 = (p: number): number => {
    if (p + 2 > bytes.length) corrupt('marker segment is cut off');
    return (bytes[p] << 8) | bytes[p + 1];
  };

  for (;;) {
    if (pos >= bytes.length) corrupt('missing end of image');
    if (bytes[pos] !== 0xff) corrupt(`expected a marker at byte ${pos}`);
    const marker = bytes[pos + 1];
    pos += 2;
    if (marker === 0xff) {
      pos--;
      continue;
    }
    if (marker === 0xd9) break;
    const length = u16(pos);
    const end = pos + length;
    if (length < 2 || end > bytes.length) corrupt('marker segment is cut off');
    const segment = bytes.subarray(pos + 2, end);
    switch (marker) {
      case 0xc0:
      case 0xc1: {
        if (segment[0] !== 8)
          fail('UNSUPPORTED', `${segment[0]}-bit JPEG samples are not supported`);
        height = (segment[1] << 8) | segment[2];
        width = (segment[3] << 8) | segment[4];
        if (height === 0 || width === 0)
          fail('UNSUPPORTED', 'JPEG without a size in the frame header (DNL)');
        if (minimum && (width < minimum.width || height < minimum.height)) {
          fail(
            'BAD_MIP',
            `JPEG is ${width}×${height}, smaller than its ${minimum.width}×${minimum.height} BLP level`,
          );
        }
        const count = segment[5];
        if (count < 1 || count > 4 || segment.length < 6 + count * 3) corrupt('bad frame header');
        components = [];
        for (let i = 0; i < count; i++) {
          const h = segment[7 + i * 3] >> 4;
          const v = segment[7 + i * 3] & 15;
          if (h < 1 || h > 4 || v < 1 || v > 4) corrupt('bad sampling factors');
          components.push({
            id: segment[6 + i * 3],
            h,
            v,
            quant: segment[8 + i * 3] & 3,
            blocksPerLine: 0,
            blocksPerColumn: 0,
            samples: new Uint8Array(0),
            prediction: 0,
          });
        }
        hMax = Math.max(...components.map((c) => c.h));
        vMax = Math.max(...components.map((c) => c.v));
        const mcusX = Math.ceil(width / (8 * hMax));
        const mcusY = Math.ceil(height / (8 * vMax));
        // Every block takes at least 2 bits (a DC code and an end-of-block code), so the data
        // bounds the size before anything is allocated.
        const blocks = components.reduce((n, c) => n + mcusX * c.h * mcusY * c.v, 0);
        if (blocks > bytes.length * 4)
          corrupt(`${width}×${height} needs more data than the file has`);
        for (const c of components) {
          c.blocksPerLine = mcusX * c.h;
          c.blocksPerColumn = mcusY * c.v;
          c.samples = new Uint8Array(c.blocksPerLine * c.blocksPerColumn * 64);
        }
        break;
      }
      case 0xc4: {
        let p = 0;
        while (p < segment.length) {
          const info = segment[p];
          const counts = segment.subarray(p + 1, p + 17);
          const total = counts.reduce((a, b) => a + b, 0);
          if (counts.length < 16 || p + 17 + total > segment.length) corrupt('bad Huffman table');
          const table = buildHuffman(counts, segment.slice(p + 17, p + 17 + total));
          (info >> 4 ? acTables : dcTables)[info & 3] = table;
          p += 17 + total;
        }
        break;
      }
      case 0xdb: {
        let p = 0;
        while (p < segment.length) {
          const wide = segment[p] >> 4;
          const size = wide ? 128 : 64;
          if (p + 1 + size > segment.length) corrupt('bad quantization table');
          const table = new Uint16Array(64);
          for (let i = 0; i < 64; i++) {
            table[i] = wide
              ? (segment[p + 1 + i * 2] << 8) | segment[p + 2 + i * 2]
              : segment[p + 1 + i];
          }
          quantTables[segment[p] & 3] = table;
          p += 1 + size;
        }
        break;
      }
      case 0xdd:
        restartInterval = u16(pos + 2);
        break;
      case 0xee:
        if (
          segment[0] === 0x41 &&
          segment[1] === 0x64 &&
          segment[2] === 0x6f &&
          segment[3] === 0x62
        ) {
          adobeTransform = segment[11];
        }
        break;
      case 0xda:
        pos = decodeScan(
          bytes,
          segment,
          end,
          components,
          quantTables,
          dcTables,
          acTables,
          restartInterval,
          hMax,
          vMax,
          width,
          height,
        );
        continue;
      default:
        if (UNSUPPORTED_FRAMES.has(marker)) {
          fail(
            'UNSUPPORTED',
            `JPEG frame type 0x${marker.toString(16)} (progressive, lossless, arithmetic or hierarchical) is not supported`,
          );
        }
    }
    pos = end;
  }
  if (components.length === 0) corrupt('no frame header');
  return output(components, width, height, hMax, vMax, adobeTransform);
}

function decodeScan(
  bytes: Uint8Array,
  segment: Uint8Array,
  dataStart: number,
  components: Component[],
  quantTables: Uint16Array[],
  dcTables: Huffman[],
  acTables: Huffman[],
  restartInterval: number,
  hMax: number,
  vMax: number,
  width: number,
  height: number,
): number {
  if (components.length === 0) corrupt('scan before the frame header');
  const count = segment[0];
  const scan: Component[] = [];
  for (let i = 0; i < count; i++) {
    const component = components.find((c) => c.id === segment[1 + i * 2]);
    if (!component) corrupt('scan names an unknown component');
    component.dcTable = dcTables[segment[2 + i * 2] >> 4];
    component.acTable = acTables[segment[2 + i * 2] & 15];
    if (!component.dcTable || !component.acTable) corrupt('scan uses a missing Huffman table');
    if (!quantTables[component.quant]) corrupt('component uses a missing quantization table');
    component.prediction = 0;
    scan.push(component);
  }
  const reader = new BitReader(bytes, dataStart);
  const coefficients = new Float64Array(64);
  const block = (c: Component, row: number, col: number): void => {
    decodeBlock(reader, c, quantTables[c.quant], coefficients);
    const stride = c.blocksPerLine * 8;
    inverseDct(coefficients, c.samples, row * 8 * stride + col * 8, stride);
  };

  let units: number;
  let unit: (n: number) => void;
  if (scan.length === 1) {
    // Non-interleaved: one block per unit, over the component's own block grid.
    const c = scan[0];
    const across = Math.ceil(Math.ceil((width * c.h) / hMax) / 8);
    const down = Math.ceil(Math.ceil((height * c.v) / vMax) / 8);
    units = across * down;
    unit = (n) => block(c, Math.floor(n / across), n % across);
  } else {
    const mcusX = Math.ceil(width / (8 * hMax));
    units = mcusX * Math.ceil(height / (8 * vMax));
    unit = (n) => {
      const mx = n % mcusX;
      const my = Math.floor(n / mcusX);
      for (const c of scan) {
        for (let by = 0; by < c.v; by++) {
          for (let bx = 0; bx < c.h; bx++) block(c, my * c.v + by, mx * c.h + bx);
        }
      }
    };
  }
  for (let n = 0; n < units; n++) {
    if (restartInterval && n > 0 && n % restartInterval === 0) {
      reader.restart();
      for (const c of scan) c.prediction = 0;
    }
    unit(n);
  }
  // Skip padding up to the next marker (restart markers after the last unit included).
  let pos = reader.pos;
  while (
    pos < bytes.length &&
    !(bytes[pos] === 0xff && bytes[pos + 1] !== 0 && (bytes[pos + 1] & 0xf8) !== 0xd0)
  )
    pos++;
  return pos;
}

const clamp = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

function output(
  components: Component[],
  width: number,
  height: number,
  hMax: number,
  vMax: number,
  adobeTransform: number | undefined,
): JpegSamples {
  const n = components.length;
  const data = new Uint8Array(width * height * n);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let i = 0; i < n; i++) {
        const c = components[i];
        const sx = Math.floor((x * c.h) / hMax);
        const sy = Math.floor((y * c.v) / vMax);
        data[(y * width + x) * n + i] = c.samples[sy * c.blocksPerLine * 8 + sx];
      }
    }
  }
  // Like libjpeg: three components are YCbCr unless an Adobe marker says otherwise; four are
  // stored as-is unless an Adobe marker says YCCK.
  const transform = n >= 3 && (adobeTransform === undefined ? n === 3 : adobeTransform !== 0);
  if (transform) {
    for (let p = 0; p < data.length; p += n) {
      const Y = data[p];
      const cb = data[p + 1] - 128;
      const cr = data[p + 2] - 128;
      data[p] = clamp(Y + 1.402 * cr);
      data[p + 1] = clamp(Y - 0.344136 * cb - 0.714136 * cr);
      data[p + 2] = clamp(Y + 1.772 * cb);
    }
  }
  return { width, height, components: n, data };
}
