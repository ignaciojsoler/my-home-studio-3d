import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const MODEL_URL = 'models/home-studio.glb';

/**
 * The three moods mirror the Blender renders: midday, sunset and night.
 *
 * What separates them is not just overall brightness. Each one changes the
 * backdrop color, the angle and warmth of the key, the rim along the outside of
 * the walls, and which practicals are actually on -- at night the room is lit by
 * the desk lamp, the globe lamp and the monitor, and almost nothing else.
 *
 * `keyDirection` is a direction, not a position; it gets scaled to the room on
 * every write. A lower Y rakes the light across the floor and stretches the
 * shadows, which is what sells the sunset.
 */
const MOODS = {
  day: {
    background: 0x8b9aa1,
    exposure: 1.0,
    envIntensity: 0.42,
    keyColor: 0xfff0d6,
    keyIntensity: 2.6,
    // High, and in through the window like the sunset key, so the floor picks up
    // the same sunlit patch the render has.
    keyDirection: [1, 2.1, 0.5],
    fillColor: 0xc2d8ea,
    fillIntensity: 0.4,
    skyColor: 0xdae7f2,
    groundColor: 0x9c7a52,
    ambientIntensity: 0.95,
    rimColor: 0x9fb4c4,
    rimIntensity: 0.5,
    lampIntensity: 0.0,
    globeIntensity: 0.0,
    screenGlow: 1.0,
    bulbGlow: 0.15,
    ledGlow: 0.2,
  },
  sunset: {
    background: 0x3b2b4d,
    exposure: 1.05,
    envIntensity: 0.13,
    keyColor: 0xff9445,
    keyIntensity: 2.9,
    // In through the window (+X) and across the room, low enough to rake the
    // floor. This is what lights the desk wall while the window wall falls dark.
    keyDirection: [1, 1.05, 0.55],
    fillColor: 0x6d4d9c,
    fillIntensity: 0.22,
    skyColor: 0x8a5c46,
    groundColor: 0x2c1830,
    ambientIntensity: 0.2,
    rimColor: 0xc9a34f,
    rimIntensity: 1.1,
    lampIntensity: 1.6,
    globeIntensity: 0.5,
    screenGlow: 1.6,
    bulbGlow: 1.3,
    ledGlow: 1.0,
  },
  night: {
    background: 0x090b12,
    exposure: 1.15,
    envIntensity: 0.06,
    keyColor: 0x5f7bb5,
    keyIntensity: 0.22,
    keyDirection: [-1, 1.5, 1],
    fillColor: 0x33507e,
    fillIntensity: 0.18,
    skyColor: 0x223050,
    groundColor: 0x0d0a08,
    ambientIntensity: 0.16,
    rimColor: 0x3f5da8,
    rimIntensity: 1.5,
    lampIntensity: 3.4,
    globeIntensity: 2.0,
    screenGlow: 2.4,
    bulbGlow: 2.6,
    ledGlow: 2.2,
  },
};

const DEFAULT_MOOD = 'day';

// How long a mood change takes to settle, in seconds.
const MOOD_TRANSITION = 0.7;

// Shortest time the loading screen stays up, in milliseconds. The model is small
// enough to arrive almost instantly on a fast connection, and without a floor
// the overlay just blinks.
const MIN_LOADER_TIME = 600;

// Meshes whose position drives a light. GLTFLoader turns the spaces in the
// Blender object names into underscores.
const DESK_LAMP_NODE = 'Luz_lampara';
const GLOBE_LAMP_NODE = 'Foco';

/**
 * Materials that act as light sources in the scene. The two bulbs share a single
 * material, so the desk lamp and the globe lamp glow together. `Wallpaper`
 * already carries the monitor image as an emissive texture; the other two have
 * no emissive color of their own, so we give them one to drive.
 */
const EMISSIVE_SLOTS = {
  screenGlow: { material: 'Wallpaper', color: 0xffffff },
  bulbGlow: { material: 'Lampara redonda', color: 0xffd9a0 },
  ledGlow: { material: 'Tira led', color: 0xffab5e },
};

/**
 * Helper meshes from the .blend: the background backdrops and the box that used
 * to act as an area light. They only work from Blender's fixed camera -- once
 * you orbit they cut straight through the scene -- so we switch them off and
 * light the room with Three.js instead. Names absent from a given export are
 * simply skipped.
 */
const BACKDROP_NODES = ['Bg_dia', 'Bg_noche', 'Luz_cubo'];

/**
 * The walls receive shadows but never cast them. There is no opening cut through
 * the window, so a wall that casts would block any light aimed in from outside
 * and leave the room black. With casting off, the sunset key can come in through
 * the window the way it does in the render: it rakes the desk wall while leaving
 * the window wall itself in shadow, and the furniture still casts normally.
 */
const NON_CASTING_NODES = ['Pared', 'Pared_2'];

