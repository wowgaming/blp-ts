# Samples

The AzerothCore logo written as BLP with this package, one file per version and encoding, each
with its full mip chain (256×256 down to 1×1). Next to each `.blp` is the `.png` it decodes to,
so you can compare formats or test another BLP reader against them.

| File                     | Version | Encoding | Alpha                   |
| ------------------------ | ------- | -------- | ----------------------- |
| `blp2-palette.blp`       | BLP2    | palette  | none                    |
| `blp2-palette-alpha.blp` | BLP2    | palette  | 8-bit                   |
| `blp2-dxt1.blp`          | BLP2    | DXT1     | none                    |
| `blp2-dxt1-alpha.blp`    | BLP2    | DXT1     | 1-bit                   |
| `blp2-dxt3-alpha.blp`    | BLP2    | DXT3     | 8-bit (stored as 4-bit) |
| `blp2-dxt5-alpha.blp`    | BLP2    | DXT5     | 8-bit                   |
| `blp2-bgra-alpha.blp`    | BLP2    | BGRA     | 8-bit                   |
| `blp1-palette.blp`       | BLP1    | palette  | none                    |
| `blp1-jpeg.blp`          | BLP1    | JPEG     | none                    |
| `blp1-jpeg-alpha.blp`    | BLP1    | JPEG     | 8-bit                   |
| `blp0-palette.blp`       | BLP0    | palette  | none                    |
| `blp0-jpeg-alpha.blp`    | BLP0    | JPEG     | 8-bit                   |

BLP0 keeps its mip levels outside the `.blp`, so each BLP0 sample also has one file per level,
`.b00` (256×256) to `.b08` (1×1), with the same name.

The sources are `azerothcore-logo.png` (opaque) and `azerothcore-logo-alpha.png` (the same logo
with its dark background made transparent). Regenerate everything with:

```sh
npm run samples
```

## License

The AzerothCore logo belongs to the AzerothCore project. It comes from
[Keira3](https://github.com/azerothcore/Keira3) (`apps/keira/src/favicon.512x512.png`), which
is licensed under the GNU AGPL 3.0. The logo and these samples are not covered by this package's
MIT license, and they are not part of the npm package.
