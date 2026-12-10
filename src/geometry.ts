import * as THREE from 'three/webgpu';
import { type Rng, mulberry32 } from './textures.ts';

/**
 * Vertex colour channels, same idea as the original Unity setup:
 *   r: random per card (tint variation, per-pixel warp seed)
 *   g: leaf flutter mask (secondary, noisier vertex motion)
 *   b: ambient occlusion (cards deep inside a clump are darker)
 *   a: bend mask (height gradient driving the main sway)
 */
type Rgba = [number, number, number, number];

class MeshBuilder {
  private positions: number[] = [];
  private normals: number[] = [];
  private uvs: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];

  vertex(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, c: Rgba) {
    this.positions.push(p.x, p.y, p.z);
    this.normals.push(n.x, n.y, n.z);
    this.uvs.push(u, v);
    this.colors.push(...c);
    return this.positions.length / 3 - 1;
  }

  quad(a: number, b: number, c: number, d: number) {
    this.indices.push(a, b, c, a, c, d);
  }

  build() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 4));
    geometry.setIndex(this.indices);
    geometry.computeBoundingSphere();
    return geometry;
  }
}

const range = (rng: Rng, min: number, max: number) => min + (max - min) * rng();
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

export interface Clump {
  center: THREE.Vector3;
  radius: number;
}

interface FoliageOptions {
  clumps: Clump[];
  rng: Rng;
  cardSize: number;
  /** cards per clump = density * radius² */
  density: number;
  bend: (p: THREE.Vector3) => number;
  /** centre of the whole canopy; a bit of it is blended into the per-clump normals */
  pivot: THREE.Vector3;
  canopyBlend: number;
}

const CARD_PLANES: [THREE.Vector3, THREE.Vector3][] = [
  [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)],
  [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)],
  [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1)],
];

/**
 * Leaf cards (3 intersecting quads each) scattered through clump volumes. Normals point
 * away from the clump centre instead of along the quads, so each clump shades like a soft blob.
 */
export function createFoliage(opts: FoliageOptions) {
  const { rng } = opts;
  const builder = new MeshBuilder();
  const q = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const toCanopy = new THREE.Vector3();

  for (const clump of opts.clumps) {
    const count = Math.max(6, Math.round(opts.density * clump.radius * clump.radius));
    for (let i = 0; i < count; i++) {
      const dir = new THREE.Vector3(range(rng, -1, 1), range(rng, -1, 1), range(rng, -1, 1));
      if (dir.lengthSq() > 1 || dir.lengthSq() < 1e-4) {
        i--;
        continue;
      }
      dir.normalize();
      const depth = THREE.MathUtils.lerp(0.45, 1, Math.sqrt(rng()));
      const center = clump.center.clone().addScaledVector(dir, depth * clump.radius);
      const half = (opts.cardSize * range(rng, 0.8, 1.2)) / 2;
      q.setFromEuler(euler.set(rng() * Math.PI * 2, rng() * Math.PI * 2, rng() * Math.PI * 2));
      const random = rng();
      const ao = THREE.MathUtils.lerp(0.45, 1, depth);

      for (const [axisU, axisV] of CARD_PLANES) {
        const u = axisU.clone().applyQuaternion(q);
        const v = axisV.clone().applyQuaternion(q);
        const flipU = rng() < 0.5;
        const ids: number[] = [];
        for (const [cu, cv] of [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ]) {
          p.copy(center)
            .addScaledVector(u, (cu * 2 - 1) * half)
            .addScaledVector(v, (cv * 2 - 1) * half);
          n.subVectors(p, clump.center).normalize();
          toCanopy.subVectors(p, opts.pivot).normalize();
          n.lerp(toCanopy, opts.canopyBlend).normalize();
          ids.push(builder.vertex(p, n, flipU ? 1 - cu : cu, cv, [random, 1, ao, opts.bend(p)]));
        }
        builder.quad(ids[0], ids[1], ids[2], ids[3]);
      }
    }
  }
  return builder.build();
}

interface Limb {
  curve: THREE.Curve<THREE.Vector3>;
  radiusStart: number;
  radiusEnd: number;
}

/** Tapered tubes for the trunk and branches. */
function createLimbs(limbs: Limb[], bend: (p: THREE.Vector3) => number) {
  const builder = new MeshBuilder();
  const radial = 7;
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (const limb of limbs) {
    const segments = 14;
    const frames = limb.curve.computeFrenetFrames(segments, false);
    const rings: number[][] = [];
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const center = limb.curve.getPointAt(t);
      const radius = THREE.MathUtils.lerp(limb.radiusStart, limb.radiusEnd, t);
      const ring: number[] = [];
      for (let j = 0; j < radial; j++) {
        const a = (j / radial) * Math.PI * 2;
        n.copy(frames.normals[i])
          .multiplyScalar(Math.cos(a))
          .addScaledVector(frames.binormals[i], Math.sin(a))
          .normalize();
        p.copy(center).addScaledVector(n, radius);
        ring.push(builder.vertex(p, n, j / radial, t, [0.5, 0, 1, bend(p)]));
      }
      rings.push(ring);
    }
    for (let i = 0; i < segments; i++) {
      for (let j = 0; j < radial; j++) {
        const k = (j + 1) % radial;
        builder.quad(rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j]);
      }
    }
  }
  return builder.build();
}

