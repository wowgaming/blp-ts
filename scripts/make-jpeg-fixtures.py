"""Writes the synthetic JPEG test fixtures in test/fixtures/jpeg/ with Pillow.

They cover decoder features the library's own encoder never writes: chroma subsampling,
restart markers, 16-bit quantization tables, greyscale, and a progressive file that must be
rejected. Run: python3 scripts/make-jpeg-fixtures.py
"""
import math
from pathlib import Path

from PIL import Image

out = Path(__file__).resolve().parent.parent / "test" / "fixtures" / "jpeg"
out.mkdir(parents=True, exist_ok=True)

w, h = 37, 21
source = Image.new("RGB", (w, h))
for y in range(h):
    for x in range(w):
        d = math.hypot(x - w / 2, y - h / 2) / w
        source.putpixel((x, y), (round(x / w * 255), round(y / h * 200 + 30), round(255 * (1 - d))))
source.save(out / "source.png")

source.save(out / "420.jpg", quality=92, subsampling=2)
source.save(out / "422.jpg", quality=92, subsampling=1)
source.save(out / "restart.jpg", quality=92, subsampling=0, restart_marker_blocks=1)
source.save(out / "q16.jpg", subsampling=0, qtables=[[1] + [300] * 63])
source.convert("L").save(out / "grey.jpg", quality=92)
source.save(out / "progressive.jpg", quality=92, progressive=True)
for path in sorted(out.iterdir()):
    print(path.name, path.stat().st_size)
