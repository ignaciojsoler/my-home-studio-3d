import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const MODEL_URL = 'models/home-studio.glb';

/**
 * Los dos ambientes replican los renders de Blender: la version "tarde", con sol
 * calido entrando por la ventana, y la "noche", apoyada en la lampara del
 * escritorio.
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

// Malla de la lampara de escritorio, usada para ubicar la luz calida.
const LAMP_NODE = 'Luz_lampara';

/**
 * Mallas auxiliares del .blend: los backdrops de fondo y el volumen que hacia de
 * luz de area. Solo funcionan desde la camara fija de Blender; al orbitar quedan
 * atravesando la escena, asi que las apagamos y recreamos la luz con Three.js.
 */
const BACKDROP_NODES = ['Bg_dia', 'Bg_noche', 'Luz_cubo'];

const canvas = document.querySelector('#scene');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;

const scene = new THREE.Scene();

// Camara ortografica: es lo que conserva el look isometrico del render original.
// Las paredes del modelo estan en +X (la de la ventana) y en -Z (la del
// escritorio), asi que la esquina abierta -- y la vista del render -- queda en
// el cuadrante (-X, +Z).
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
camera.position.set(-14, 12, 14);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.enablePan = false;
// La habitacion es una caja abierta: si la camara baja o rota de mas se ve por
// detras de las paredes. Los limites de azimut se fijan alrededor de la vista
// inicial en frameScene(), una vez que sabemos hacia donde quedo mirando.
controls.minPolarAngle = Math.PI * 0.12;
controls.maxPolarAngle = Math.PI * 0.46;

// --- Luces ---

const keyLight = new THREE.DirectionalLight(0xffffff, 1);
keyLight.position.set(9, 12, 6);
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

// Luz calida de la lampara de escritorio, posicionada una vez cargado el modelo.
const lampLight = new THREE.PointLight(0xffb867, 0, 9, 2);
lampLight.castShadow = true;
lampLight.shadow.mapSize.set(1024, 1024);
lampLight.shadow.bias = -0.005;
scene.add(lampLight);

// Reflejos suaves en metales y plasticos, sin depender de un HDRI externo. A
// intensidad plena este entorno ilumina todo por igual y aplana la escena, asi
// que se aplica bien bajo (ver ENV_INTENSITY) y solo aporta el especular.
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.28;

// --- Carga del modelo ---

const loaderEl = document.querySelector('#loader');
const loaderFill = document.querySelector('.loader__fill');

// three empaqueta el decodificador Draco por su cuenta: no hace falta hostearlo.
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
      // Blender exporta las texturas con filtrado por defecto; subir la
      // anisotropia evita que el piso y la alfombra se vean lavados en escorzo.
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
    console.error('No se pudo cargar el modelo:', error);
    document.querySelector('.loader__text').textContent = 'No se pudo cargar el modelo.';
  },
);

/**
 * Mide la habitacion ignorando los planos de fondo, que son mucho mas grandes
 * que la escena y arrastrarian el centro y el encuadre fuera de cuadro.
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

/** Centra el modelo en el origen y ajusta el encuadre de la camara ortografica. */
function frameScene(model) {
  const box = measureRoom(model);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());

  model.position.sub(center);
  model.position.y += size.y / 2;
  // Las luces se ubican a partir de posiciones del mundo, asi que el recentrado
  // tiene que estar aplicado antes de medirlas.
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

  // Un cuarto de vuelta a cada lado de la vista inicial: alcanza para mirar la
  // escena desde otro angulo sin llegar a ver el reverso de las paredes.
  controls.update();
  const azimuth = controls.getAzimuthalAngle();
  controls.minAzimuthAngle = azimuth - Math.PI * 0.28;
  controls.maxAzimuthAngle = azimuth + Math.PI * 0.28;

  // La sombra direccional necesita un volumen ajustado al modelo o se pixela.
  const shadowCamera = keyLight.shadow.camera;
  shadowCamera.left = -radius;
  shadowCamera.right = radius;
  shadowCamera.top = radius;
  shadowCamera.bottom = -radius;
  shadowCamera.near = 0.5;
  shadowCamera.far = radius * 6;
  shadowCamera.updateProjectionMatrix();
}

/** Ubica la luz puntual justo debajo de la pantalla de la lampara del escritorio. */
function positionLampLight(model) {
  const lamp = model.getObjectByName(LAMP_NODE);
  if (!lamp) return;
  const position = new THREE.Box3().setFromObject(lamp).getCenter(new THREE.Vector3());
  lampLight.position.copy(position);
}

/**
 * En el .blend la ventana es una malla sobre un muro macizo, sin hueco: una luz
 * puesta del lado de afuera queda enteramente tapada por la pared y la escena
 * se ve plana. Por eso la llave entra por la esquina abierta -- el mismo lado
 * desde el que mira la camara --, alta y calida, como la de un render de tarde.
 */
function positionKeyLight(radius) {
  keyLight.position.set(-1, 1.9, 1).normalize().multiplyScalar(radius * 2.2);
  keyLight.target.position.set(0, 0, 0);
  keyLight.target.updateMatrixWorld();
}

// --- Modo tarde / noche ---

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
  // Medimos el canvas y no window: asi el visor tambien funciona embebido.
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const aspect = width / height;

  // En pantallas angostas el encuadre se abre para que la habitacion entre entera.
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

// Solo en desarrollo: permite inspeccionar y ajustar luces o encuadre desde la
// consola del navegador sin tener que recargar.
if (import.meta.env.DEV) {
  window.__viewer = { scene, camera, controls, renderer };
}
