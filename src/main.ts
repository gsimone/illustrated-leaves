import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import GUI from 'lil-gui';
import { createBush, createGrass, createShowcaseCard, createTree } from './geometry.ts';
import { createGrassTexture, createLeafTexture } from './textures.ts';
import {
  LIGHT_DIR,
  createBarkMaterial,
  createGrassMaterial,
  createLeafMaterial,
  wind,
  windDefaults,
  windDirection,
  windTime,
} from './wind.ts';

const canvas = document.getElementById('app') as HTMLCanvasElement;
const renderer = new THREE.WebGPURenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
await renderer.init();

const scene = new THREE.Scene();
scene.background = new THREE.Color('#393c41');

const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 200);
camera.position.set(0, 8.5, 22);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 3.4, 0);
controls.enableDamping = true;
controls.update();

const leafTexture = createLeafTexture();
const grassTexture = createGrassTexture();
const foliage = { light: '#cfca3a', shadow: '#77741b' };
const leafMaterial = createLeafMaterial(leafTexture, foliage, { sway: 1, flutter: 1, uvWiggle: 1 });
const showcaseMaterial = createLeafMaterial(leafTexture, foliage, { sway: 0, flutter: 0, uvWiggle: 1.6 });

const tree = createTree();
scene.add(new THREE.Mesh(tree.leaves, leafMaterial));
scene.add(new THREE.Mesh(tree.bark, createBarkMaterial({ light: '#d9c3dc', shadow: '#8c7194' })));

scene.add(new THREE.Mesh(createBush(new THREE.Vector3(-6, 4, -0.5)), leafMaterial));

const grassMaterial = createGrassMaterial(grassTexture, {
  light: '#e3d743',
  shadow: '#8f9a22',
  patchLight: '#f2a03a',
  patchShadow: '#cf6a22',
});
scene.add(new THREE.Mesh(createGrass(3.3, 2.1, 2600), grassMaterial));
const ground = new THREE.Mesh(
  new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2).scale(3.0, 1, 1.9),
  new THREE.MeshBasicNodeMaterial({ color: '#7f8a1f' }),
);
ground.position.y = 0.02;
scene.add(ground);

const showcase = createShowcaseCard(new THREE.Vector3(6.2, 3.9, 0), 2.4, LIGHT_DIR);
scene.add(new THREE.Mesh(showcase.card, showcaseMaterial));
scene.add(
  new THREE.LineSegments(
    showcase.outline,
    new THREE.LineBasicNodeMaterial({ color: '#e6e6e6', transparent: true, opacity: 0.8 }),
  ),
);

const params = {
  ...windDefaults,
  speed: 1,
  direction: 12,
  'UV animation': true,
};

function syncWind() {
  const uvOn = params['UV animation'];
  wind.strength.node.value = params.strength;
  wind.sway.node.value = params.sway;
  wind.flutter.node.value = params.flutter;
  wind.uvWiggle.node.value = uvOn ? params.uvWiggle : 0;
  wind.pixelWarp.node.value = uvOn ? params.pixelWarp : 0;
  const a = THREE.MathUtils.degToRad(params.direction);
  windDirection.set(Math.cos(a), Math.sin(a));
}

const gui = new GUI({ title: 'Wind' });
gui.add(params, 'UV animation').onChange(syncWind);
gui.add(params, 'speed', 0, 3, 0.01);
gui.add(params, 'strength', 0, 3, 0.01).onChange(syncWind);
gui.add(params, 'sway', 0, 1, 0.01).onChange(syncWind);
gui.add(params, 'flutter', 0, 0.2, 0.001).onChange(syncWind);
gui.add(params, 'uvWiggle', 0, 0.15, 0.001).name('uv wiggle').onChange(syncWind);
gui.add(params, 'pixelWarp', 0, 0.05, 0.001).name('per-pixel warp').onChange(syncWind);
gui.add(params, 'direction', -180, 180, 1).name('direction°').onChange(syncWind);
syncWind();

function resize() {
  const { clientWidth: w, clientHeight: h } = canvas;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);
resize();

const timer = new THREE.Timer();
let elapsed = 0;
renderer.setAnimationLoop((time) => {
  timer.update(time);
  elapsed += timer.getDelta() * params.speed;
  windTime.node.value = elapsed;
  controls.update();
  renderer.render(scene, camera);
});