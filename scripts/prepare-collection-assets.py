"""Optimize generated originals for the web without changing their alpha or artwork."""
from pathlib import Path
from argparse import ArgumentParser
from PIL import Image

parser = ArgumentParser(description=__doc__)
parser.add_argument("--only-missing", action="store_true", help="Resume a batch without re-encoding existing WebP assets.")
options = parser.parse_args()
root = Path(__file__).resolve().parents[1]
source = root / "artifacts" / "collection-assets" / "originals"
target = root / "public" / "collections"
target.mkdir(parents=True, exist_ok=True)
for path in sorted(source.glob("*.png")):
    destination = target / (path.stem + ".webp")
    if options.only_missing and destination.exists():
        continue
    with Image.open(path) as original:
        image = original.convert("RGBA")
        limit = 640 if path.stem.endswith("background") else 384
        image.thumbnail((limit, limit), Image.Resampling.LANCZOS)
        image.save(destination, "WEBP", quality=88, method=6)
        print(f"{destination.name}: {image.width}x{image.height}, {destination.stat().st_size} bytes")
