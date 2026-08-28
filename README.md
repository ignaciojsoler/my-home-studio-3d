# Home Studio 3D

Web viewer for an isometric home studio modeled in Blender, running in real time
on Three.js. The room can be orbited, and the lighting switches between an
afternoon and a night mood.

## Running it

```bash
npm install
npm run dev
```

## From .blend to the web

The model is exported from Blender as **glTF Binary (.glb)** with *+Y Up*,
modifiers applied and Draco compression. That raw export weighs about 70 MB,
nearly all of it three 4K textures: two are 16-bit displacement maps that Blender
ends up wiring in as *base color*, and at that resolution they add no detail on
the web.

`scripts/optimize-model.mjs` normalizes them to 8-bit sRGB, resizes them to 1K
and converts them to WebP, then dedupes the geometry and recompresses with Draco:

```bash
npm run optimize -- "path/to/export.glb" public/models/home-studio.glb
```

Result: **~70 MB → ~1.2 MB**, at 240k triangles.

## What gets rebuilt on the Three.js side

glTF carries geometry, hierarchy, UVs and PBR materials, but not the Cycles
lighting. Everything below is reconstructed in `src/main.js`:

- **Orthographic camera**, which is what preserves the render's isometric
  projection. The model's walls sit at `+X` (the window one) and `-Z` (the desk
  one), so the view opens on the open corner, `(-X, +Z)`.
- **Lights.** The window is a mesh on a solid wall, with no opening cut through
  it: a light placed outside is blocked entirely by the wall. The key comes in
  through the open corner, high and warm, alongside a cool fill and a hemisphere
  ambient. The desk lamp is a `PointLight` placed from the `Luz_lampara` mesh.
- **Environment.** `RoomEnvironment` supplies the speculars on metals and
  plastics, but at full strength it lights everything evenly and flattens the
  scene — it runs at `0.28` via `scene.environmentIntensity`.
- **Helper meshes switched off.** `Bg_dia`, `Bg_noche` and `Luz_cubo` only work
  from Blender's fixed camera; once you orbit they cut through the scene.

## Deploying

```bash
npm run build
```

The build emits relative paths, so `dist/` can be published as-is to GitHub Pages
or any static host.
