# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0]

### Added

- Read BLP0, BLP1 and BLP2: palette (0, 1, 4 and 8-bit alpha), DXT1, DXT3, DXT5, BGRA and JPEG,
  every mip level, and BLP0 external mip files.
- Write BLP2 as palette, DXT1 (with optional 1-bit alpha), DXT3, DXT5 and BGRA, and BLP0/BLP1 as
  palette and JPEG, with a full mip chain by default.
- 256-colour palette quantizer with optional Floyd–Steinberg dithering.
- PNG and JPEG decoding and encoding, and one-call helpers: `blpToPng`, `blpToJpeg`,
  `imageToBlp`.
- `BlpError` with a `code` for every failure, and input validation before any allocation.
- Samples of every version and encoding in `samples/`.

[Unreleased]: https://github.com/wowgaming/blp-ts/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/wowgaming/blp-ts/releases/tag/v0.1.0
