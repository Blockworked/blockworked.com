// Planar layers in sky space. A single texture packs painted coverage and RG flow.
import { Color, DataTexture, LinearFilter, MathUtils, RepeatWrapping, Vector3, Vector4 } from "three/webgpu";
import {
  cameraPosition,
  mix,
  normalWorldGeometry,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec4,
} from "three/tsl";
import { cloudLayer, side } from "../public/cloud-data.js";
import { cloudKey, coverage, flowMap } from "../public/cloud-image.js";

const { degToRad, clamp } = MathUtils;
const layerClock = () => performance.now() / 1000;
const v4 = () => uniform(new Vector4());

function cloudSlice() {
  const packed = new Uint8Array(side * side * 4);
  const image = new DataTexture(packed, side, side);
  image.minFilter = image.magFilter = LinearFilter;
  image.wrapS = image.wrapT = RepeatWrapping;
  const sampler = texture(image);
  const shape = v4(),
    move = v4(),
    params = v4(),
    pivot = v4();
  const tint = uniform(new Color()),
    sun = uniform(new Color()),
    edge = uniform(new Color());
  let source, flow;

  function mask(point, flowing) {
    const local = point.sub(pivot.xy);
    const rotated = vec2(
      local.x.mul(move.z).sub(local.y.mul(move.w)),
      local.y.mul(move.z).add(local.x.mul(move.w)),
    );
    const uv = rotated.add(pivot.xy).sub(move.xy).mul(params.x);
    const texel = sampler.sample(uv);
    let noise = texel.r;
    if (flowing) {
      const push = texel.gb.mul(2).sub(1).mul(params.w);
      const a = sampler.sample(uv.sub(push.mul(params.z))).r;
      const b = sampler.sample(uv.sub(push.mul(params.z.add(0.5).fract()))).r;
      noise = mix(a, b, params.z.mul(2).sub(1).abs());
    }
    return smoothstep(0, 1, noise.add(shape.z.mul(2)).sub(1.5).mul(shape.w).add(0.5));
  }

  function node(color, sky, light, flowing) {
    const ray = normalWorldGeometry;
    const elevation = ray.y.abs().max(0.00001);
    const distance = shape.x.sub(cameraPosition.y).mul(ray.y.sign()).div(elevation);
    const fade = smoothstep(pivot.w, pivot.z, elevation).mul(distance.greaterThan(0).select(1, 0));
    const hit = cameraPosition.xz.add(ray.xz.mul(distance));
    const alpha = mask(hit, flowing)
      .max(mask(hit.add(ray.xz.mul(params.y).div(elevation)), flowing))
      .mul(shape.y)
      .mul(fade);
    const shade = mask(hit.add(light.xz.mul(params.y).div(light.y.max(0.1))), flowing)
      .mul(-2.5)
      .exp();
    const facing = ray.dot(light).max(0);
    const body = tint.add(sun.mul(shade.mul(0.75).add(0.25)).mul(facing.pow(4).add(0.35)));
    const glow = edge.mul(facing.pow(12)).mul(alpha.oneMinus()).mul(alpha).mul(2);
    const haze = distance.max(0).mul(-0.000015).exp().oneMinus().mul(aerial);
    return mix(color, mix(body.add(glow), sky, haze), alpha);
  }

  const aerial = uniform(0),
    scratch = new Color();
  function update(layer, resources, world, dir, elapsed) {
    const key = cloudKey(layer);
    if (key !== source || flow !== layer.flow_map) {
      const pixels = coverage(layer, resources);
      const map = layer.flow_map ? flowMap(layer, resources) : null;
      for (let i = 0; i < pixels.length; i++) {
        packed[i * 4] = pixels[i];
        if (map) {
          const j = (((i % side) >> 2) + (i >> 11) * 128) * 2;
          packed[i * 4 + 1] = map[j];
          packed[i * 4 + 2] = map[j + 1];
        }
      }
      source = key;
      flow = layer.flow_map;
      image.needsUpdate = true;
    }
    const angle = degToRad(world.wind.direction);
    const speed = world.wind.speed * layer.wind * world.wind.clouds.layer_scroll;
    const dx = layer.scroll[0] + speed * Math.sin(angle);
    const dz = layer.scroll[1] + speed * Math.cos(angle);
    const spin = -degToRad(layer.spin * elapsed);
    const scale = 1 / (layer.tiling_km * 1000);
    move.value.set(dx * elapsed, dz * elapsed, Math.cos(spin), Math.sin(spin));
    shape.value.set(layer.altitude, layer.opacity, layer.coverage, layer.contrast);
    const phase = (elapsed / layer.flow_period) % 1;
    params.value.set(scale, layer.parallax, phase, flow ? layer.flow_strength * scale : 0);
    const end = Math.sin(degToRad(layer.horizon_fade[1]));
    pivot.value.set(...layer.pivot, Math.max(end + 0.0001, Math.sin(degToRad(layer.horizon_fade[0]))), end);
    const brightness = clamp(dir.y * 6, 0, 1) * Math.min(2, world.lighting.illuminance / 10000);
    tint.value
      .set(layer.sunset_tint)
      .lerp(scratch.set(dir.y > 0 ? layer.day_tint : layer.night_tint), clamp(Math.abs(dir.y) * 4, 0, 1))
      .multiply(scratch.set(layer.tint))
      .multiplyScalar(0.18 + brightness * 0.5);
    sun.value
      .set(layer.sun_tint)
      .multiply(scratch.set(world.lighting.light_color))
      .multiplyScalar(brightness);
    edge.value.set(layer.edge_tint).multiplyScalar(brightness);
    aerial.value = layer.aerial;
    return !!(dx || dz || layer.spin || (flow && layer.flow_strength));
  }

  // One directional light serves the small play area. Sample the sun ray at its target.
  function shadow(layer, dir, [x, y, z]) {
    if (!layer.shadow || dir.y <= 0 || layer.altitude <= y) return 1;
    const distance = (layer.altitude - y) / dir.y;
    x += dir.x * distance - pivot.value.x;
    z += dir.z * distance - pivot.value.y;
    const { x: dx, y: dz, z: c, w: s } = move.value;
    const u = (x * c - z * s + pivot.value.x - dx) * params.value.x;
    const v = (z * c + x * s + pivot.value.y - dz) * params.value.x;
    const at = (u) => Math.floor((u - Math.floor(u)) * side);
    const n = packed[(at(v) * side + at(u)) * 4] / 255;
    const m = MathUtils.smoothstep((n + layer.coverage * 2 - 1.5) * layer.contrast + 0.5, 0, 1);
    return 1 - m * layer.opacity * layer.shadow * MathUtils.smoothstep(dir.y, 0, 0.15);
  }
  return { node, update, shadow, dispose: () => image.dispose() };
}

