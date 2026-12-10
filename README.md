# illustrated-leaves

Painterly foliage with the wind setup from Dragos Matkovski's *The Illustrated Nature*
([original tweet](https://x.com/matkovskid/status/2130567692901822794),
[80.lv breakdown](https://80.lv/articles/stylized-nature-vegetation-animation-shaders)):
three.js WebGPU renderer, TSL materials, shader logic written in TypeScript with TypeGPU (`@typegpu/three`, `@typegpu/noise`).

```sh
pnpm install
pnpm dev
```

## How it works

- **Leaf cards** (`src/geometry.ts`): 3 intersecting quads with a white, alpha-cut brush-stroke texture
  (generated on a canvas in `src/textures.ts`), scattered through clump volumes.
- **Normals** point away from each clump centre (with a bit of the canopy centre blended in), so clumps
  shade like soft blobs instead of flat cards.
- **Vertex colours** are masks: `a` = bend (height gradient), `g` = flutter, `b` = AO, `r` = random.
- **Wind** (`src/wind.ts`): one global Perlin field panning along the wind direction.
  - Low frequency → main sway, scaled by the bend mask.
  - High frequency → vertex flutter, and the **same sample** offsets the UVs, passed to the fragment
    stage through a varying. That UV wiggle is the part that sells it.
  - Grass applies the UV offset as a skew that grows towards the blade tip.
  - Optional per-pixel warp: extra noise in the fragment stage so each stroke bends on its own.

The "UV animation" toggle in the panel turns the UV wiggle and warp off for an A/B comparison.