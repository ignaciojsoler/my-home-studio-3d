import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const MODEL_URL = 'models/home-studio.glb';

/**
 * The two moods mirror the Blender renders: a daytime one with warm afternoon
 * light, and a night one carried by the desk lamp.
 */
const MOODS = {
  day: {
    background: 0x3f4a52,
    key: { color: 0xffd7ac, intensity: 2.2 },
    fill: { color: 0xbcd4e6, intensity: 0.35 },
    ambient: { sky: 0xd6e4f0, ground: 0x8a6b4a, intensity: 0.9 },
    lamp: 0.6,
    exposure: 1.0,
  },
  night: {
    background: 0x171a20,
    key: { color: 0x6b83b8, intensity: 0.3 },
    fill: { color: 0x2f3a52, intensity: 0.15 },
    ambient: { sky: 0x33405c, ground: 0x140f0a, intensity: 0.35 },
    lamp: 3.2,
    exposure: 1.2,
  },
};

// Desk lamp mesh, used to place the warm point light. The Blender object names
// carry spaces, which GLTFLoader turns into underscores.
const LAMP_NODE = 'Luz_lampara';

/**
 * Helper meshes from the .blend: the background backdrops and the box that used
 * to act as an area light. They only work from Blender's fixed camera -- once
 * you orbit they cut straight through the scene -- so we switch them off and
 * light the room with Three.js instead. Names absent from a given export are
 * simply skipped.
 */
const BACKDROP_NODES = ['Bg_dia', 'Bg_noche', 'Luz_cubo'];

const canvas = document.querySelector('#scene');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;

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

// Warm desk lamp light, positioned once the model has loaded.
const lampLight = new THREE.PointLight(0xffb867, 0, 9, 2);
lampLight.castShadow = true;
lampLight.shadow.mapSize.set(1024, 1024);
lampLight.shadow.bias = -0.005;
scene.add(lampLight);

// Soft highlights on metals and plastics, without pulling in an external HDRI.
// At full strength this environment lights everything evenly and flattens the
// scene out completely, so it is dialed right down and only feeds the speculars.
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.28;

// --- Model loading ---

const loaderEl = document.querySelector('#loader');
const loaderFill = document.querySelector('.loader__fill');

// three ships the Draco decoder itself, so there is nothing to host alongside.
const dracoLoader = new DRACOLoader();
const gltfLoader = new GLTFLoader().setDRACOLoader(dracoLoader);

const backdrops = new Set();

let frameRadius = 10;

gltfLoader.load(
  MODEL_URL,
  (gltf) => {
    const model = gltf.scene;

    model.traverse((object) => {
      if (!object.isMesh) return;
      object.castShadow = true;
      object.receiveShadow = true;
      // Blender exports textures with default filtering; raising the anisotropy
      // keeps the floor and the rug from smearing at a grazing angle.
      const map = object.material && object.material.map;
      if (map) map.anisotropy = renderer.capabilities.getMaxAnisotropy();
    });

    for (const name of BACKDROP_NODES) {
      const node = model.getObjectByName(name);
      if (!node) continue;
      node.visible = false;
      backdrops.add(node);
    }

    frameScene(model);
    positionLampLight(model);
    positionKeyLight(frameRadius);
    scene.add(model);

    applyMood('day');
    loaderEl.classList.add('is-done');
  },
  (event) => {
    if (!event.lengthComputable) return;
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
}

/** Places the point light right under the shade of the desk lamp. */
function positionLampLight(model) {
  const lamp = model.getObjectByName(LAMP_NODE);
  if (!lamp) return;
  const position = new THREE.Box3().setFromObject(lamp).getCenter(new THREE.Vector3());
  lampLight.position.copy(position);
}

/**
 * In the .blend the window is a mesh sitting on a solid wall, with no opening
 * cut through it: a light placed outside is blocked entirely by the wall and the
 * scene renders flat. So the key comes in through the open corner -- the same
 * side the camera looks from -- high and warm, like an afternoon render.
 */
function positionKeyLight(radius) {
  keyLight.position.set(-1, 1.9, 1).normalize().multiplyScalar(radius * 2.2);
  keyLight.target.position.set(0, 0, 0);
  keyLight.target.updateMatrixWorld();
}

// --- Day / night mood ---

function applyMood(name) {
  const mood = MOODS[name];

  scene.background = new THREE.Color(mood.background);
  renderer.toneMappingExposure = mood.exposure;

  keyLight.color.setHex(mood.key.color);
  keyLight.intensity = mood.key.intensity;
  fillLight.color.setHex(mood.fill.color);
  fillLight.intensity = mood.fill.intensity;
  ambientLight.color.setHex(mood.ambient.sky);
  ambientLight.groundColor.setHex(mood.ambient.ground);
  ambientLight.intensity = mood.ambient.intensity;
  lampLight.intensity = mood.lamp;
}

for (const button of document.querySelectorAll('#controls button')) {
  button.addEventListener('click', () => {
    const active = document.querySelector('#controls .is-active');
    if (active) active.classList.remove('is-active');
    button.classList.add('is-active');
    applyMood(button.dataset.time);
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

renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});

// Development only: lets you inspect and tweak the lights or the framing from
// the browser console without reloading.
if (import.meta.env.DEV) {
  window.__viewer = { scene, camera, controls, renderer };
}
