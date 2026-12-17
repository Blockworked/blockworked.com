import { cloudSky } from "./cloud-sky.js";
import { denoise } from "./ray-filter.js";
import { gradingActive, whiteBalance } from "./grading.js";
import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  CineonToneMapping,
  Color,
  HemisphereLight,
  MathUtils,
  Matrix3,
  Vector2,
  Vector3,
  LinearToneMapping,
  NeutralToneMapping,
  NoToneMapping,
  ReinhardToneMapping,
  RenderPipeline,
} from "three/webgpu";
import {
  Fn,
  normalWorld,
  normalWorldGeometry,
  rand,
  screenCoordinate,
  smoothstep,
  step,
  cameraPosition,
  fog,
  luminance,
  mix,
  pass,
  positionWorld,
  uniform,
  uv,
  vec3,
  vec4,
} from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";

const toneMapping = {
  Reinhard: ReinhardToneMapping,
  AcesFitted: ACESFilmicToneMapping,
  Filmic: CineonToneMapping,
  AgX: AgXToneMapping,
  Neutral: NeutralToneMapping,
};

// Same three-stop gradient and low-sun band as blockloom-core/shaders/sky.wesl.
// Evaluate it directly for the view and surface reflections. Neither a cubemap
// nor an offscreen pass is needed, and changing stops only writes uniforms.
function gradientSky(scene) {
  const top = uniform(new Color()),
    middle = uniform(new Color()),
    bottom = uniform(new Color());
  const warm = uniform(new Color()),
    sun = uniform(new Vector2()),
    warmth = uniform(0);
  const offset = uniform(0),
    soft = uniform(0.4),
    dither = uniform(0);
  const ambient = new HemisphereLight();
  scene.add(ambient);
  function gradient(dir) {
    const h = dir.y.sub(offset);
    const stop = h.greaterThanEqual(0).select(top, bottom);
    const sky = mix(middle, stop, smoothstep(0, soft, h.abs()));
    const band = h.abs().negate().div(soft.mul(0.35)).exp();
    const flat = dir.xz.div(dir.xz.length().max(1e-6));
    const facing = flat.dot(sun).mul(0.325).add(0.675);
    return mix(sky, warm, band.mul(facing).mul(warmth).clamp());
  }
  const noise = rand(screenCoordinate)
    .add(rand(screenCoordinate.yx.add(17)))
    .sub(1);
  const background = vec4(gradient(normalWorldGeometry).mul(noise.mul(dither).add(1)).min(60000), 1);
  // Three samples the same environment with a reflection direction and with
  // the world normal. Approximate diffuse irradiance with the two hemispheres.
  const environment = Fn((builder) => {
    const dir = builder.context.getUV();
    const hemispheres = mix(bottom, top, dir.y.sub(offset).mul(0.5).add(0.5).clamp());
    const light = mix(hemispheres, middle, soft.mul(0.5));
    if (dir === normalWorld) return vec3(0);
    return mix(gradient(dir), light, builder.context.getTextureLevel().pow(2));
  })();
  return {
    update({ sky, lighting }) {
      const g = sky.gradient;
      const [x, y, z] = lighting.light_direction;
      const elevation = y / Math.hypot(x, y, z);
      const low = (1 - MathUtils.smoothstep(elevation, 0.1, 0.5)) * MathUtils.smoothstep(elevation, -0.2, 0);
      sun.value.set(x, z).normalize();
      warmth.value = g.warmth * low;
      offset.value = g.horizon_offset;
      soft.value = g.softness;
      dither.value = g.dither ? 2 / 255 : 0;
      // Browser light units use the default 1000-nit sky as reference white.
      const scale = Math.min(60000, (g.brightness * 2 ** sky.exposure) / 1000);
      top.value.set(g.top).multiplyScalar(scale);
      middle.value.set(g.middle).multiplyScalar(scale);
      bottom.value.set(g.bottom).multiplyScalar(scale);
      warm.value.set(g.warm_color).multiplyScalar(scale);
      ambient.visible = sky.lighting;
      ambient.intensity = Math.PI * sky.ambient_dimmer;
      ambient.color.copy(top.value).lerp(middle.value, g.softness * 0.5);
      ambient.groundColor.copy(bottom.value).lerp(middle.value, g.softness * 0.5);
      scene.backgroundNode = sky.background ? background : null;
      scene.environmentNode = sky.reflections ? environment : null;
    },
    hide() {
      ambient.visible = false;
      scene.backgroundNode = scene.environmentNode = null;
    },
    dispose() {
      scene.remove(ambient);
      ambient.dispose();
      background.dispose();
      environment.dispose();
    },
  };
}

