// Real client textures, only present on machines that ran `npm run fixtures:local`.
// They are copyrighted and gitignored, so this suite skips itself in CI.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeBlp, decodePng, encodeBlp } from '../src/index.js';
import { maxChannelDiff } from './build.js';

const dir = join(import.meta.dirname, 'fixtures', 'local');
const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.blp')) : [];

describe.skipIf(files.length === 0)('local client fixtures', () => {
  it.each(files)('%s decodes like @wowserhq/format and re-encodes', (file) => {
    const image = decodeBlp(new Uint8Array(readFileSync(join(dir, file))));
    const expected = decodePng(
      new Uint8Array(readFileSync(join(dir, file.replace(/\.blp$/, '.expected.png')))),
    );
    expect(maxChannelDiff(image.mipmaps[0]!.data, expected.data)).toBeLessThanOrEqual(2);
    const again = decodeBlp(encodeBlp(image.mipmaps[0]!, { encoding: 'bgra' }));
    expect(again.mipmaps[0]!.data).toEqual(image.mipmaps[0]!.data);
  });
});
