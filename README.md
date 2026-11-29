# blp-ts

Read and write Blizzard BLP textures (BLP0, BLP1 and BLP2) in TypeScript, and convert them to and
from PNG and JPEG.

- Every version and encoding: BLP0 and BLP1 (Warcraft III) and BLP2 (World of Warcraft, all
  client versions), as palette, DXT1/3/5, BGRA or JPEG.
- Pure TypeScript with a synchronous `Uint8Array` API. No canvas, DOM or Node built-ins, so the
  same code runs in Node 20+, browsers, workers and Electron.
- Checked against the full World of Warcraft 3.3.5 client (106,863 textures, every mip level):
  the decoded pixels match [`@wowserhq/format`](https://github.com/wowserhq/format) exactly on
  every level that library can decode.
- Ships ESM, CommonJS and type declarations. Two small dependencies:
  [`fast-png`](https://github.com/image-js/fast-png) and
  [`jpeg-js`](https://github.com/jpeg-js/jpeg-js) (only its decoder).

## Install

```sh
npm install @helias32/blp-ts
```

## Usage

### BLP to PNG

```ts
import { blpToPng, readBlpInfo } from '@helias32/blp-ts';

const info = readBlpInfo(blpBytes); // header only, cheap
// { version: 2, encoding: 'dxt5', alphaBits: 8, width: 256, height: 256, mipCount: 9 }

const png = blpToPng(blpBytes); // full-size image
const smallPng = blpToPng(blpBytes, { mipLevel: 2 }); // or any mip level
```

### PNG or JPEG to BLP

```ts
import { imageToBlp, isPowerOfTwo, decodePng } from '@helias32/blp-ts';

// Defaults: BLP2, DXT5 when the image has alpha and DXT1 when it is opaque, full mip chain.
const blp = imageToBlp(pngBytes, 'image/png');

// Palette, the format of most interface textures in the 3.3.5 client.
const iconBlp = imageToBlp(pngBytes, 'image/png', { encoding: 'palette' });

const { width, height } = decodePng(pngBytes);
if (!isPowerOfTwo(width, height)) console.warn('The game expects power-of-two textures');
```

### Working with pixels

```ts
import { decodeBlp, encodeBlp } from '@helias32/blp-ts';

const image = decodeBlp(blpBytes); // every mip level, as RGBA
const { width, height, data } = image.mipmaps[0]; // data: Uint8Array, 4 bytes per pixel

const blp = encodeBlp(
  { width, height, data },
  { version: 2, encoding: 'dxt1', alphaBits: 'auto', mipmaps: true, dxtQuality: 'high' },
);
```

### Batch conversion in Node

```ts
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { blpToPng } from '@helias32/blp-ts';

const dir = 'Interface/Icons';
for (const name of await readdir(dir)) {
  if (!name.toLowerCase().endsWith('.blp')) continue;
  const png = blpToPng(await readFile(join(dir, name)));
  await writeFile(join(dir, name.replace(/\.blp$/i, '.png')), png);
}
```

A Node `Buffer` is a `Uint8Array`, so it can be passed directly.

### In the browser

```ts
import { blpToPng } from '@helias32/blp-ts';

const file = input.files[0];
const png = blpToPng(new Uint8Array(await file.arrayBuffer()));
img.src = URL.createObjectURL(new Blob([png], { type: 'image/png' }));
```

## Formats

| Version | Game              | Read                                  | Write                           |
| ------- | ----------------- | ------------------------------------- | ------------------------------- |
| BLP0    | Warcraft III beta | palette, JPEG                         | palette, JPEG                   |
| BLP1    | Warcraft III      | palette, JPEG                         | palette, JPEG                   |
| BLP2    | World of Warcraft | palette, DXT1, DXT3, DXT5, BGRA, JPEG | palette, DXT1, DXT3, DXT5, BGRA |

BLP2 JPEG files can be read but not written, since no World of Warcraft client is known to load
them. BLP3 does not exist. Any other combination throws an `UNSUPPORTED` error.

Encoding details:

- **Palette** builds a 256-colour palette with median cut and a k-means pass. Images with at most
  256 colours are stored exactly. `dither: true` turns on Floyd–Steinberg dithering. Alpha is
  stored separately at 0, 1, 4 or 8 bits.
- **DXT** follows [stb_dxt](https://github.com/nothings/stb): `dxtQuality: 'fast'` (default) or
  `'high'`. DXT1 supports 1-bit alpha (pixels below 128 become transparent).
- **JPEG** (BLP0/BLP1) is written like Warcraft III writes it: four components (B, G, R, A) with
  no colour transform, the shared tables in the file header, and one JPEG per mip level.
  `jpegQuality` is 1–100 (default 90).
- **`alphaBits: 'auto'`** (default) picks 0 when the image is opaque, 1 when every alpha value is
  0 or 255, and 8 otherwise. DXT3 and DXT5 always declare 8.

### Non-power-of-two sizes

Images are encoded at their own size. Each mip level halves each side (minimum 1) down to 1×1, and
DXT pads the edge blocks. The game clients expect power-of-two textures, so use `isPowerOfTwo`
to warn your users.

### BLP0 external mip levels

BLP0 keeps every mip level in a separate file next to the main one: `name.b00` to `name.b15`.

```ts
const { blp, externalMips } = encodeBlp(image, { version: 0 });
// write blp to name.blp and externalMips[i] to name.b0i / name.b1i

const decoded = decodeBlp(blpBytes, { externalMips: [b00, b01, b02] });
```

## API

| Function                                                             | Description                                                                       |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `readBlpInfo(bytes)`                                                 | Header fields: `version`, `encoding`, `alphaBits`, `width`, `height`, `mipCount`. |
| `decodeBlp(bytes, { mipLevel?, externalMips? })`                     | Decodes every level (or one) to RGBA.                                             |
| `encodeBlp(image, options?)`                                         | Encodes RGBA to BLP. Returns `{ blp, externalMips }` for version 0.               |
| `blpToPng(bytes, options?)`                                          | One BLP level to PNG.                                                             |
| `blpToJpeg(bytes, { quality?, background?, ... })`                   | One BLP level to JPEG; alpha is composited onto `background` (default black).     |
| `imageToBlp(bytes, mime, options?)`                                  | PNG (`image/png`) or JPEG (`image/jpeg`) to BLP.                                  |
| `decodePng(bytes)` / `encodePng(image)`                              | PNG of any bit depth and colour type to RGBA, and back.                           |
| `decodeJpeg(bytes)` / `encodeJpeg(image, { quality?, background? })` | JPEG to RGBA, and back.                                                           |
| `isPowerOfTwo(width, height)`                                        | Whether both sides are powers of two.                                             |

Images are `{ width, height, data }` with `data` a `Uint8Array` of straight (not premultiplied)
RGBA, 4 bytes per pixel, rows top to bottom.

### Errors

Every failure throws a `BlpError` with a `code`. Invalid input never surfaces as a raw
`RangeError`, and sizes are checked against the data before anything is allocated.

| Code          | Meaning                                                                              |
| ------------- | ------------------------------------------------------------------------------------ |
| `BAD_MAGIC`   | Not a BLP file.                                                                      |
| `TRUNCATED`   | The file ends before a structure it declares.                                        |
| `BAD_HEADER`  | A header field holds an invalid value.                                               |
| `BAD_MIP`     | A mip level is missing, out of bounds or too small for its pixels.                   |
| `MISSING_MIP` | A BLP0 external mip file was not passed in `externalMips`.                           |
| `TOO_LARGE`   | The image is larger than 65535 pixels on a side.                                     |
| `UNSUPPORTED` | A valid feature this library does not handle, or an invalid version × encoding pair. |
| `BAD_INPUT`   | An invalid argument.                                                                 |
| `BAD_IMAGE`   | A PNG or JPEG could not be decoded or encoded.                                       |

## Samples

[`samples/`](samples/) has the AzerothCore logo as BLP in every version and encoding, each with
the PNG it decodes to. Use them to try the library or to test another BLP reader.

## Development

```sh
npm ci
npm run lint && npm run typecheck && npm run test:coverage && npm run build && npm run smoke
```

Tests need 100% coverage. Committed tests use synthetic data only. To check against a real
client, run `npm run fixtures:local -- --root <client Data folder>` (the copied textures are
gitignored) and `npm run corpus -- --root <client Data folder> --every 40`.

## Credits

- Format documentation: [wowdev.wiki BLP](https://wowdev.wiki/BLP).
- DXT encoding follows [stb_dxt](https://github.com/nothings/stb) by Fabian Giesen.
- The JPEG encoder is a port of the [jpeg-js](https://github.com/jpeg-js/jpeg-js) encoder. See
  [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## License

MIT. The files in `samples/` are not covered, see [samples/README.md](samples/README.md).
