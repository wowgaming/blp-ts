/**
 * Writes the example files in samples/ with this package: the AzerothCore logo as BLP in each
 * version and encoding, with every mip level, plus the PNG each BLP decodes to.
 *
 *   npm run samples -- --logo /path/to/Keira3/apps/keira/src/favicon.512x512.png
 *
 * --logo is only needed to recreate samples/azerothcore-logo.png; without it the committed PNG is
 * the source.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  decodeBlp,
  decodePng,
  encodeBlp,
  encodePng,
  type EncodeOptions,
  type RgbaImage,
} from '../src/index.js';
import { downsample } from '../src/mipmaps.js';

const dir = join(import.meta.dirname, '..', 'samples');
const { values } = parseArgs({ options: { logo: { type: 'string' } } });

if (values.logo) {
  // The 512×512 logo halved once, with the package's own mip filter.
  const logo = downsample(decodePng(new Uint8Array(readFileSync(values.logo))));
  writeFileSync(join(dir, 'azerothcore-logo.png'), encodePng(logo));
}
const opaque = decodePng(new Uint8Array(readFileSync(join(dir, 'azerothcore-logo.png'))));

// The logo on a transparent background: the dark backdrop (brightest channel at most ~60) fades
// out, the red chevron and the grey diamond (89 and up) stay opaque.
const transparent: RgbaImage = { ...opaque, data: new Uint8Array(opaque.data) };
for (let i = 0; i < transparent.data.length; i += 4) {
  const max = Math.max(opaque.data[i]!, opaque.data[i + 1]!, opaque.data[i + 2]!);
  transparent.data[i + 3] = Math.round(255 * Math.min(1, Math.max(0, (max - 62) / 23)));
}
writeFileSync(join(dir, 'azerothcore-logo-alpha.png'), encodePng(transparent));

const samples: [string, RgbaImage, EncodeOptions][] = [
  ['blp2-palette', opaque, { encoding: 'palette' }],
  ['blp2-palette-alpha', transparent, { encoding: 'palette' }],
  ['blp2-dxt1', opaque, { encoding: 'dxt1' }],
  ['blp2-dxt1-alpha', transparent, { encoding: 'dxt1' }],
  ['blp2-dxt3-alpha', transparent, { encoding: 'dxt3' }],
  ['blp2-dxt5-alpha', transparent, { encoding: 'dxt5' }],
  ['blp2-bgra-alpha', transparent, { encoding: 'bgra' }],
  ['blp1-palette', opaque, { version: 1, encoding: 'palette' }],
  ['blp1-jpeg', opaque, { version: 1, encoding: 'jpeg' }],
  ['blp1-jpeg-alpha', transparent, { version: 1, encoding: 'jpeg' }],
  ['blp0-palette', opaque, { version: 0, encoding: 'palette' }],
  ['blp0-jpeg-alpha', transparent, { version: 0, encoding: 'jpeg' }],
];
for (const [name, image, options] of samples) {
  // BLP0 keeps every mip level in an external .b00, .b01… file next to the .blp.
  let blp: Uint8Array;
  let externalMips: Uint8Array[] | undefined;
  if (options.version === 0) {
    ({ blp, externalMips } = encodeBlp(image, { ...options, version: 0 }));
    externalMips.forEach((mip, level) =>
      writeFileSync(join(dir, `${name}.b${String(level).padStart(2, '0')}`), mip),
    );
  } else {
    blp = encodeBlp(image, { ...options, version: options.version ?? 2 });
  }
  writeFileSync(join(dir, `${name}.blp`), blp);
  const decoded = decodeBlp(blp, externalMips ? { externalMips } : {});
  writeFileSync(join(dir, `${name}.png`), encodePng(decoded.mipmaps[0]!));
  const bytes = blp.length + (externalMips ?? []).reduce((sum, mip) => sum + mip.length, 0);
  console.log(
    `${name}.blp`,
    decoded.encoding,
    `alpha ${decoded.alphaBits}`,
    `${decoded.mipCount} mips`,
    `${bytes} bytes`,
  );
}