function heightFog() {
  const base = uniform(0),
    falloff = uniform(0),
    distance = uniform(1),
    start = uniform(0),
    color = uniform(new Color());
  const ray = positionWorld.sub(cameraPosition);
  const length = ray.length().max(0.0001);
  const span = length.sub(start).max(0);
  // Integrate exponential height density from the near cutoff to the surface.
  // Near-horizontal rays approach the density at the first sample.
  const delta = ray.y.mul(falloff).mul(span).div(length);
  const top = positionWorld.y.max(cameraPosition.y.add(ray.y.mul(start).div(length)));
  const low = base.sub(top).mul(falloff).add(delta.abs()).clamp(-40, 40).exp();
  const slope = delta.abs().max(0.0001);
  const density = low.mul(slope.negate().exp().oneMinus()).div(slope);
  const factor = density.mul(span).mul(-Math.log(20)).div(distance).exp().oneMinus();
  const node = fog(color, factor);
  const active = uniform(0);
  const update = (settings) => {
    active.value = settings.enabled ? 1 : 0;
    if (!settings.enabled) return null;
    base.value = settings.base_height;
    falloff.value = settings.falloff;
    distance.value = settings.distance;
    start.value = settings.start;
    color.value.set(settings.day_color);
    return node;
  };
  return { update, transmission: factor.mul(active).oneMinus() };
}

function pipeline(renderer, scene, camera, glow, byLuminance, filter) {
  const scenePass = pass(scene, camera);
  const primary = scenePass.getTextureNode();
  const source = filter ? denoise(scenePass, primary) : primary;
  const chain = new RenderPipeline(renderer);
  const saturation = uniform(1),
    contrast = uniform(1),
    vignette = uniform(0),
    balance = uniform(new Matrix3()),
    lift = uniform(new Vector3()),
    gamma = uniform(new Vector3(1, 1, 1)),
    gain = uniform(new Vector3(1, 1, 1)),
    toe = uniform(0),
    shoulder = uniform(0);
  const blur = glow ? bloom(source) : null;
  let rgb = blur ? source.rgb.add(blur.rgb) : source.rgb;
  // The desktop's grade (post.wesl): white balance, contrast in log space
  // around middle grey, lift, gain and gamma, then saturation.
  rgb = balance.mul(rgb).max(0);
  rgb = rgb.div(0.18).pow(vec3(contrast)).mul(0.18);
  rgb = rgb.mul(gain).add(lift.mul(rgb.clamp(0, 1).oneMinus()));
  rgb = rgb.max(0).pow(vec3(1).div(gamma));
  rgb = mix(vec3(luminance(rgb)), rgb, saturation).max(0);
  // Then the tone shape: a toe below middle grey, a shoulder above it.
  const v = rgb.max(0);
  const t = v.div(0.18);
  const weight = t.mul(t).mul(t.mul(-2).add(3)).oneMinus();
  const low = t.pow(weight.mul(toe).add(1)).mul(0.18);
  const over = v.sub(0.18);
  const high = over.div(over.mul(shoulder).add(1)).add(0.18);
  rgb = mix(low, high, step(0.18, v));
  if (byLuminance) rgb = rgb.div(luminance(rgb).add(1));
  const shade = uv().sub(0.5).length().mul(1.414214).pow(2).mul(vignette).oneMinus();
  chain.outputNode = vec4(rgb.mul(shade), source.a);
  return {
    glow,
    byLuminance,
    filter,
    draw(post) {
      saturation.value = post.grading.saturation;
      contrast.value = post.grading.contrast;
      vignette.value = post.vignette_strength;
      balance.value.fromArray(whiteBalance(post.grading));
      lift.value.fromArray(post.grading.lift);
      gamma.value.fromArray(post.grading.gamma);
      gain.value.fromArray(post.grading.gain);
      toe.value = post.tone.toe;
      shoulder.value = post.tone.shoulder;
      if (blur) {
        blur.threshold.value = post.bloom_threshold;
        blur.strength.value = post.bloom_intensity;
        blur.radius.value = post.bloom_scatter;
        blur.smoothWidth.value = Math.max(0.0001, post.bloom_knee * post.bloom_threshold);
      }
      chain.render();
    },
    dispose() {
      blur?.dispose();
      scenePass.dispose();
      chain.dispose();
    },
  };
}

export function createEnvironment(renderer, scene, camera) {
  const haze = heightFog();
  const clouds = cloudSky(scene, camera);
  let fx, sky;
  return {
    transmission: haze.transmission,
    draw(world, filter, resources, sun) {
      const {
        post,
        fog: { height },
      } = world;
      if (world.sky.kind === "Gradient") (sky ??= gradientSky(scene)).update(world);
      else {
        sky?.hide();
        scene.backgroundNode = null;
      }
      const moving = clouds.update(world, resources, sun);
      scene.fogNode = haze.update(height);
      renderer.toneMappingExposure = 2 ** (9.7 - post.exposure_ev);
      renderer.toneMapping =
        toneMapping[post.tonemapping] ?? (post.exposure_ev === 9.7 ? NoToneMapping : LinearToneMapping);
      const byLuminance = post.tonemapping === "ReinhardLuminance";
      const glow = post.bloom_enabled && post.bloom_intensity > 0;
      if (
        !filter &&
        !glow &&
        !byLuminance &&
        !post.vignette_strength &&
        !gradingActive(post)
      ) {
        fx?.dispose();
        fx = null;
        renderer.render(scene, camera);
        return moving;
      }
      if (!fx || fx.glow !== glow || fx.byLuminance !== byLuminance || fx.filter !== filter) {
        fx?.dispose();
        fx = pipeline(renderer, scene, camera, glow, byLuminance, filter);
      }
      fx.draw(post);
      return moving;
    },
    dispose() {
      clouds.dispose();
      sky?.dispose();
      fx?.dispose();
    },
  };
}
