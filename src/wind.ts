import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';
import * as t3 from '@typegpu/three';
import { perlin3d } from '@typegpu/noise';
import tgpu, { d, std } from 'typegpu';

export const LIGHT_DIR = new THREE.Vector3(-0.7, 0.7, 0.2).normalize();
const light = d.vec3f(LIGHT_DIR.x, LIGHT_DIR.y, LIGHT_DIR.z);

/** Integrated on the CPU so changing the speed never makes the noise jump. */
export const windTime = t3.uniform(0, d.f32);

export const windDefaults = {
  strength: 1,
  sway: 0.32,
  flutter: 0.05,
  uvWiggle: 0.045,
  pixelWarp: 0.012,
};

export const windDirection = new THREE.Vector2(1, 0.2).normalize();

export const wind = {
  strength: t3.uniform(windDefaults.strength, d.f32),
  sway: t3.uniform(windDefaults.sway, d.f32),
  flutter: t3.uniform(windDefaults.flutter, d.f32),
  uvWiggle: t3.uniform(windDefaults.uvWiggle, d.f32),
  pixelWarp: t3.uniform(windDefaults.pixelWarp, d.f32),
  direction: t3.uniform(windDirection, d.vec2f),
};

/**
 * The single global noise field that drives everything. It pans across the world along the
 * wind direction, so neighbouring leaves move together and gusts travel through the scene.
 */
const windField = tgpu.fn(
  [d.vec3f, d.f32, d.f32],
  d.vec3f,
)((p, frequency, rate) => {
  const dir = wind.direction.$;
  const q = p.mul(frequency).sub(d.vec3f(dir.x, 0, dir.y).mul(windTime.$ * rate));
  return d.vec3f(
    perlin3d.sample(q),
    perlin3d.sample(q.add(d.vec3f(17.3, 4.1, 9.7))),
    perlin3d.sample(q.add(d.vec3f(-8.2, 13.6, 2.9))),
  );
});

interface WindScale {
  sway: number;
  flutter: number;
  uvWiggle: number;
}

/**
 * Vertex stage: big sway from the low-frequency gust field (scaled by the bend mask in alpha)
 * plus a high-frequency flutter (scaled by the flutter mask in green). The UV wiggle reuses
 * the flutter sample, so the texture moves in sync with the vertices, and is handed to the
 * fragment stage through a varying.
 */
function windPosition(scale: WindScale, wiggle: t3.TSLAccessor<d.Vec2f, THREE.Node>) {
  const position = t3.positionGeometry;
  return t3.toTSL(() => {
    'use gpu';
    const p = position.$;
    const c = t3.vertexColor().$;
    const strength = wind.strength.$;
    const dir = wind.direction.$;

    const gust = windField(p, 0.12, 0.45);
    const bend = c.w * c.w * wind.sway.$ * strength * scale.sway;
    const side = d.vec2f(-dir.y, dir.x);
    const push = dir
      .mul(0.55 + gust.x)
      .add(side.mul(gust.y * 0.6))
      .mul(bend);

    // leaves get busier while a gust passes through
    const gustiness = std.clamp(0.7 + gust.x * 1.2, 0.25, 1.7);
    const flutterNoise = windField(p, 1.7, 2.4);
    const flutter = flutterNoise.mul(c.y * wind.flutter.$ * strength * scale.flutter * gustiness);

    const uvOffset = flutterNoise.xy.mul(wind.uvWiggle.$ * strength * scale.uvWiggle * gustiness);
    wiggle.$.x = uvOffset.x;
    wiggle.$.y = uvOffset.y;

    return d.vec3f(
      p.x + push.x + flutter.x,
      p.y - std.dot(push, push) * 0.3 + flutter.y,
      p.z + push.y + flutter.z,
    );
  });
}

function linear(hex: string) {
  const c = new THREE.Color(hex);
  return new THREE.Vector3(c.r, c.g, c.b);
}

function textureAccess(texture: THREE.Texture) {
  return {
    texture: t3.fromTSL(texture, d.texture2d()),
    sampler: t3.fromTSL(TSL.sampler(texture), d.sampler()),
  };
}

// @typegpu/three returns an untyped Node; three's material typings want a vec4 node
const asColorNode = (node: ReturnType<typeof t3.toTSL>) => node as unknown as THREE.Node<'vec4'>;

function cutoutMaterial() {
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, alphaTest: 0.5 });
  material.alphaToCoverage = true;
  return material;
}

export interface Palette {
  light: string;
  shadow: string;
}

