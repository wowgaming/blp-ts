/**
 * Local-only check: decodes a sample of a BLP2 client corpus with this library and with
 * @wowserhq/format, and reports the largest per-channel difference.
 *
 *   npm run corpus -- --root /path/to/client/Data [--every 40] [--all-mips] [--roundtrip]
 *
 * --roundtrip also re-encodes each image as palette, BGRA and DXT1/3/5 BLP2 and checks that
 * @wowserhq/format decodes the result to the same pixels.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { BLP_IMAGE_FORMAT, Blp } from '@wowserhq/format';
import { decodeBlp, encodeBlp, type BlpImage } from '../src/index.js';

const { values } = parseArgs({
  options: {
    root: { type: 'string' },
    every: { type: 'string', default: '40' },
    'all-mips': { type: 'boolean', default: false },
    roundtrip: { type: 'boolean', default: false },
    tolerance: { type: 'string', default: '2' },
  },
});
if (!values.root) {
  console.error(
    'Usage: npm run corpus -- --root <client Data folder> [--every N] [--all-mips] [--roundtrip]',
  );
  process.exit(2);
}
const every = Number(values.every);
const tolerance = Number(values.tolerance);

function walk(dir: string, out: string[]): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, out);
    else if (entry.name.toLowerCase().endsWith('.blp')) out.push(path);
  }
  return out;
}

function maxDiff(a: Uint8Array, b: Uint8Array, ignoreAlpha: boolean): number {
  if (a.length !== b.length) return Infinity;
  let max = 0;
  for (let i = 0; i < a.length; i++) {
    if (ignoreAlpha && (i & 3) === 3) continue;
    const d = Math.abs(a[i]! - b[i]!);
    if (d > max) max = d;
  }
  return max;
}

/**
 * @wowserhq/format refuses DXT levels narrower than 4 pixels and computes 0-pixel sides for the
 * last levels of non-square images; those levels are skipped.
 */
function reference(bytes: Uint8Array, level: number): Uint8Array | undefined {
  const blp = new Blp().load(bytes.slice().buffer);
  try {
    const image = blp.getImage(level, BLP_IMAGE_FORMAT.IMAGE_ABGR8888);
    return image.width && image.height ? image.data : undefined;
  } catch (error) {
    if (/multiple of 4/.test((error as Error).message)) return undefined;
    throw error;
  }
}

const files = walk(values.root, []).sort();
const stats = {
  decoded: 0,
  levels: 0,
  referenceSkipped: 0,
  failures: 0,
  mismatches: 0,
  dxt1OpaqueAlphaOnlyDiffs: 0,
  roundtrips: 0,
  roundtripMismatches: 0,
  maxDiff: 0,
};
const byEncoding: Record<string, number> = {};
const problems: string[] = [];
const started = performance.now();

for (let i = 0; i < files.length; i += every) {
  const file = files[i]!;
  const bytes = new Uint8Array(readFileSync(file));
  let image: BlpImage;
  try {
    image = decodeBlp(bytes);
  } catch (error) {
    stats.failures++;
    problems.push(`FAIL ${file}: ${(error as Error).message}`);
    continue;
  }
  stats.decoded++;
  const key = `${image.encoding}/a${image.alphaBits}`;
  byEncoding[key] = (byEncoding[key] ?? 0) + 1;
  const levels = values['all-mips'] ? image.mipCount : 1;
  for (let level = 0; level < levels; level++) {
    stats.levels++;
    const ours = image.mipmaps[level]!.data;
    const ref = reference(bytes, level);
    if (!ref) {
      stats.referenceSkipped++;
      continue;
    }
    let diff = maxDiff(ours, ref, false);
    // DXT1 without declared alpha: this library keeps three-colour index 3 opaque.
    if (diff > tolerance && image.encoding === 'dxt1' && image.alphaBits === 0) {
      const rgbDiff = maxDiff(ours, ref, true);
      if (rgbDiff <= tolerance) {
        stats.dxt1OpaqueAlphaOnlyDiffs++;
        diff = rgbDiff;
      }
    }
    stats.maxDiff = Math.max(stats.maxDiff, diff);
    if (diff > tolerance) {
      stats.mismatches++;
      problems.push(`DIFF ${diff} ${file} level ${level} (${key})`);
    }
  }
  if (values.roundtrip) {
    const base = image.mipmaps[0]!;
    for (const encoding of ['palette', 'bgra', 'dxt1', 'dxt3', 'dxt5'] as const) {
      const encoded = encodeBlp(base, { encoding, mipmaps: false });
      const ours = decodeBlp(encoded).mipmaps[0]!.data;
      const ref = reference(encoded, 0);
      if (!ref) continue;
      stats.roundtrips++;
      const diff = maxDiff(ours, ref, false);
      if (diff !== 0) {
        stats.roundtripMismatches++;
        problems.push(`ROUNDTRIP ${encoding} diff ${diff} ${file}`);
      }
    }
  }
}

const seconds = ((performance.now() - started) / 1000).toFixed(1);
console.log(problems.slice(0, 50).join('\n'));
console.log({ files: files.length, every, seconds, ...stats, byEncoding });
process.exit(stats.failures + stats.mismatches + stats.roundtripMismatches > 0 ? 1 : 0);