const canvas = document.querySelector('#scene');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// The room never moves, so the shadow maps are only redrawn while a mood change
// is easing the lights. See the render loop.
renderer.shadowMap.autoUpdate = false;
// Khronos PBR Neutral. ACES and AgX both desaturate hard here -- the cream walls
// go gray and the guitar loses its red -- while Neutral rolls off the highlights
// without draining the color out of the reference renders.
renderer.toneMapping = THREE.NeutralToneMapping;

const scene = new THREE.Scene();

// An orthographic camera is what preserves the isometric look of the original
// render. The room's walls sit at +X (the one with the window) and -Z (the one
// with the desk), so the open corner -- and the render's viewpoint -- is the
// (-X, +Z) quadrant.
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
camera.position.set(-14, 12, 14);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.enablePan = false;
// The room is an open box: drop or swing the camera too far and you see the
// walls from behind. The azimuth limits are pinned around the starting view in
// frameScene(), once we know where the camera ended up looking.
controls.minPolarAngle = Math.PI * 0.12;
controls.maxPolarAngle = Math.PI * 0.46;

// --- Lights ---

const keyLight = new THREE.DirectionalLight(0xffffff, 1);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.bias = -0.0008;
keyLight.shadow.normalBias = 0.02;
scene.add(keyLight, keyLight.target);

const fillLight = new THREE.DirectionalLight(0xffffff, 1);
fillLight.position.set(-8, 6, 8);
scene.add(fillLight);

const ambientLight = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
scene.add(ambientLight);

// Grazes the outside of the walls from behind the room, which is what draws the
// colored edge along their top rim -- cool blue at night, gold at sunset. It
// casts no shadow, so it costs almost nothing.
const rimLight = new THREE.DirectionalLight(0xffffff, 0);
rimLight.position.set(9, 11, -9);
scene.add(rimLight);

// The two practicals, positioned from their meshes once the model has loaded.
// Only the desk lamp casts shadows; the globe is a glow, not a key.
const deskLampLight = new THREE.PointLight(0xffb867, 0, 9, 2);
deskLampLight.castShadow = true;
deskLampLight.shadow.mapSize.set(1024, 1024);
deskLampLight.shadow.bias = -0.005;
scene.add(deskLampLight);

const globeLampLight = new THREE.PointLight(0xffdfae, 0, 6, 2);
scene.add(globeLampLight);

// Soft highlights on metals and plastics, without pulling in an external HDRI.
// At full strength this environment lights everything evenly and flattens the
// scene out completely, so it stays low and only feeds the speculars.
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

// --- Model loading ---

const loaderEl = document.querySelector('#loader');
const loaderFill = document.querySelector('.loader__fill');

// three ships the Draco decoder itself, so there is nothing to host alongside.
const dracoLoader = new DRACOLoader();
const gltfLoader = new GLTFLoader().setDRACOLoader(dracoLoader);

const backdrops = new Set();
/** Mood key -> the material it drives, for the ones present in this export. */
const emissiveMaterials = new Map();

let frameRadius = 10;

const loadStart = performance.now();

/**
 * Fades the loading screen out.
 *
 * Two things have to happen first. Shaders are compiled up front, because
 * dropping the overlay the moment the download finishes reveals an empty canvas
 * while the GPU is still building programs -- on a phone that is a visible
 * stall. And the overlay is held for a short minimum, so a fast load reads as a
 * transition rather than a flash.
 */
async function revealScene() {
  loaderEl.classList.remove('is-indeterminate');
  loaderFill.style.width = '100%';

  try {
    await renderer.compileAsync(scene, camera);
  } catch (error) {
    // Precompiling is an optimization, never a requirement. If it fails the
    // scene still renders, so log it and get out of the way rather than leaving
    // the visitor stuck behind the overlay.
    console.warn('Shader precompile failed, revealing anyway:', error);
  }

  const elapsed = performance.now() - loadStart;
  setTimeout(() => loaderEl.classList.add('is-done'), Math.max(0, MIN_LOADER_TIME - elapsed));
}