export function createLeafMaterial(texture: THREE.Texture, palette: Palette, scale: WindScale) {
  const material = cutoutMaterial();
  const wiggle = t3.fromTSL(TSL.varying(TSL.vec2(), 'vWiggle'), d.vec2f);
  const tex = textureAccess(texture);
  const lit = t3.uniform(linear(palette.light), d.vec3f);
  const shadow = t3.uniform(linear(palette.shadow), d.vec3f);

  material.positionNode = windPosition(scale, wiggle);
  material.colorNode = asColorNode(t3.toTSL(() => {
    'use gpu';
    const uv = t3.uv().$;
    const c = t3.vertexColor().$;

    // optional extra: a little per-pixel noise so each stroke bends on its own
    const q = d.vec3f(uv.mul(2.5).add(d.vec2f(c.x * 31, c.x * 17)), windTime.$ * 1.3);
    const warp = d
      .vec2f(perlin3d.sample(q), perlin3d.sample(q.add(d.vec3f(7.1, 3.3, 1.9))))
      .mul(wind.pixelWarp.$ * wind.strength.$);

    const sample = std.textureSample(tex.texture.$, tex.sampler.$, uv.add(wiggle.$).add(warp));

    const n = std.normalize(t3.normalGeometry.$);
    const lambert = std.dot(n, light) * 0.5 + 0.5;
    const tone = lambert * (0.55 + c.z * 0.45) + (sample.x - 0.9) * 0.8;
    const shade = std.smoothstep(0.45, 0.62, tone);
    const color = std.mix(shadow.$, lit.$, shade).mul(0.9 + c.x * 0.2);
    return d.vec4f(color, sample.w);
  }));
  return material;
}

export function createBarkMaterial(palette: Palette) {
  const material = new THREE.MeshBasicNodeMaterial();
  const wiggle = t3.fromTSL(TSL.varying(TSL.vec2(), 'vWiggle'), d.vec2f);
  const lit = t3.uniform(linear(palette.light), d.vec3f);
  const shadow = t3.uniform(linear(palette.shadow), d.vec3f);

  material.positionNode = windPosition({ sway: 1, flutter: 0, uvWiggle: 0 }, wiggle);
  material.colorNode = asColorNode(t3.toTSL(() => {
    'use gpu';
    const n = std.normalize(t3.normalGeometry.$);
    const shade = std.smoothstep(0.35, 0.65, std.dot(n, light) * 0.5 + 0.5);
    return d.vec4f(std.mix(shadow.$, lit.$, shade), 1);
  }));
  return material;
}

export interface GrassPalette {
  light: string;
  shadow: string;
  patchLight: string;
  patchShadow: string;
}

/** Grass blades bend with the same UV trick: the offset is applied as a skew that grows to the tip. */
export function createGrassMaterial(texture: THREE.Texture, palette: GrassPalette) {
  const material = cutoutMaterial();
  const wiggle = t3.fromTSL(TSL.varying(TSL.vec2(), 'vWiggle'), d.vec2f);
  const tex = textureAccess(texture);
  const lit = t3.uniform(linear(palette.light), d.vec3f);
  const shadow = t3.uniform(linear(palette.shadow), d.vec3f);
  const patchLit = t3.uniform(linear(palette.patchLight), d.vec3f);
  const patchShadow = t3.uniform(linear(palette.patchShadow), d.vec3f);

  material.positionNode = windPosition({ sway: 0.35, flutter: 0, uvWiggle: 2.2 }, wiggle);
  material.colorNode = asColorNode(t3.toTSL(() => {
    'use gpu';
    const uv = t3.uv().$;
    const c = t3.vertexColor().$;
    const skew = wiggle.$.x * uv.y * uv.y;
    const sample = std.textureSample(tex.texture.$, tex.sampler.$, d.vec2f(uv.x + skew, uv.y));

    const wp = t3.positionWorld.$;
    const patchNoise =
      perlin3d.sample(d.vec3f(wp.x * 0.8, 3.7, wp.z * 0.9)) +
      perlin3d.sample(d.vec3f(wp.x * 2.6, 1.3, wp.z * 2.6)) * 0.35;
    const patch = std.smoothstep(0.12, 0.3, patchNoise);

    const n = std.normalize(t3.normalGeometry.$);
    const lambert = std.dot(n, light) * 0.5 + 0.5;
    const tone = uv.y * 0.65 + lambert * 0.35 + (sample.x - 0.88) * 0.6;
    const shade = std.smoothstep(0.3, 0.75, tone * (0.75 + c.z * 0.25));
    const grass = std.mix(shadow.$, lit.$, shade);
    const orange = std.mix(patchShadow.$, patchLit.$, shade);
    const color = std.mix(grass, orange, patch).mul(0.9 + c.x * 0.2);
    return d.vec4f(color, sample.w);
  }));
  return material;
}