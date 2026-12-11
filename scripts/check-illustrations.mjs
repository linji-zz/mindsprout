// Build-time integrity check; uses Node only, so production needs no image tools.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(readFileSync(path.join(root, 'src/assets/illustrations/manifest.json'), 'utf8'));
const hash = buffer => createHash('sha256').update(buffer).digest('hex');
const originals = ['public/illustrations/chapters', 'public/assistant'].flatMap(folder =>
  readdirSync(path.join(root, folder)).filter(name => name.endsWith('.png')).map(name => `${folder}/${name}`));
assert.deepEqual(manifest.images.map(image => image.source).sort(), originals.sort(), 'Image inventory changed; run npm run prepare:illustrations');
for (const image of manifest.images) {
  assert.equal(hash(readFileSync(path.join(root, image.source))), image.sha256, `${image.source} changed; run npm run prepare:illustrations`);
  for (const variant of image.variants) {
    const bytes = readFileSync(path.join(root, variant.path));
    assert.equal(hash(bytes), variant.sha256, `Generated asset changed: ${variant.path}`);
    assert.equal(bytes.length, variant.bytes);
  }
}
console.log(`Verified originals and responsive WebP variants for ${manifest.images.length} illustrations`);