gltfLoader.load(
  MODEL_URL,
  (gltf) => {
    const model = gltf.scene;
    const slotsByMaterial = new Map(
      Object.entries(EMISSIVE_SLOTS).map(([slot, { material }]) => [material, slot]),
    );

    model.traverse((object) => {
      if (!object.isMesh) return;
      object.castShadow = true;
      object.receiveShadow = true;

      const material = object.material;
      if (!material) return;

      // Blender exports textures with default filtering; raising the anisotropy
      // keeps the floor and the rug from smearing at a grazing angle.
      if (material.map) {
        material.map.anisotropy = renderer.capabilities.getMaxAnisotropy();
      }

      const slot = slotsByMaterial.get(material.name);
      if (slot && !emissiveMaterials.has(slot)) {
        material.emissive = new THREE.Color(EMISSIVE_SLOTS[slot].color);
        emissiveMaterials.set(slot, material);
      }
    });

    for (const name of BACKDROP_NODES) {
      const node = model.getObjectByName(name);
      if (!node) continue;
      node.visible = false;
      backdrops.add(node);
    }

    for (const name of NON_CASTING_NODES) {
      const node = model.getObjectByName(name);
      if (node) node.traverse((child) => { child.castShadow = false; });
    }

    frameScene(model);
    positionPracticals(model);
    scene.add(model);

    setMood(DEFAULT_MOOD, { immediate: true });
    revealScene();
  },
  (event) => {
    // Hosts that serve the model compressed tend to drop Content-Length, and
    // without it three cannot report a total to count against. Vercel does
    // exactly this, so the bar falls back to an indeterminate sweep instead of
    // sitting at zero for the whole download.
    if (!event.lengthComputable || !event.total) {
      loaderEl.classList.add('is-indeterminate');
      return;
    }
    loaderFill.style.width = (event.loaded / event.total) * 100 + '%';
  },
  (error) => {
    console.error('Could not load the model:', error);
    document.querySelector('.loader__text').textContent = 'Could not load the model.';
  },
);

/**
 * Measures the room while ignoring the backdrop planes, which are far larger
 * than the scene and would drag the center and the framing out of shot.
 */
function measureRoom(model) {
  const box = new THREE.Box3();
  const meshBox = new THREE.Box3();

  model.updateWorldMatrix(true, true);
  model.traverse((object) => {
    if (!object.isMesh || backdrops.has(object)) return;
    meshBox.setFromObject(object);
    box.union(meshBox);
  });

  return box;
}

/** Centers the model on the origin and fits the orthographic framing to it. */
function frameScene(model) {
  const box = measureRoom(model);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());

  model.position.sub(center);
  model.position.y += size.y / 2;
  // The lights are placed from world positions, so the recentering has to be
  // applied before anything measures them.
  model.updateMatrixWorld(true);

  const radius = size.length() / 2;
  controls.target.set(0, size.y * 0.42, 0);
  controls.minZoom = 0.6;
  controls.maxZoom = 3;

  camera.position.setLength(radius * 2.6);
  camera.near = 0.1;
  camera.far = radius * 8;

  frameRadius = radius;
  resize();

  // A quarter turn either side of the starting view: enough to look around
  // without ever reaching the back of the walls.
  controls.update();
  const azimuth = controls.getAzimuthalAngle();
  controls.minAzimuthAngle = azimuth - Math.PI * 0.28;
  controls.maxAzimuthAngle = azimuth + Math.PI * 0.28;

  // The directional shadow needs a volume fitted to the model or it goes blocky.
  const shadowCamera = keyLight.shadow.camera;
  shadowCamera.left = -radius;
  shadowCamera.right = radius;
  shadowCamera.top = radius;
  shadowCamera.bottom = -radius;
  shadowCamera.near = 0.5;
  shadowCamera.far = radius * 6;
  shadowCamera.updateProjectionMatrix();

  rimLight.position.setLength(radius * 2.4);
}

/** Sits each practical light inside the mesh that represents its bulb. */
function positionPracticals(model) {
  const place = (light, nodeName) => {
    const node = model.getObjectByName(nodeName);
    if (!node) return;
    const center = new THREE.Box3().setFromObject(node).getCenter(new THREE.Vector3());
    light.position.copy(center);
  };

  place(deskLampLight, DESK_LAMP_NODE);
  place(globeLampLight, GLOBE_LAMP_NODE);
}

// --- Moods ---

/**
 * The live lighting state. Mood changes ease this toward the target rather than
 * snapping, so switching between times of day reads as a dissolve.
 */
const activeMood = {
  background: new THREE.Color(),
  keyColor: new THREE.Color(),
  keyDirection: new THREE.Vector3(),
  fillColor: new THREE.Color(),
  skyColor: new THREE.Color(),
  groundColor: new THREE.Color(),
  rimColor: new THREE.Color(),
  exposure: 1,
  envIntensity: 1,
  keyIntensity: 1,
  fillIntensity: 1,
  ambientIntensity: 1,
  rimIntensity: 0,
  lampIntensity: 0,
  globeIntensity: 0,
  screenGlow: 1,
  bulbGlow: 0,
  ledGlow: 0,
};

const COLOR_KEYS = ['background', 'keyColor', 'fillColor', 'skyColor', 'groundColor', 'rimColor'];
const SCALAR_KEYS = [
  'exposure', 'envIntensity', 'keyIntensity', 'fillIntensity', 'ambientIntensity',
  'rimIntensity', 'lampIntensity', 'globeIntensity', 'screenGlow', 'bulbGlow', 'ledGlow',
];

