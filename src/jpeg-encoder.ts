/*
  Baseline JPEG encoder, a TypeScript port of the jpeg-js encoder
  (https://github.com/jpeg-js/jpeg-js, lib/encoder.js), changed to encode any number of
  planes with or without the YCbCr colour transform and to write into a Uint8Array.

  Copyright (c) 2008, Adobe Systems Incorporated
  All rights reserved.

  Redistribution and use in source and binary forms, with or without
  modification, are permitted provided that the following conditions are
  met:

  * Redistributions of source code must retain the above copyright notice,
    this list of conditions and the following disclaimer.

  * Redistributions in binary form must reproduce the above copyright
    notice, this list of conditions and the following disclaimer in the
    documentation and/or other materials provided with the distribution.

  * Neither the name of Adobe Systems Incorporated nor the names of its
    contributors may be used to endorse or promote products derived from
    this software without specific prior written permission.

  THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS
  IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
  THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
  PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR
  CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
  EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
  PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
  PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
  LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
  NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
  SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

  JPEG encoder ported to JavaScript and optimized by Andreas Ritter, www.bytestrom.eu, 11/2009.
  jpeg-js: Copyright (c) 2014, Eugene Ware. BSD-3-Clause, see THIRD_PARTY_NOTICES.md.
*/

export const ZIGZAG = [
  0, 1, 5, 6, 14, 15, 27, 28, 2, 4, 7, 13, 16, 26, 29, 42, 3, 8, 12, 17, 25, 30, 41, 43, 9, 11, 18,
  24, 31, 40, 44, 53, 10, 19, 23, 32, 39, 45, 52, 54, 20, 22, 33, 38, 46, 51, 55, 60, 21, 34, 37,
  47, 50, 56, 59, 61, 35, 36, 48, 49, 57, 58, 62, 63,
];

const LUMA_QUANT = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113,
  92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
const CHROMA_QUANT = [
  17,
  18,
  24,
  47,
  99,
  99,
  99,
  99,
  18,
  21,
  26,
  66,
  99,
  99,
  99,
  99,
  24,
  26,
  56,
  99,
  99,
  99,
  99,
  99,
  47,
  66,
  ...new Array<number>(38).fill(99),
];

interface HuffmanSpec {
  counts: number[];
  values: number[];
}

const DC_LUMA: HuffmanSpec = {
  counts: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0],
  values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};
const DC_CHROMA: HuffmanSpec = {
  counts: [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0],
  values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};
const AC_LUMA: HuffmanSpec = {
  counts: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d],
  values: [
    0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
    0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
    0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
    0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
    0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
    0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
    0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
    0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
    0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
    0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
    0xf9, 0xfa,
  ],
};
const AC_CHROMA: HuffmanSpec = {
  counts: [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77],
  values: [
    0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71,
    0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
    0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
    0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
    0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
    0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
    0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
    0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
    0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
    0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
    0xf9, 0xfa,
  ],
};

/** Huffman code table: `codes[symbol]` and `lengths[symbol]`. */
interface HuffmanTable {
  codes: Uint16Array;
  lengths: Uint8Array;
}

function buildHuffman({ counts, values }: HuffmanSpec): HuffmanTable {
  const codes = new Uint16Array(256);
  const lengths = new Uint8Array(256);
  let code = 0;
  let k = 0;
  for (let length = 1; length <= 16; length++) {
    for (let j = 0; j < counts[length - 1]; j++) {
      codes[values[k]] = code;
      lengths[values[k]] = length;
      k++;
      code++;
    }
    code *= 2;
  }
  return { codes, lengths };
}

const HUFFMAN = [
  { dc: buildHuffman(DC_LUMA), ac: buildHuffman(AC_LUMA), dcSpec: DC_LUMA, acSpec: AC_LUMA },
  {
    dc: buildHuffman(DC_CHROMA),
    ac: buildHuffman(AC_CHROMA),
    dcSpec: DC_CHROMA,
    acSpec: AC_CHROMA,
  },
];

const AAN_SCALE = [
  1.0, 1.387039845, 1.306562965, 1.175875602, 1.0, 0.785694958, 0.5411961, 0.275899379,
];

/** Quantization table (zigzag order) for a quality of 1–100, as the IJG library scales it. */
function quantTable(base: number[], quality: number): Uint8Array {
  const scale = quality < 50 ? Math.floor(5000 / quality) : Math.floor(200 - quality * 2);
  const table = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    table[ZIGZAG[i]] = Math.min(255, Math.max(1, Math.floor((base[i] * scale + 50) / 100)));
  }
  return table;
}

/** Divisors for the AAN forward DCT output (natural order). */
function dctDivisors(table: Uint8Array): Float64Array {
  const out = new Float64Array(64);
  for (let row = 0, k = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++, k++) {
      out[k] = 1 / (table[ZIGZAG[k]] * AAN_SCALE[row] * AAN_SCALE[col] * 8);
    }
  }
  return out;
}