export function cloudSky(scene, camera) {
  const slices = [];
  const flat = uniform(new Color());
  const light = uniform(new Vector3());
  let base,
    output,
    flowBits = 0;
  const start = layerClock();
  return {
    update(world, resources, sun) {
      if (!slices.length && !world.clouds.enabled && !world.cloud_layers.length) return false;
      const layers = world.cloud_layers.filter((l) => l.enabled && l.opacity > 0);
      const weather = world.clouds;
      if (weather.enabled && weather.density > 0) {
        // Director weather uses a procedural approximation of the desktop cloud volume.
        layers.push({
          ...cloudLayer(),
          altitude: weather.bottom,
          coverage: weather.coverage,
          opacity: Math.min(1, weather.density),
          contrast: 1 + 4 * weather.cloud_type,
          tiling_km: weather.tiling_km,
        });
      }
      const dist = (l) => Math.abs(l.altitude - camera.position.y);
      layers.sort((a, b) => dist(b) - dist(a));
      const active = layers.reduce(
        (bits, layer, i) => (layer.flow_map && layer.flow_strength ? bits | (1 << i) : bits),
        0,
      );
      if (layers.length !== slices.length || scene.backgroundNode !== base || active !== flowBits) {
        flowBits = active;
        output?.dispose();
        base = scene.backgroundNode;
        while (slices.length > layers.length) slices.pop().dispose();
        while (slices.length < layers.length) slices.push(cloudSlice());
        const sky = base?.rgb ?? flat;
        output = layers.length
          ? vec4(
              slices.reduce((rgb, l, i) => l.node(rgb, sky, light, active & (1 << i)), sky),
              1,
            )
          : null;
      }
      if (!output) return false;
      flat.value.set(world.background);
      const dir = light.value.fromArray(world.lighting.light_direction).normalize();
      const elapsed = layerClock() - start;
      let moving = false;
      for (const [i, layer] of layers.entries()) {
        moving = slices[i].update(layer, resources, world, dir, elapsed) || moving;
        sun.intensity *= slices[i].shadow(layer, dir, world.camera.look_at);
      }
      scene.backgroundNode = output;
      return moving;
    },
    dispose() {
      for (const slice of slices) slice.dispose();
      output?.dispose();
    },
  };
}
