# Test fixtures

Every committed fixture is synthetic: no game client file is ever committed. Real client
textures for local testing go in `local/`, which is gitignored (`npm run fixtures:local`).

## jpeg/

Written by `python3 scripts/make-jpeg-fixtures.py` (Pillow 12.1.1) from a generated gradient.
They cover JPEG features the library's own encoder never writes.

| File              | What it covers                                         | sha256                                                             |
| ----------------- | ------------------------------------------------------ | ------------------------------------------------------------------ |
| `source.png`      | the lossless source image                              | `7be8febe61835ac99385d7ff16b45ff9bd23054fbfe04a72051a3aa49a245afc` |
| `420.jpg`         | 4:2:0 chroma subsampling                               | `4bad8098be799447c2c8e2b184612ad9d49be83735602f464735eb7e31c5c99b` |
| `422.jpg`         | 4:2:2 chroma subsampling                               | `a6453feb47ff06b36e6323819e05fb7229429dfec19662eddacdf9b40129ebc8` |
| `restart.jpg`     | restart markers after every MCU                        | `168e95b47f0240acfc769cb1e4fb5d3150f678cba63769cec3767590fb3a5a4b` |
| `q16.jpg`         | 16-bit quantization tables (extended sequential frame) | `4ad436e206e98e3c5bb802f6d35d5711adf937a40c33d33b7bb3539485c03805` |
| `grey.jpg`        | one component                                          | `596e1360e3d84981d51b3fc724a1216d4c8daecc9849e0af426cac3ee7d32841` |
| `progressive.jpg` | progressive frame, must be rejected                    | `0186c5a0fcaa6f35d5211bbf4cda97467b00267d83db951aaf38f763aaa7eb0f` |