class ByteWriter {
  private buffer = new Uint8Array(4096);
  length = 0;
  private bitBuffer = 0;
  private bitCount = 0;

  byte(value: number): void {
    if (this.length === this.buffer.length) {
      const grown = new Uint8Array(this.buffer.length * 2);
      grown.set(this.buffer);
      this.buffer = grown;
    }
    this.buffer[this.length++] = value;
  }

  word(value: number): void {
    this.byte((value >> 8) & 0xff);
    this.byte(value & 0xff);
  }

  bytes(values: ArrayLike<number>): void {
    for (let i = 0; i < values.length; i++) this.byte(values[i]);
  }

  bits(value: number, count: number): void {
    for (let i = count - 1; i >= 0; i--) {
      this.bitBuffer = (this.bitBuffer << 1) | ((value >> i) & 1);
      if (++this.bitCount === 8) {
        this.byte(this.bitBuffer);
        // Byte stuffing: a 0xFF data byte is followed by 0x00.
        if (this.bitBuffer === 0xff) this.byte(0);
        this.bitBuffer = 0;
        this.bitCount = 0;
      }
    }
  }

  /** Pads the last byte with 1 bits, as the JPEG standard requires. */
  flushBits(): void {
    if (this.bitCount > 0) this.bits(0xff, 8 - this.bitCount);
  }

  result(): Uint8Array {
    return this.buffer.slice(0, this.length);
  }
}

/** Forward AAN DCT of 64 level-shifted samples, then quantization (natural order output). */
function forwardDct(data: Float64Array, divisors: Float64Array, out: Int32Array): void {
  for (let pass = 0; pass < 2; pass++) {
    const step = pass === 0 ? 1 : 8;
    const stride = pass === 0 ? 8 : 1;
    for (let i = 0; i < 8; i++) {
      const o = i * stride;
      const d0 = data[o];
      const d1 = data[o + step];
      const d2 = data[o + 2 * step];
      const d3 = data[o + 3 * step];
      const d4 = data[o + 4 * step];
      const d5 = data[o + 5 * step];
      const d6 = data[o + 6 * step];
      const d7 = data[o + 7 * step];
      const tmp0 = d0 + d7;
      const tmp7 = d0 - d7;
      const tmp1 = d1 + d6;
      const tmp6 = d1 - d6;
      const tmp2 = d2 + d5;
      const tmp5 = d2 - d5;
      const tmp3 = d3 + d4;
      const tmp4 = d3 - d4;
      let tmp10 = tmp0 + tmp3;
      const tmp13 = tmp0 - tmp3;
      let tmp11 = tmp1 + tmp2;
      let tmp12 = tmp1 - tmp2;
      data[o] = tmp10 + tmp11;
      data[o + 4 * step] = tmp10 - tmp11;
      const z1 = (tmp12 + tmp13) * 0.707106781;
      data[o + 2 * step] = tmp13 + z1;
      data[o + 6 * step] = tmp13 - z1;
      tmp10 = tmp4 + tmp5;
      tmp11 = tmp5 + tmp6;
      tmp12 = tmp6 + tmp7;
      const z5 = (tmp10 - tmp12) * 0.382683433;
      const z2 = 0.5411961 * tmp10 + z5;
      const z4 = 1.306562965 * tmp12 + z5;
      const z3 = tmp11 * 0.707106781;
      const z11 = tmp7 + z3;
      const z13 = tmp7 - z3;
      data[o + 5 * step] = z13 + z2;
      data[o + 3 * step] = z13 - z2;
      data[o + step] = z11 + z4;
      data[o + 7 * step] = z11 - z4;
    }
  }
  for (let i = 0; i < 64; i++) {
    const v = data[i] * divisors[i];
    out[i] = v > 0 ? (v + 0.5) | 0 : (v - 0.5) | 0;
  }
}

/** Number of bits needed for the magnitude of `v` (the JPEG "category"). */
function category(v: number): number {
  let a = v < 0 ? -v : v;
  let bits = 0;
  while (a) {
    bits++;
    a >>= 1;
  }
  return bits;
}

function writeValue(writer: ByteWriter, v: number, bits: number): void {
  writer.bits(v < 0 ? v + (1 << bits) - 1 : v, bits);
}

const zz = new Int32Array(64);

