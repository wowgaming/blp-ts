/**
 * 256-colour quantizer: exact palette when the image has at most 256 colours, otherwise
 * weighted median cut over the unique colours followed by one k-means refinement pass.
 */

export const MAX_COLOURS = 256;

interface Box {
  start: number;
  end: number;
  count: number;
  /** Longest channel range and the channel it is on (0 R, 1 G, 2 B). */
  range: number;
  channel: number;
}

const channelOf = (rgb: number, channel: number): number => (rgb >> (16 - channel * 8)) & 0xff;

/**
 * Builds a palette (RGB triples) for the pixels whose alpha is at least `alphaCutoff`.
 * Returns at least one colour.
 */
export function buildPalette(rgba: Uint8Array, alphaCutoff: number): Uint8Array {
  const histogram = new Map<number, number>();
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < alphaCutoff) continue;
    const rgb = (rgba[i] << 16) | (rgba[i + 1] << 8) | rgba[i + 2];
    histogram.set(rgb, (histogram.get(rgb) ?? 0) + 1);
  }
  if (histogram.size === 0) return new Uint8Array(3);

  const colours = Uint32Array.from(histogram.keys());
  const counts = Float64Array.from(histogram.values());
  if (colours.length <= MAX_COLOURS) {
    const palette = new Uint8Array(colours.length * 3);
    colours.forEach((rgb, i) => palette.set([rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff], i * 3));
    return palette;
  }
  return refine(medianCut(colours, counts), colours, counts);
}

function makeBox(
  order: Uint32Array,
  colours: Uint32Array,
  counts: Float64Array,
  start: number,
  end: number,
): Box {
  const min = [255, 255, 255];
  const max = [0, 0, 0];
  let count = 0;
  for (let i = start; i < end; i++) {
    const rgb = colours[order[i]];
    count += counts[order[i]];
    for (let c = 0; c < 3; c++) {
      const v = channelOf(rgb, c);
      if (v < min[c]) min[c] = v;
      if (v > max[c]) max[c] = v;
    }
  }
  let channel = 0;
  for (let c = 1; c < 3; c++) if (max[c] - min[c] > max[channel] - min[channel]) channel = c;
  return { start, end, count, range: max[channel] - min[channel], channel };
}

function medianCut(colours: Uint32Array, counts: Float64Array): Uint8Array {
  const order = Uint32Array.from(colours.keys());
  const boxes = [makeBox(order, colours, counts, 0, order.length)];
  while (boxes.length < MAX_COLOURS) {
    // Split the box with the most pixels × spread; boxes of one colour have range 0.
    let best = 0;
    for (let i = 1; i < boxes.length; i++) {
      if (boxes[i].count * boxes[i].range > boxes[best].count * boxes[best].range) best = i;
    }
    const box = boxes[best];
    const { start, end, channel } = box;
    order
      .subarray(start, end)
      .sort((a, b) => channelOf(colours[a], channel) - channelOf(colours[b], channel));
    // Weighted median, keeping at least one colour on each side.
    let split = start + 1;
    let acc = counts[order[start]];
    while (split < end - 1 && acc + counts[order[split]] <= box.count / 2) {
      acc += counts[order[split]];
      split++;
    }
    boxes[best] = makeBox(order, colours, counts, start, split);
    boxes.push(makeBox(order, colours, counts, split, end));
  }

  const palette = new Uint8Array(boxes.length * 3);
  boxes.forEach((box, b) => {
    let r = 0;
    let g = 0;
    let bl = 0;
    for (let i = box.start; i < box.end; i++) {
      const rgb = colours[order[i]];
      const w = counts[order[i]];
      r += (rgb >> 16) * w;
      g += ((rgb >> 8) & 0xff) * w;
      bl += (rgb & 0xff) * w;
    }
    palette[b * 3] = Math.round(r / box.count);
    palette[b * 3 + 1] = Math.round(g / box.count);
    palette[b * 3 + 2] = Math.round(bl / box.count);
  });
  return palette;
}

/** One Lloyd (k-means) pass: move each entry to the weighted mean of the colours nearest to it. */
function refine(palette: Uint8Array, colours: Uint32Array, counts: Float64Array): Uint8Array {
  const n = palette.length / 3;
  const sums = new Float64Array(n * 4);
  const nearest = createNearest(palette);
  colours.forEach((rgb, i) => {
    const p = nearest(rgb >> 16, (rgb >> 8) & 0xff, rgb & 0xff) * 4;
    const w = counts[i];
    sums[p] += (rgb >> 16) * w;
    sums[p + 1] += ((rgb >> 8) & 0xff) * w;
    sums[p + 2] += (rgb & 0xff) * w;
    sums[p + 3] += w;
  });
  const out = new Uint8Array(palette);
  for (let p = 0; p < n; p++) {
    const w = sums[p * 4 + 3];
    if (w === 0) continue;
    out[p * 3] = Math.round(sums[p * 4] / w);
    out[p * 3 + 1] = Math.round(sums[p * 4 + 1] / w);
    out[p * 3 + 2] = Math.round(sums[p * 4 + 2] / w);
  }
  return out;
}

/** Returns a cached nearest-colour (squared RGB distance) lookup over `palette`. */
export function createNearest(palette: Uint8Array): (r: number, g: number, b: number) => number {
  const n = palette.length / 3;
  const cache = new Map<number, number>();
  return (r, g, b) => {
    const key = (r << 16) | (g << 8) | b;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    let best = 0;
    let bestDistance = Infinity;
    for (let p = 0; p < n && bestDistance > 0; p++) {
      const dr = r - palette[p * 3];
      const dg = g - palette[p * 3 + 1];
      const db = b - palette[p * 3 + 2];
      const d = dr * dr + dg * dg + db * db;
      if (d < bestDistance) {
        bestDistance = d;
        best = p;
      }
    }
    cache.set(key, best);
    return best;
  };
}

const clamp = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

/**
 * Maps every pixel to a palette index. With `dither`, Floyd–Steinberg spreads the error of
 * the pixels whose alpha is at least `alphaCutoff` to their neighbours.
 */
export function mapToPalette(
  rgba: Uint8Array,
  width: number,
  height: number,
  palette: Uint8Array,
  dither: boolean,
  alphaCutoff: number,
): Uint8Array {
  const nearest = createNearest(palette);
  const indices = new Uint8Array(width * height);
  if (!dither) {
    for (let i = 0; i < indices.length; i++) {
      indices[i] = nearest(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
    }
    return indices;
  }
  // Error rows padded by one pixel on each side.
  let current = new Float32Array((width + 2) * 3);
  let next = new Float32Array((width + 2) * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const e = (x + 1) * 3;
      const r = clamp(rgba[i * 4] + current[e]);
      const g = clamp(rgba[i * 4 + 1] + current[e + 1]);
      const b = clamp(rgba[i * 4 + 2] + current[e + 2]);
      const p = nearest(r, g, b);
      indices[i] = p;
      if (rgba[i * 4 + 3] < alphaCutoff) continue;
      const err = [r - palette[p * 3], g - palette[p * 3 + 1], b - palette[p * 3 + 2]];
      for (let c = 0; c < 3; c++) {
        current[e + 3 + c] += (err[c] * 7) / 16;
        next[e - 3 + c] += (err[c] * 3) / 16;
        next[e + c] += (err[c] * 5) / 16;
        next[e + 3 + c] += err[c] / 16;
      }
    }
    [current, next] = [next, current];
    next.fill(0);
  }
  return indices;
}