const TEMP_COLOR = new THREE.Color();
const TEMP_VECTOR = new THREE.Vector3();

let targetMood = MOODS[DEFAULT_MOOD];
/** True while the lighting is still easing, which is the only time shadows move. */
let moodChanging = true;

/** In the browser the model is lit before the first frame, so `immediate` skips the ease. */
function setMood(name, { immediate = false } = {}) {
  targetMood = MOODS[name];
  moodChanging = true;
  if (immediate) easeMood(1);
}

function easeMood(t) {
  const target = targetMood;

  for (const key of COLOR_KEYS) {
    activeMood[key].lerp(TEMP_COLOR.setHex(target[key]), t);
  }
  for (const key of SCALAR_KEYS) {
    activeMood[key] += (target[key] - activeMood[key]) * t;
  }
  activeMood.keyDirection.lerp(TEMP_VECTOR.fromArray(target.keyDirection).normalize(), t);

  writeMood();
}

/** How far the live lighting still is from the mood it is easing toward. */
function moodDistance() {
  let distance = 0;

  for (const key of SCALAR_KEYS) {
    distance += Math.abs(targetMood[key] - activeMood[key]);
  }
  for (const key of COLOR_KEYS) {
    TEMP_COLOR.setHex(targetMood[key]);
    distance += Math.abs(TEMP_COLOR.r - activeMood[key].r)
      + Math.abs(TEMP_COLOR.g - activeMood[key].g)
      + Math.abs(TEMP_COLOR.b - activeMood[key].b);
  }

  return distance;
}

function writeMood() {
  scene.background = activeMood.background;
  scene.environmentIntensity = activeMood.envIntensity;
  renderer.toneMappingExposure = activeMood.exposure;

  keyLight.color.copy(activeMood.keyColor);
  keyLight.intensity = activeMood.keyIntensity;
  keyLight.position.copy(activeMood.keyDirection).multiplyScalar(frameRadius * 2.2);
  keyLight.target.position.set(0, 0, 0);
  keyLight.target.updateMatrixWorld();

  fillLight.color.copy(activeMood.fillColor);
  fillLight.intensity = activeMood.fillIntensity;

  ambientLight.color.copy(activeMood.skyColor);
  ambientLight.groundColor.copy(activeMood.groundColor);
  ambientLight.intensity = activeMood.ambientIntensity;

  rimLight.color.copy(activeMood.rimColor);
  rimLight.intensity = activeMood.rimIntensity;

  deskLampLight.intensity = activeMood.lampIntensity;
  globeLampLight.intensity = activeMood.globeIntensity;
  // A shadow-casting point light costs six render passes, one per cube face.
  // With the lamp off during the day there is nothing for it to shadow.
  deskLampLight.castShadow = activeMood.lampIntensity > 0.05;

  for (const [slot, material] of emissiveMaterials) {
    material.emissiveIntensity = activeMood[slot];
  }
}

for (const button of document.querySelectorAll('#controls button')) {
  button.addEventListener('click', () => {
    const active = document.querySelector('#controls .is-active');
    if (active) active.classList.remove('is-active');
    button.classList.add('is-active');
    setMood(button.dataset.mood);
  });
}

// --- Loop ---

function resize() {
  // Measure the canvas rather than the window, so the viewer also works embedded.
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const aspect = width / height;

  // On narrow screens the framing widens so the whole room still fits.
  const halfHeight = frameRadius * (aspect < 1 ? 0.95 / aspect : 0.95);
  const halfWidth = halfHeight * aspect;

  camera.left = -halfWidth;
  camera.right = halfWidth;
  camera.top = halfHeight;
  camera.bottom = -halfHeight;
  camera.updateProjectionMatrix();

  renderer.setSize(width, height, false);
}

new ResizeObserver(resize).observe(canvas);
resize();

const clock = new THREE.Clock();

renderer.setAnimationLoop(() => {
  if (moodChanging) {
    // Exponential ease, so the transition takes the same time whatever the
    // framerate. Clamped because a backgrounded tab can hand back a huge delta.
    const delta = Math.min(clock.getDelta(), 0.1);
    easeMood(1 - Math.pow(0.001, delta / MOOD_TRANSITION));

    // The shadow maps only need redrawing while the lights are actually moving.
    // Orbiting does not affect them, so once the mood settles they stay frozen
    // and every frame after that is a single pass over the scene.
    renderer.shadowMap.needsUpdate = true;
    if (moodDistance() < 1e-3) {
      easeMood(1);
      moodChanging = false;
    }
  } else {
    clock.getDelta();
  }

  controls.update();
  renderer.render(scene, camera);
});

// Development only: lets you inspect and tweak the lights or the framing from
// the browser console without reloading.
if (import.meta.env.DEV) {
  window.__viewer = { scene, camera, controls, renderer, activeMood, setMood };
}
