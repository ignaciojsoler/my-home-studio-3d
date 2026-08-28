# Home Studio 3D

Visor web del home studio isométrico modelado en Blender, corriendo en tiempo real
sobre Three.js. La habitación se puede orbitar y alternar entre la iluminación de
tarde y la de noche.

## Correr el proyecto

```bash
npm install
npm run dev
```

## Del .blend a la web

El modelo se exporta desde Blender como **glTF Binary (.glb)** con *+Y Up*,
modificadores aplicados y compresión Draco. Ese export crudo pesa unos 68 MB,
casi todo en tres texturas de 4K: dos son mapas de displacement de 16 bits que
Blender termina enchufando como *base color*, y en la web no aportan detalle a
esa resolución.

`scripts/optimize-model.mjs` los normaliza a sRGB de 8 bits, los reescala a 1K y
los pasa a WebP, y después deduplica geometría y vuelve a comprimir con Draco:

```bash
npm run optimize -- "ruta/al/export.glb" public/models/home-studio.glb
```

Resultado: **68 MB → ~620 KB**, con 14k triángulos.

## Qué se recrea del lado de Three.js

glTF transporta geometría, jerarquía, UVs y materiales PBR, pero no la
iluminación de Cycles. Todo lo que sigue se reconstruye en `src/main.js`:

- **Cámara ortográfica**, que es lo que conserva la proyección isométrica del
  render. Las paredes del modelo están en `+X` (la de la ventana) y en `-Z` (la
  del escritorio), así que la vista arranca en la esquina abierta `(-X, +Z)`.
- **Luces.** La ventana es una malla sobre un muro macizo, sin hueco: una luz
  puesta afuera queda tapada por la pared. La llave entra por la esquina abierta,
  alta y cálida, más un relleno frío y una hemisférica de ambiente. La lámpara de
  escritorio es una `PointLight` ubicada a partir de la malla `Luz_lampara`.
- **Entorno.** `RoomEnvironment` aporta el especular de metales y plásticos, pero
  a intensidad plena ilumina todo por igual y aplana la escena — va a `0.28` vía
  `scene.environmentIntensity`.
- **Mallas auxiliares apagadas.** `Bg_dia`, `Bg_noche` y `Luz_cubo` solo
  funcionan desde la cámara fija de Blender; al orbitar quedan atravesando la
  escena.

## Deploy

```bash
npm run build
```

El build sale con rutas relativas, así que `dist/` se puede publicar tal cual en
GitHub Pages o cualquier hosting estático.
