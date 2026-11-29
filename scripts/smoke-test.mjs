// Packs the library, installs the tarball in a temporary project and loads it through both
// the ESM and CJS entry points, the way a consumer would.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (args, cwd) =>
  execFileSync(npm, args, {
    cwd,
    stdio: ['ignore', 'pipe', 'inherit'],
    shell: process.platform === 'win32',
  }).toString();

const dir = mkdtempSync(join(tmpdir(), 'blp-ts-smoke-'));
try {
  const tarball = process.argv[2]
    ? resolve(process.argv[2])
    : join(dir, JSON.parse(run(['pack', '--json', '--pack-destination', dir], root))[0].filename);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'smoke', private: true }));
  run(['install', '--no-audit', '--no-fund', tarball], dir);

  const check = `
    const image = { width: 8, height: 8, data: new Uint8Array(256).map((_, i) => (i * 7) & 255) };
    const blp = lib.encodeBlp(image, { encoding: 'bgra' });
    const info = lib.readBlpInfo(blp);
    if (info.width !== 8 || info.mipCount !== 4) throw new Error('bad info ' + JSON.stringify(info));
    const back = lib.decodePng(lib.blpToPng(blp));
    if (back.data.some((v, i) => v !== image.data[i])) throw new Error('round trip mismatch');
    if (!(lib.imageToBlp(lib.encodePng(image), 'image/png', { encoding: 'palette' }) instanceof Uint8Array)) throw new Error('imageToBlp png');
    const jpg = lib.decodeJpeg(lib.blpToJpeg(blp));
    if (jpg.width !== 8 || jpg.height !== 8) throw new Error('jpeg round trip');
    console.log(FORMAT + ' ok', Object.keys(lib).length, 'exports');
  `;
  writeFileSync(
    join(dir, 'esm.mjs'),
    `import * as lib from '@helias32/blp-ts';\nconst FORMAT = 'esm';\n${check}`,
  );
  writeFileSync(
    join(dir, 'cjs.cjs'),
    `const lib = require('@helias32/blp-ts');\nconst FORMAT = 'cjs';\n${check}`,
  );
  for (const file of ['esm.mjs', 'cjs.cjs']) {
    process.stdout.write(execFileSync(process.execPath, [file], { cwd: dir }).toString());
  }
  console.log(
    'packed files:',
    readdirSync(join(dir, 'node_modules', '@helias32', 'blp-ts', 'dist')).join(', '),
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
