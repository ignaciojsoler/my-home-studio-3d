/**
 * Convierte el .glb crudo exportado de Blender en un modelo liviano para web.
 *
 * El export original pesa ~68 MB, casi todo en tres texturas 4K (dos de ellas
 * mapas de displacement en 16 bits que Blender enchufa como base color).
 * Sharp no puede recomprimirlas directamente por el bit depth, asi que las
 * normalizamos a sRGB de 8 bits antes de reescalar y pasar a WebP.
 *
 * Uso: node scripts/optimize-model.mjs <entrada.glb> <salida.glb>
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, draco } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';

const MAX_TEXTURE_SIZE = 1024;

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('Uso: node scripts/optimize-model.mjs <entrada.glb> <salida.glb>');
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
  const name = texture.getName() || '(sin nombre)';
  console.log(`  ${name}: ${(before / 1048576).toFixed(1)} MB -> ${(data.length / 1024).toFixed(0)} KB`);
}

await document.transform(
  dedup(),
  prune(),
  weld(),
  draco(),
);

await io.write(output, document);
