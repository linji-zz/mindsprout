"""Generate checked-in responsive WebP assets; never modify the original PNGs.

Run with Python + Pillow (WebP support). No conversion runs on the web server.
"""
from pathlib import Path
import hashlib
import json
from PIL import Image, ImageChops, features

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'src/assets/illustrations'
QUALITY = 88
GROUPS = {
    'chapters': (ROOT / 'public/illustrations/chapters', (320, 640, 960, 1254)),
    'assistant': (ROOT / 'public/assistant', (128, 256, 384)),
}


def sha(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def main():
    assert features.check('webp'), 'Pillow needs WebP support'
    report = {'quality': QUALITY, 'method': 6, 'alpha': 'lossless', 'images': []}
    for group, (folder, sizes) in GROUPS.items():
        originals = sorted(folder.glob('*.png'))
        assert originals, f'No source images in {folder}'
        target_dir = OUTPUT / group
        target_dir.mkdir(parents=True, exist_ok=True)
        for source in originals:
            before = sha(source)
            with Image.open(source) as image:
                original = image.convert('RGBA')
            record = {'source': source.relative_to(ROOT).as_posix(), 'sha256': before,
                      'bytes': source.stat().st_size, 'width': original.width,
                      'height': original.height, 'variants': []}
            for width in sizes:
                assert width <= original.width, 'Do not upscale originals'
                height = round(original.height * width / original.width)
                resized = original.resize((width, height), Image.Resampling.LANCZOS)
                target = target_dir / f'{source.stem}-{width}.webp'
                resized.save(target, 'WEBP', quality=QUALITY, method=6, exact=True)
                with Image.open(target) as decoded:
                    assert decoded.size == resized.size
                    assert ImageChops.difference(decoded.convert('RGBA').getchannel('A'), resized.getchannel('A')).getbbox() is None, 'Alpha must remain lossless'
                size = target.stat().st_size
                assert size < record['bytes'] * .3, f'Expected at least 70% reduction: {target}'
                record['variants'].append({'path': target.relative_to(ROOT).as_posix(),
                                           'width': width, 'height': height, 'bytes': size,
                                           'sha256': sha(target)})
            assert sha(source) == before, 'Original must remain unchanged'
            report['images'].append(record)
    (ROOT / 'artifacts').mkdir(exist_ok=True)
    (OUTPUT / 'manifest.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    (ROOT / 'artifacts/illustration-assets.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps({'images': len(report['images']),
                      'originalBytes': sum(r['bytes'] for r in report['images']),
                      'webpBytesAllVariants': sum(v['bytes'] for r in report['images'] for v in r['variants'])}))


if __name__ == '__main__':
    main()