export function createTree(seed = 11) {
  const rng = mulberry32(seed);
  const top = 7.4;
  const bend = (p: THREE.Vector3) => smoothstep(0.2, top, p.y);

  const clumps: Clump[] = [];
  const count = 17;
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const y = 2.7 + t * 3.9;
    const width = Math.pow(Math.sin(Math.PI * (0.1 + t * 0.85)), 0.7);
    const angle = i * 2.39996;
    const offset = width * range(rng, 0.35, 0.6);
    clumps.push({
      center: new THREE.Vector3(Math.cos(angle) * offset, y, Math.sin(angle) * offset * 0.8),
      radius: 0.45 + width * 0.4,
    });
  }
  clumps.push({ center: new THREE.Vector3(0.08, 7.0, 0), radius: 0.5 });
  clumps.push({ center: new THREE.Vector3(0.75, 2.05, 0.3), radius: 0.32 });
  clumps.push({ center: new THREE.Vector3(-0.55, 2.45, -0.25), radius: 0.3 });

  const trunk: Limb = {
    curve: new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.2, 0),
      new THREE.Vector3(0.06, 1.6, 0.02),
      new THREE.Vector3(-0.04, 3.4, 0),
      new THREE.Vector3(0.05, 5.2, 0.03),
      new THREE.Vector3(0.02, 6.9, 0),
    ]),
    radiusStart: 0.13,
    radiusEnd: 0.03,
  };
  const branches: Limb[] = clumps.map((clump) => {
    const start = new THREE.Vector3(0, Math.max(1.4, clump.center.y - 0.6), 0);
    const end = clump.center.clone().lerp(start, 0.25);
    const mid = start.clone().lerp(end, 0.5).add(new THREE.Vector3(0, 0.15, 0));
    return {
      curve: new THREE.QuadraticBezierCurve3(start, mid, end),
      radiusStart: 0.045,
      radiusEnd: 0.012,
    };
  });

  const pivot = new THREE.Vector3(0, 4.6, 0);
  return {
    leaves: createFoliage({ clumps, rng, cardSize: 0.5, density: 150, bend, pivot, canopyBlend: 0.25 }),
    bark: createLimbs([trunk, ...branches], bend),
  };
}

export function createBush(center: THREE.Vector3, seed = 5) {
  const rng = mulberry32(seed);
  const base = center.y - 1.2;
  const bend = (p: THREE.Vector3) => smoothstep(base, base + 3, p.y) * 0.7;
  const clumps: Clump[] = [{ center: center.clone(), radius: 0.85 }];
  for (let i = 0; i < 9; i++) {
    const phi = (i / 9) * Math.PI * 2 + range(rng, -0.3, 0.3);
    const theta = range(rng, -0.25, 0.9);
    clumps.push({
      center: center
        .clone()
        .add(
          new THREE.Vector3(
            Math.cos(theta) * Math.cos(phi) * 1.15,
            Math.sin(theta) * 0.75,
            Math.cos(theta) * Math.sin(phi) * 0.9,
          ),
        ),
      radius: range(rng, 0.5, 0.72),
    });
  }
  return createFoliage({ clumps, rng, cardSize: 0.5, density: 150, bend, pivot: center, canopyBlend: 0.3 });
}

export function createGrass(radiusX: number, radiusZ: number, count: number, seed = 9) {
  const rng = mulberry32(seed);
  const builder = new MeshBuilder();
  const domeCenter = new THREE.Vector3(0, -3, 0);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const r = Math.sqrt(rng());
    const a = rng() * Math.PI * 2;
    const x = Math.cos(a) * r * radiusX;
    const z = Math.sin(a) * r * radiusZ;
    const height = range(rng, 0.6, 1.1) * (1 - Math.pow(r, 3) * 0.6);
    const width = range(rng, 0.5, 0.7);
    const yaw = rng() * Math.PI * 2;
    const ux = Math.cos(yaw) * width * 0.5;
    const uz = Math.sin(yaw) * width * 0.5;
    const random = rng();
    const ids: number[] = [];
    for (const [cu, cv] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ]) {
      const s = cu * 2 - 1;
      p.set(x + ux * s, cv * height, z + uz * s);
      n.subVectors(p, domeCenter).normalize();
      ids.push(builder.vertex(p, n, cu, cv, [random, 0, THREE.MathUtils.lerp(0.55, 1, cv), cv]));
    }
    builder.quad(ids[0], ids[1], ids[2], ids[3]);
  }
  return builder.build();
}

/** A single flat leaf card, shown as a diamond like in the reference, to isolate the UV wiggle. */
export function createShowcaseCard(center: THREE.Vector3, size: number, lightDir: THREE.Vector3) {
  const builder = new MeshBuilder();
  const half = size / 2;
  const ids: number[] = [];
  const corners: [number, number][] = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];
  // zoomed in on the stroke cluster so it fills the diamond
  const uvs: [number, number][] = [
    [0.15, 0.15],
    [0.85, 0.15],
    [0.85, 0.85],
    [0.15, 0.85],
  ];
  corners.forEach(([x, y], i) => {
    const p = center.clone().add(new THREE.Vector3(x * half, y * half, 0));
    // g = 0: the card itself stays still, only its UVs move
    ids.push(builder.vertex(p, lightDir, uvs[i][0], uvs[i][1], [0.5, 0, 1, 0]));
  });
  builder.quad(ids[0], ids[1], ids[2], ids[3]);

  const outline = new THREE.BufferGeometry().setFromPoints(
    corners.map(([x, y]) => center.clone().add(new THREE.Vector3(x * half, y * half, 0.01))),
  );
  // the diamond plus the quad's split diagonal
  outline.setIndex([0, 1, 1, 2, 2, 3, 3, 0, 3, 1]);
  return { card: builder.build(), outline };
}