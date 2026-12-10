import * as THREE from 'three/webgpu';

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const range = (rng: Rng, min: number, max: number) => min + (max - min) * rng();

function makeCanvas(size: number) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return { canvas, ctx };
}

function toTexture(canvas: HTMLCanvasElement) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 4;
  return texture;
}

/**
 * One brush mark built from bristles: a stack of thin lines whose lengths follow an
 * ellipse profile, with jittered ends so the mark gets ragged, dry-brush edges.
 * RGB carries a little tonal variation per bristle; the shader uses it as paint texture.
 */
function brushMark(
  ctx: CanvasRenderingContext2D,
  rng: Rng,
  x: number,
  y: number,
  length: number,
  width: number,
  angle: number,
) {
  const bristles = Math.max(10, Math.round(width / 1.6));
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  // solid, slightly lumpy core so the mark survives mipmapping and the alpha test
  const lobes = 24;
  ctx.fillStyle = 'rgb(235,235,235)';
  ctx.beginPath();
  for (let i = 0; i <= lobes; i++) {
    const a = (i / lobes) * Math.PI * 2;
    const wobble = range(rng, 0.82, 1);
    const px = Math.cos(a) * length * 0.42 * wobble;
    const py = Math.sin(a) * width * 0.4 * wobble;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.fill();

  ctx.lineCap = 'butt';
  for (let i = 0; i < bristles; i++) {
    const k = (i + 0.5) / bristles - 0.5;
    const across = k * width;
    const profile = Math.sqrt(Math.max(0, 1 - (2 * k) ** 2));
    const half = (length / 2) * (0.35 + 0.65 * profile) * range(rng, 0.85, 1.12);
    const start = -half + range(rng, -0.08, 0.12) * length;
    let end = half + range(rng, -0.12, 0.08) * length;
    // the odd long, scratchy bristle that sticks out of the mark
    if (rng() < 0.06) end += range(rng, 0.1, 0.35) * length;
    const grey = Math.round(range(rng, 200, 255));
    ctx.strokeStyle = `rgb(${grey},${grey},${grey})`;
    ctx.lineWidth = (width / bristles) * range(rng, 1.4, 2.4);
    ctx.beginPath();
    ctx.moveTo(start, across);
    ctx.quadraticCurveTo(0, across + range(rng, -0.04, 0.04) * width, end, across);
    ctx.stroke();
  }
  ctx.restore();
}

/** White-with-alpha leaf card: a handful of brush marks scattered around the centre. */
export function createLeafTexture(seed = 7, size = 512) {
  const rng = mulberry32(seed);
  const { canvas, ctx } = makeCanvas(size);
  const marks = 16;
  const baseAngle = -0.6;
  for (let i = 0; i < marks; i++) {
    // keep everything inside a padded circle so the UV wiggle never clips a stroke
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt((i + rng()) / marks) * size * 0.3;
    const x = size / 2 + Math.cos(a) * r;
    const y = size / 2 + Math.sin(a) * r;
    const scale = 1 - (r / (size * 0.3)) * 0.4;
    const length = range(rng, 0.2, 0.32) * size * scale;
    const width = range(rng, 0.1, 0.15) * size * scale;
    brushMark(ctx, rng, x, y, length, width, baseAngle + range(rng, -0.5, 0.5));
  }
  return toTexture(canvas);
}

/** Grass card: tapered vertical strokes growing from the bottom edge. */
export function createGrassTexture(seed = 3, size = 512) {
  const rng = mulberry32(seed);
  const { canvas, ctx } = makeCanvas(size);
  const blades = 110;
  for (let i = 0; i < blades; i++) {
    const x = range(rng, 0.1, 0.9) * size;
    const height = range(rng, 0.35, 0.92) * size;
    const lean = range(rng, -0.12, 0.12) * height;
    const width = range(rng, 0.018, 0.04) * size;
    const grey = Math.round(range(rng, 190, 255));
    ctx.fillStyle = `rgb(${grey},${grey},${grey})`;
    // canvas y grows downward, the texture is uploaded flipped so the bottom edge is v = 0
    const baseY = size;
    const tipX = x + lean;
    const tipY = size - height;
    ctx.beginPath();
    ctx.moveTo(x - width / 2, baseY);
    ctx.quadraticCurveTo(x - width / 2 + lean * 0.4, baseY - height * 0.5, tipX, tipY);
    ctx.quadraticCurveTo(x + width / 2 + lean * 0.4, baseY - height * 0.5, x + width / 2, baseY);
    ctx.closePath();
    ctx.fill();
  }
  return toTexture(canvas);
}