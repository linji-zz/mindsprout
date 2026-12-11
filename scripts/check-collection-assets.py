"""Validate generated collection assets and create contact sheets for visual review."""
import hashlib
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parents[1]
manifest = json.loads((root / "docs/brand/collection-expansion-prompts.json").read_text(encoding="utf-8"))
output = root / "artifacts/collection-assets/acceptance"
output.mkdir(parents=True, exist_ok=True)
font_path = Path("C:/Windows/Fonts/msyh.ttc")
font = ImageFont.truetype(str(font_path), 16) if font_path.exists() else ImageFont.load_default()
report = []
hashes = set()
for asset in manifest["assets"]:
    original_path = root / asset["path"]
    web_path = root / "public/collections" / (asset["id"] + ".webp")
    assert original_path.exists(), f"Missing original: {asset['id']}"
    assert web_path.exists(), f"Missing WebP: {asset['id']}"
    digest = hashlib.sha256(web_path.read_bytes()).hexdigest()
    assert digest not in hashes, f"Reused artwork: {asset['id']}"
    hashes.add(digest)
    dimensions = {}
    for label, path in [("original", original_path), ("web", web_path)]:
        with Image.open(path) as image:
            assert "A" in image.getbands(), f"No alpha channel: {path.name}"
            alpha = image.getchannel("A")
            low, high = alpha.getextrema()
            assert low == 0 and high > 0, f"No transparent background or empty image: {path.name}"
            assert alpha.getbbox(), f"Empty artwork: {path.name}"
            assert image.width > 0 and image.height > 0
            if label == "web":
                limit = 640 if asset["slot"] == "background" else 384
                assert max(image.size) <= limit, f"Unoptimized asset: {path.name}"
            dimensions[label] = list(image.size)
    report.append({"id": asset["id"], "alpha": True, "sha256": digest, "bytes": web_path.stat().st_size, **dimensions})

for theme in manifest["themes"]:
    assets = [asset for asset in manifest["assets"] if asset["theme"] == theme["id"]]
    sheet = Image.new("RGB", (1100, 540), "#f5f3ed")
    draw = ImageDraw.Draw(sheet)
    draw.text((22, 12), theme["name"], fill="#334735", font=font)
    for index, asset in enumerate(assets):
        x, y = (index % 5) * 220, (index // 5) * 245 + 45
        with Image.open(root / "public/collections" / (asset["id"] + ".webp")) as original:
            art = original.convert("RGBA")
            art.thumbnail((194, 188), Image.Resampling.LANCZOS)
            sheet.paste(art, (x + (220 - art.width) // 2, y + (188 - art.height) // 2), art)
        draw.text((x + 18, y + 196), asset["name"], fill="#334735", font=font)
    sheet.save(output / (theme["id"] + "-contact-sheet.jpg"), quality=92)

result = {"generated": len(report), "unique_artworks": len(hashes), "transparent": len(report), "web_bytes": sum(asset["bytes"] for asset in report), "assets": report}
(output / "asset-report.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps({key: value for key, value in result.items() if key != "assets"}, ensure_ascii=False))
