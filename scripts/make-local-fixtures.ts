/**
 * Copies a few real client BLPs into test/fixtures/local/ (gitignored: they are copyrighted game
 * assets and must never be committed) and writes the expected PNG of each, decoded with
 * @wowserhq/format as the independent reference.
 *
 *   npm run fixtures:local -- --root /path/to/client/Data [--pinta /path/to/@jsr/pinta365__blp]
 *
 * --pinta also copies two samples of the Pinta365/blp package (a Warcraft III BLP1 JPEG and a
 * BLP2 palette with 1-bit alpha), with expected PNGs from that package's own decoder.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import { BLP_IMAGE_FORMAT, Blp } from '@wowserhq/format';
import { encodePng } from '../src/index.js';

export const LOCAL_FIXTURES = [
  'interface/GLUES/LoadingBar/Loading-BarFill.blp',
  'spell/RibbonBlur1beA.blp',
  'interface/CURSOR/Attack.blp',
  'character/tauren/female/taurenfemaleskin00_03_extra.blp',
  'interface/AchievementFrame/UI-Achievement-IconFrame-Backfill.blp',
  'interface/AUCTIONFRAME/UI-AuctionPost-Background.blp',
  'interface/BUTTONS/UI-MultiCheck-Up.blp',
  'interface/LootFrame/UI-LootPanel.blp',
  'interface/PVP-Banner-Emblem-1.blp',
];

const { values } = parseArgs({ options: { root: { type: 'string' }, pinta: { type: 'string' } } });
if (!values.root) {
  console.error('Usage: npm run fixtures:local -- --root <client Data folder>');
  process.exit(2);
}
const out = join(import.meta.dirname, '..', 'test', 'fixtures', 'local');
mkdirSync(out, { recursive: true });
for (const file of LOCAL_FIXTURES) {
  const source = join(values.root, file);
  if (!existsSync(source)) {
    console.warn(`missing ${source}`);
    continue;
  }
  const target = join(out, basename(file));
  copyFileSync(source, target);
  const bytes = new Uint8Array(readFileSync(target));
  const image = new Blp().load(bytes.slice().buffer).getImage(0, BLP_IMAGE_FORMAT.IMAGE_ABGR8888);
  writeFileSync(
    target.replace(/\.blp$/, '.expected.png'),
    encodePng({ width: image.width, height: image.height, data: image.data }),
  );
  console.log(`${file} ${image.width}x${image.height}`);
}

if (values.pinta) {
  const pinta = (await import(join(values.pinta, 'mod.js'))) as {
    decodeBlpData(bytes: Uint8Array): { width: number; height: number; pixels: Uint8Array };
  };
  for (const name of ['blp1.blp', 'raw1_1bit.blp']) {
    const target = join(out, name);
    copyFileSync(join(values.pinta, 'samples', 'blp', name), target);
    const image = pinta.decodeBlpData(new Uint8Array(readFileSync(target)));
    writeFileSync(
      target.replace(/\.blp$/, '.expected.png'),
      encodePng({ width: image.width, height: image.height, data: new Uint8Array(image.pixels) }),
    );
    console.log(`${name} ${image.width}x${image.height} (Pinta365)`);
  }
}
