/**
 * Turns the raw .glb exported from Blender into a web-sized model.
 *
 * The raw export runs to ~70 MB, nearly all of it three 4K textures -- two of
 * them 16-bit displacement maps that Blender ends up wiring in as base color.
 * Sharp cannot recompress those directly at that bit depth, so we normalize them
 * to 8-bit sRGB before resizing and converting to WebP.
 *
 * Usage: node scripts/optimize-model.mjs <input.glb> <output.glb>
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, draco } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';

const MAX_TEXTURE_SIZE = 1024;

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('Usage: node scripts/optimize-model.mjs <input.glb> <output.glb>');
  process.exit(1);
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(),
  'draco3d.encoder': await draco3d.createEncoderModule(),
});

const document = await io.read(input);

for (const texture of document.getRoot().listTextures()) {
  const before = texture.getImage().byteLength;

  const pipeline = sharp(Buffer.from(texture.getImage()))
    .toColourspace('srgb')
    .resize(MAX_TEXTURE_SIZE, MAX_TEXTURE_SIZE, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 85 });

  const data = await pipeline.toBuffer();
  texture.setImage(new Uint8Array(data)).setMimeType('image/webp');
  const name = texture.getName() || '(unnamed)';
  console.log(`  ${name}: ${(before / 1048576).toFixed(1)} MB -> ${(data.length / 1024).toFixed(0)} KB`);
}

await document.transform(
  dedup(),
  prune(),
  weld(),
  draco(),
);

await io.write(output, document);
