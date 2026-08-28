# Home Studio 3D

Web viewer for an isometric home studio modeled in Blender, running in real time
on Three.js. The room can be orbited, and the lighting switches between three
times of day: day, sunset and night.

- **Live viewer:** [my-home-studio-3d.vercel.app](https://my-home-studio-3d.vercel.app/)
- **Final Cycles renders:** [Isometric Home Studio — 3D Diorama, on Behance](https://www.behance.net/gallery/254294013/Isometric-Home-Studio-3D-Diorama)

The renders are worth opening alongside the viewer: they are the reference the
lighting below is trying to reach, and the gap between them is the gap between
path tracing and a rasterizer running at 60fps.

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
- **Three moods** — day, sunset and night — defined in the `MOODS` table. Each
  one sets the backdrop color, the key's angle and warmth, a rim light along the
  outside of the walls, and how strongly the practicals burn. Switching eases
  between them rather than snapping.
- **Key light through the window.** The walls receive shadows but never cast
  them: there is no opening cut through the window, so a casting wall would block
  any light aimed in from outside and leave the room black. With casting off, the
  key rakes in from `+X` the way it does in the render — lighting the desk wall
  while the window wall itself falls into shadow. Lowering the key at sunset is
  what stretches the chair's shadow across the rug.
- **Practicals.** The desk lamp and the globe lamp are point lights placed from
  the `Luz_lampara` and `Foco` meshes. The monitor, the two bulbs and the LED
  strip under the desk are emissive materials driven per mood, so at night the
  room is lit mostly by its own fixtures.
- **Environment.** `RoomEnvironment` supplies the speculars on metals and
  plastics, but at full strength it lights everything evenly and flattens the
  scene — it stays low, and drops further after dark.
- **Tone mapping.** Khronos PBR Neutral. ACES and AgX both desaturate hard here:
  the cream walls go gray and the guitar loses its red.
- **Helper meshes switched off.** `Bg_dia`, `Bg_noche` and `Luz_cubo` only work
  from Blender's fixed camera; once you orbit they cut through the scene.

### Keeping it cheap

Nothing in the room moves, and shadow maps do not depend on the camera, so they
are only redrawn while a mood change is easing the lights
(`renderer.shadowMap.autoUpdate = false`). The desk lamp also stops casting when
it is off, which skips the six cube-face passes a shadowed point light costs.

Together that takes a settled frame from 743 draw calls and 1.08M triangles down
to 225 and 330k — so the extra lights that make the moods read cost nothing once
the transition is over.

## Deploying

```bash
npm run build
```

The build emits relative paths, so `dist/` can be published as-is to GitHub Pages
or any static host.