function encodeBlock(
  writer: ByteWriter,
  coefficients: Int32Array,
  previousDc: number,
  table: (typeof HUFFMAN)[number],
): number {
  for (let i = 0; i < 64; i++) zz[ZIGZAG[i]] = coefficients[i];
  const diff = zz[0] - previousDc;
  const dcBits = category(diff);
  writer.bits(table.dc.codes[dcBits], table.dc.lengths[dcBits]);
  writeValue(writer, diff, dcBits);

  let last = 63;
  while (last > 0 && zz[last] === 0) last--;
  let run = 0;
  for (let i = 1; i <= last; i++) {
    if (zz[i] === 0) {
      run++;
      continue;
    }
    while (run >= 16) {
      writer.bits(table.ac.codes[0xf0], table.ac.lengths[0xf0]);
      run -= 16;
    }
    const bits = category(zz[i]);
    const symbol = (run << 4) | bits;
    writer.bits(table.ac.codes[symbol], table.ac.lengths[symbol]);
    writeValue(writer, zz[i], bits);
    run = 0;
  }
  if (last !== 63) writer.bits(table.ac.codes[0], table.ac.lengths[0]);
  return zz[0];
}

export interface JpegPlanesInput {
  width: number;
  height: number;
  /** One 8-bit plane per component, `width × height` samples each. */
  planes: Uint8Array[];
  /** Per component: true to use the chrominance quantization and Huffman tables. */
  chroma: boolean[];
  quality: number;
  /** Write a JFIF APP0 segment (standard YCbCr files). */
  jfif: boolean;
}

/**
 * Encodes planes as a baseline JPEG with no subsampling. The tables are written before the
 * frame header, so streams of different sizes share their leading bytes (the BLP JPEG header).
 */
export function encodeJpegPlanes({
  width,
  height,
  planes,
  chroma,
  quality,
  jfif,
}: JpegPlanesInput): Uint8Array {
  const writer = new ByteWriter();
  const usesChroma = chroma.includes(true);
  const tables = [quantTable(LUMA_QUANT, quality), quantTable(CHROMA_QUANT, quality)];
  const divisors = tables.map(dctDivisors);
  const tableCount = usesChroma ? 2 : 1;

  writer.word(0xffd8);
  if (jfif) {
    writer.word(0xffe0);
    writer.word(16);
    writer.bytes([0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  }
  writer.word(0xffdb);
  writer.word(2 + 65 * tableCount);
  for (let t = 0; t < tableCount; t++) {
    writer.byte(t);
    writer.bytes(tables[t]);
  }
  writer.word(0xffc4);
  const specs = HUFFMAN.slice(0, tableCount);
  writer.word(
    2 + specs.reduce((n, s) => n + 34 + s.dcSpec.values.length + s.acSpec.values.length, 0),
  );
  specs.forEach((spec, t) => {
    writer.byte(t);
    writer.bytes(spec.dcSpec.counts);
    writer.bytes(spec.dcSpec.values);
    writer.byte(0x10 | t);
    writer.bytes(spec.acSpec.counts);
    writer.bytes(spec.acSpec.values);
  });
  writer.word(0xffc0);
  writer.word(8 + 3 * planes.length);
  writer.byte(8);
  writer.word(height);
  writer.word(width);
  writer.byte(planes.length);
  planes.forEach((_, c) => writer.bytes([c + 1, 0x11, chroma[c] ? 1 : 0]));
  writer.word(0xffda);
  writer.word(6 + 2 * planes.length);
  writer.byte(planes.length);
  planes.forEach((_, c) => writer.bytes([c + 1, chroma[c] ? 0x11 : 0]));
  writer.bytes([0, 0x3f, 0]);

  const block = new Float64Array(64);
  const coefficients = new Int32Array(64);
  const dc = new Array<number>(planes.length).fill(0);
  for (let by = 0; by < height; by += 8) {
    for (let bx = 0; bx < width; bx += 8) {
      planes.forEach((plane, c) => {
        for (let i = 0; i < 64; i++) {
          // Edge blocks repeat the last row and column.
          const y = Math.min(by + (i >> 3), height - 1);
          const x = Math.min(bx + (i & 7), width - 1);
          block[i] = plane[y * width + x] - 128;
        }
        forwardDct(block, divisors[chroma[c] ? 1 : 0], coefficients);
        dc[c] = encodeBlock(writer, coefficients, dc[c], HUFFMAN[chroma[c] ? 1 : 0]);
      });
    }
  }
  writer.flushBits();
  writer.word(0xffd9);
  return writer.result();
}

/** RGB(A) → Y, Cb, Cr planes with the JFIF (BT.601 full range) transform. */
export function rgbaToYcbcr(rgba: Uint8Array, pixels: number): Uint8Array[] {
  const y = new Uint8Array(pixels);
  const cb = new Uint8Array(pixels);
  const cr = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    y[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    cb[i] = Math.min(255, Math.round(-0.168736 * r - 0.331264 * g + 0.5 * b + 128));
    cr[i] = Math.min(255, Math.round(0.5 * r - 0.418688 * g - 0.081312 * b + 128));
  }
  return [y, cb, cr];
}
