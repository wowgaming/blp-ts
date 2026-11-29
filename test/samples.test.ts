import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeBlp, decodePng } from '../src/index.js';

const dir = join(import.meta.dirname, '..', 'samples');
const blps = readdirSync(dir).filter((f) => f.endsWith('.blp'));

describe('samples', () => {
  it('has the documented set', () => {
    expect(blps.length).toBe(12);
  });

  it.each(blps)('%s decodes to its PNG, with a full mip chain', (file) => {
    const name = file.replace(/\.blp$/, '');
    // BLP0 keeps its mip levels in name.b00 … name.b08 next to the .blp.
    const externalMips = file.startsWith('blp0-')
      ? Array.from(
          { length: 9 },
          (_, level) => new Uint8Array(readFileSync(join(dir, `${name}.b0${level}`))),
        )
      : undefined;
    const image = decodeBlp(
      new Uint8Array(readFileSync(join(dir, file))),
      externalMips ? { externalMips } : {},
    );
    const png = decodePng(new Uint8Array(readFileSync(join(dir, file.replace(/\.blp$/, '.png')))));
    expect(image.mipmaps[0]).toEqual(png);
    expect(image.mipCount).toBe(9);
  });
});
