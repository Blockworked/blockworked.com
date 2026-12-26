import { totalArea } from "./limits.js";
import { imageBlocks } from "./image-codec.js";
import { rigFrame } from "./rig.js";
import { openingClip, mapSize, tileCell, animatedTiles } from "./sprites.js";
import { library, unpack } from "./model-data.js";

// Pack decoded sprites contiguously. One atlas and one instanced draw preserve
// actor layering without a texture switch for each image.
const atlasWidth = 4096;
// Keep all 24 bits of address precision when a sheet starts past 16 megapixels.
const address = (n) => (n < 16777216 ? n : 16777215 - n);
// Blockloom's smoke puffs: at most 16, each a 64 by 64 grid in one atlas
// row after the sprites, rewritten as they drift.
const smokeRows = 16;
const smokeSize = 64;

function atlas(scene, previous) {
  const assets = library(scene);
  const used = new Set();
  const rigs = new Map();
  for (const actor of scene.actors) {
    for (const { visual, animation } of actor.components) {
      const id = visual?.tilemap?.tileset ?? visual?.path;
      if (assets[id]?.pixels) used.add(id);
      const rig = assets[animation?.rig];
      if (rig && !rigs.has(animation.rig)) {
        const frame = rigFrame(rig, assets);
        for (const region of frame.ids) used.add(region);
        rigs.set(animation.rig, { ...frame, setup: rig.setup });
      }
    }
  }
  // Reimport assigns a new ID. Ordinary actor edits reuse the GPU texture.
  if (previous && used.size === previous.offsets.size && [...used].every((id) => previous.offsets.has(id))) {
    previous.rigs = rigs;
    return previous;
  }
  let area = 0;
  const offsets = new Map();
  for (const id of used) {
    const { width, height } = assets[id];
    offsets.set(id, { offset: area, width, height });
    area += width * height;
  }
  if (area > totalArea) throw Error("Sprite budget exceeded. Remove unused images.");
  const smokeRow = Math.ceil(area / atlasWidth);
  const height = smokeRow + smokeRows;
  const data = new Uint8Array(atlasWidth * height * 4);
  for (const [id, { offset, width, height }] of offsets) {
    const { pixels } = assets[id];
    if (pixels[0] === "rgba1") {
      let at = offset * 4;
      for (const bytes of imageBlocks(pixels, width * height * 4)) {
        data.set(bytes, at);
        at += bytes.length;
      }
    } else data.set(unpack(pixels, Uint8Array), offset * 4);
  }
  return { offsets, data, height, rigs, smokeRow };
}

function coordinates(a, atlas, index, frame = 0) {
  const image = atlas.offsets.get(a.image);
  if (!image) return [0, 0, 0, 0];
  const spec = a.actor.components.find((c) => c.component === "Animation")?.animation;
  const sheet = spec && (spec.clips[index] ?? openingClip(spec)).sheet;
  const cols = sheet?.columns ?? 1,
    rows = sheet?.rows ?? 1;
  const cell = (sheet?.first ?? 0) + Math.min(frame, (sheet?.count ?? 1) - 1);
  const w = image.width / cols,
    h = image.height / rows;
  return [
    address(image.offset + (cell % cols) * w + Math.floor(cell / cols) * h * image.width),
    image.width,
    w * a.flipX,
    h * a.flipY,
  ];
}

// Blockloom 2D. World and clip space use +Y up, with positive Z rotation counterclockwise.
// The same geometry drives picking, the editor and play. No project code or paths enter shaders.
// A Sprite's order adds 0.01 a step, and Y-sort at most 0.004 either way
// among actors sharing a depth and order, lower on screen in front, as on
// the desktop.
function ySort(visible) {
  const groups = new Map();
  for (const a of visible) {
    if (!a.sprite?.y_sort || !Number.isFinite(a.y)) continue;
    const key = a.depth + 0 + "/" + a.sprite.order;
    groups.get(key)?.push(a) ?? groups.set(key, [a]);
  }
  for (const members of groups.values()) {
    const heights = [...new Set(members.map((a) => a.y + 0))].sort((p, q) => q - p);
    if (heights.length < 2) continue;
    const step = 0.008 / (heights.length - 1);
    for (const a of members) a.depth += -0.004 + heights.indexOf(a.y + 0) * step;
  }
  for (const a of visible) if (a.sprite) a.depth += Math.max(-40, Math.min(40, a.sprite.order)) * 0.01;
}
function shape(actor) {
  let placement, visual, render, rig, sprite, parallax;
  for (const c of actor.components) {
    if (c.component === "Animation") rig = c.animation.rig;
    if (c.component === "Place") placement = c.placement;
    if (c.component === "Look") visual = c.visual;
    if (c.component === "Render") render = c;
    if (c.component === "Sprite") sprite = c.sprite;
    if (c.component === "Parallax") parallax = c.parallax;
  }
  if (!placement || render?.visible === false || !visual) return;
  const circle = visual.shape === "Circle";
  const map = visual.tilemap;
  if (!map && !circle && visual.shape !== "Rect" && visual.shape !== "Image") return;
  const [x, y, z] = placement.position;
  const angle = (placement.rotation[2] * Math.PI) / 180;
  const [sx, sy] = placement.stretch ?? [1, 1];
  const size = map ? mapSize(map) : visual.size;
  // A running sprite pop squashes and stretches the drawn size only.
  const [px, py] = actor.pop ?? [1, 1];
  const w = (circle ? visual.radius : size[0] / 2) * Math.abs(sx * placement.scale) * px;
  const h = (circle ? visual.radius : size[1] / 2) * Math.abs(sy * placement.scale) * py;
  if (!(w > 0 && h > 0)) return;
  return {
    actor,
    rig,
    x,
    y,
    w,
    h,
    c: Math.cos(angle),
    s: Math.sin(angle),
    circle,
    depth: z + (render?.layer ?? 0),
    color: visual.color ?? "#FFFFFF",
    image: visual.path,
    map,
    placement,
    flipX: map ? 1 : Math.sign(sx * placement.scale) * (sprite?.flip_x ? -1 : 1),
    flipY: map ? 1 : Math.sign(sy * placement.scale) * (sprite?.flip_y ? -1 : 1),
    sprite,
    parallax,
  };
}

/** Everything drawn, back to front. A Blockloom trail's ghost copies its
 * actor where it stood, or the last seen copy of an actor since deleted
 * (`known`), and draws just behind what it copies. */
function shapes(scene, known) {
  const visible = [];
  for (const actor of scene.actors) {
    const item = shape(actor);
    if (item) visible.push(item);
  }
  ySort(visible);
  for (const g of scene.ghosts ?? []) {
    const [of, x, y, z, angle, scale, sx, sy, frame, clip, alpha, color] = g;
    const source = known?.get(of) ?? scene.actors.find((a) => a.id === of);
    if (!source) continue;
    const placement = { position: [x, y, z], rotation: [0, 0, angle], scale, stretch: [sx, sy, 1] };
    const item = shape({
      id: source.id,
      components: source.components.map((c) => (c.component === "Place" ? { component: "Place", placement } : c)),
      sprite: frame < 0 ? undefined : frame,
      spriteClip: clip < 0 ? undefined : clip,
    });
    if (!item || item.rig) continue;
    item.depth -= 1e-4;
    item.parallax = undefined;
    item.ghost = { alpha, color };
    visible.push(item);
  }
  // Desktop draws a puff as a sprite four radii across, its foot where it
  // was puffed, at the puff's depth.
  for (const [index, [, x, y, z, radius]] of (scene.smoke?.list ?? []).entries())
    visible.push({ smoke: index, x, y: y + radius, w: radius * 2, h: radius * 2, c: 1, s: 0, circle: false, depth: z });
  return visible.sort((a, b) => a.depth - b.depth);
}

export function pickActor(scene, x, y) {
  return hit(shapes(scene), x, y);
}

function hit(items, x, y) {
  for (let i = items.length - 1; i >= 0; i--) {
    const a = items[i];
    if (a.ghost || a.smoke !== undefined) continue;
    for (const [wx, wy] of a.copies ?? [[a.x, a.y]]) {
      const dx = x - wx,
        dy = y - wy;
      const u = (a.c * dx + a.s * dy) / a.w;
      const v = (a.c * dy - a.s * dx) / a.h;
      if (a.map) {
        const cell = tileCell(a.map, a.placement, a.x + dx, a.y + dy);
        if (cell && a.map.tiles[cell[1] * a.map.width + cell[0]] >= 0) return a.actor;
        continue;
      }
      if (a.circle ? u * u + v * v <= 1 : Math.max(Math.abs(u), Math.abs(v)) <= 1) return a.actor;
    }
  }
  return null;
}

function rgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [((value >>> 16) & 255) / 255, ((value >>> 8) & 255) / 255, (value & 255) / 255];
}

const mix = (from, to, t) => from.map((v, i) => v + (to[i] - v) * t);
// A lightning flash `[level, pulse, color]` washes the background towards its
// color in linear light, as desktop's `flash_environment` does.
export function flashed(background, flash) {
  if (!flash) return background;
  const [level, pulse, color] = flash;
  const wash = Math.min(1, Math.max(0, level * Math.min(pulse / 6, 1) * 0.6));
  const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const encode = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  return mix(background.map(linear), rgb(color).map(linear), wash).map(encode);
}
// Rust's round: halves away from zero.
const round = (v) => Math.sign(v) * Math.round(Math.abs(v));

/** Where a Blockloom parallax layer draws against the camera, as desktop's
 * ParallaxSpec::drawn_at with the camera as both how far it has moved and
 * where it is, plus the neighbour copies a wrapped axis repeats into and how
 * far the layer fades towards the background. */
export function parallaxLayer(a, camera) {
  const { scroll, wrap, dim } = a.parallax;
  const size = [a.w * 2, a.h * 2];
  const at = [a.x, a.y].map((authored, axis) => {
    let v = authored + camera[axis] * (1 - scroll[axis]);
    if (wrap[axis] && size[axis] > 1e-3) v -= size[axis] * round((v - camera[axis]) / size[axis]);
    return v;
  });
  const copies = [at];
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++)
      if ((i || j) && (wrap[0] || !i) && (wrap[1] || !j)) {
        const u = i * size[0],
          v = j * size[1];
        copies.push([at[0] + u * a.c - v * a.s, at[1] + v * a.c + u * a.s]);
      }
  const far = (Math.abs(1 - scroll[0]) + Math.abs(1 - scroll[1])) / 2;
  return { copies, dim: Math.min(1, Math.max(0, dim * Math.min(far, 1))) };
}

// Each instance carries a center, half extents, rotation, shape, stroke, color and projection.
const sizes = [4, 4, 4, 2, 4, 4];
const stride = sizes.reduce((a, b) => a + b);
const strideBytes = stride * 4;
const selectedInk = [1, 0.62, 0.11];
const axes = [
  [0.35, 0.72, 0.36],
  [0.9, 0.28, 0.3],
];

const none = [0, 0, 0, 0];
// A previous cell of [1, 0, 0, 0] multiplies a texture by the color and
// opacity: a parallax dim or a trail's ghost.
const tinted = [1, 0, 0, 0];
// Samples between texels, as desktop's smoke sprite does.
const smooth = [2, 0, 0, 0];
export class Batch {
  data = new Float32Array(stride * 256);

  add(x, y, w, h, c, s, circle, line, color, opacity, uv = none, previous = none) {
    const offset = this.count++ * stride;
    if (offset === this.data.length) {
      const grown = new Float32Array(offset * 2);
      grown.set(this.data);
      this.data = grown;
    }
    this.data.set(
      [
        x,
        y,
        w,
        h,
        c,
        s,
        +circle,
        line,
        color[0],
        color[1],
        color[2],
        opacity,
        2 / this.width,
        2 / this.height,
        ...uv,
        ...previous,
      ],
      offset,
    );
  }

  grid(zoom, center) {
    // Mirror the native editor's ten subdivisions and origin axes.
    const luminance = this.background.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    const ink =
      luminance[0] * 0.2126 + luminance[1] * 0.7152 + luminance[2] * 0.0722 > 0.35 ? [0, 0, 0] : [1, 1, 1];
    let spacing = zoom;
    while (spacing < 8) spacing *= 10;
    // Keep the dense end of each zoom interval from overpowering small sprites.
    const minor = Math.min(0.16, spacing / 120);
    for (let axis = 0; axis < 2; axis++) {
      const offset = center[axis] * zoom;
      const half = (axis ? this.height : this.width) / 2;
      const start = Math.ceil((offset - half) / spacing);
      const count = Math.ceil((2 * half) / spacing);
      for (let i = 0; i <= count; i++) {
        const index = start + i;
        const pos = index * spacing - offset;
        const color = index === 0 ? axes[axis] : ink;
        const alpha = index === 0 ? 0.9 : index % 10 === 0 ? 0.28 : minor;
        this.add(
          axis ? 0 : pos,
          axis ? pos : 0,
          axis ? this.width / 2 : 0.5,
          axis ? 0.5 : this.height / 2,
          1,
          0,
          false,
          0,
          color,
          alpha,
        );
      }
    }
  }

  skeleton(actor, x, y, w, h) {
    const frame = this.atlas.rigs.get(actor.rig);
    if (!frame) return;
    const sx = (2 * w * actor.flipX) / frame.width;
    const sy = (2 * h * actor.flipY) / frame.height;
    const rotate = (u, v) => [actor.c * sx * u - actor.s * sy * v, actor.s * sx * u + actor.c * sy * v];
    for (const [i, u, v, a, b, c, d, tw, th, r, g, blue, alpha] of actor.actor.rigPose ?? frame.setup) {
      const image = this.atlas.offsets.get(frame.ids[i]);
      if (!image || alpha <= 0) continue;
      const [dx, dy] = rotate(u - frame.x, v - frame.y);
      // A slot can shear under a scaled parent. Store its second axis in the
      // otherwise unused crossfade field so all parts stay in the same batch.
      this.add(
        x + dx,
        y + dy,
        (tw || image.width) / 2,
        (th || image.height) / 2,
        ...rotate(a, b),
        -2,
        0,
        [r, g, blue],
        alpha,
        [address(image.offset), image.width, image.width, image.height],
        [...rotate(c, d), 0, 0],
      );
    }
  }

  tiles(a, x, y, w, h, editing, tint, opacity = 1) {
    const m = a.map,
      image = this.atlas.offsets.get(m.tileset);
    if (!image) return;
    const tw = image.width / m.sheet_columns,
      th = image.height / m.sheet_rows;
    const dx = w / m.width,
      dy = h / m.height;
    const animated = animatedTiles(m, a.actor.tileTime);
    const pos = (u, v) => [x + u * a.c - v * a.s, y + v * a.c + u * a.s];
    for (let i = 0; i < m.tiles.length; i++) {
      const id = m.tiles[i];
      if (id < 0) continue;
      const cell = animated.get(id) ?? id;
      const u = ((i % m.width) * 2 + 1 - m.width) * dx * a.flipX;
      const v = (m.height - 1 - Math.floor(i / m.width) * 2) * dy * a.flipY;
      const offset =
        image.offset + (cell % m.sheet_columns) * tw + Math.floor(cell / m.sheet_columns) * th * image.width;
      this.add(
        ...pos(u, v),
        dx,
        dy,
        a.c,
        a.s,
        -1,
        0,
        tint ?? selectedInk,
        opacity,
        [address(offset), image.width, tw * a.flipX, th * a.flipY],
        tint ? tinted : none,
      );
    }
    if (editing) {
      const ink = [0.65, 0.76, 0.86];
      if (dx > 3)
        for (let col = 1; col < m.width; col++)
          this.add(...pos(col * 2 * dx - w, 0), 0.5, h, a.c, a.s, false, 0, ink, 0.48);
      if (dy > 3)
        for (let row = 1; row < m.height; row++)
          this.add(...pos(0, row * 2 * dy - h), w, 0.5, a.c, a.s, false, 0, ink, 0.48);
    }
  }

  /** Writes the puffs' grey and alpha into the atlas's smoke rows when they
   * or the atlas change; `smokeDirty` asks the device to upload them. */
  smoke(smoke) {
    if (smoke === this.smokeShown && this.atlas === this.smokeAtlas) return;
    this.smokeShown = smoke;
    this.smokeAtlas = this.atlas;
    const start = this.atlas.smokeRow * atlasWidth * 4;
    const rows = this.atlas.data.subarray(start, start + smokeRows * atlasWidth * 4);
    rows.fill(0);
    const alpha = smoke?.alpha ?? [];
    for (let i = 0; i < alpha.length; i++) {
      rows[i * 4] = rows[i * 4 + 1] = rows[i * 4 + 2] = 100;
      rows[i * 4 + 3] = alpha[i];
    }
    this.smokeDirty = true;
  }

  // Pick the last rendered frame, including moving actors and wrapped scenery.
  pick(u, v) {
    if (!this.items || !(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return;
    const x = this.center[0] + ((u - 0.5) * this.width) / this.zoom;
    const y = this.center[1] - ((v - 0.5) * this.height) / this.zoom;
    return hit(this.items, x, y)?.id;
  }

  fill(scene, { center = [0, 0], zoom = 1, grid, selected, painting, editing }, width, height) {
    if (!(Number.isFinite(zoom) && zoom > 0)) throw new Error("Invalid zoom: reset the view");
    if (!this.atlas || this.resources !== scene.plugin_resources || this.actors !== scene.actors) {
      this.actors = scene.actors;
      this.resources = scene.plugin_resources;
      this.atlas = atlas(scene, this.atlas);
    }
    this.width = width;
    this.height = height;
    this.count = 0;
    this.background = flashed(rgb(scene.world.background), scene.flash);
    if (grid) this.grid(zoom, center);
    let outline;
    // Keep a deleted actor's look while its trail's ghosts fade.
    const known = new Map(scene.actors.map((a) => [a.id, a]));
    for (const [of] of scene.ghosts ?? []) if (!known.has(of) && this.seen?.has(of)) known.set(of, this.seen.get(of));
    this.seen = known;
    this.smoke(scene.smoke);
    this.center = center;
    this.zoom = zoom;
    this.items = shapes(scene, known);
    for (const a of this.items) {
      // Desktop's editor shows parallax layers where they stand.
      const layer = a.parallax && !editing ? parallaxLayer(a, center) : undefined;
      const dim = layer?.dim ?? 0;
      a.copies = layer?.copies ?? [[a.x, a.y]];
      for (const [index, [wx, wy]] of a.copies.entries()) {
        const x = (wx - center[0]) * zoom,
          y = (wy - center[1]) * zoom;
        const w = a.w * zoom,
          h = a.h * zoom;
        if (
          !a.rig &&
          (Math.abs(x) > width / 2 + Math.abs(a.c) * w + Math.abs(a.s) * h + 2 ||
            Math.abs(y) > height / 2 + Math.abs(a.s) * w + Math.abs(a.c) * h + 2)
        )
          continue;
        if (a.smoke !== undefined) {
          const row = address((this.atlas.smokeRow + a.smoke) * atlasWidth);
          this.add(x, y, w, h, 1, 0, false, 0, [1, 1, 1], 1, [row, smokeSize, smokeSize, smokeSize], smooth);
          continue;
        }
        const fade = a.actor.spriteFade;
        // Desktop mixes a flat color, or the white a texture multiplies, towards the background.
        // A ghost takes its trail's color at its own fading alpha.
        const tint = a.ghost ? rgb(a.ghost.color) : dim > 0 ? mix([1, 1, 1], this.background, dim) : undefined;
        const opacity = a.ghost ? a.ghost.alpha : (fade?.[2] ?? 1);
        if (a.rig) this.skeleton(a, x, y, w, h);
        else if (a.map) this.tiles(a, x, y, w, h, painting && selected === a.actor.id, tint, opacity);
        else
          this.add(
            x,
            y,
            w,
            h,
            a.c,
            a.s,
            a.circle,
            0,
            a.image ? (tint ?? rgb(a.color)) : a.ghost ? tint : mix(rgb(a.color), this.background, dim),
            opacity,
            a.image
              ? coordinates(
                  a,
                  this.atlas,
                  a.actor.spriteClip ?? (a.actor.sprite === undefined ? undefined : 0),
                  a.actor.sprite,
                )
              : undefined,
            a.image && fade ? coordinates(a, this.atlas, fade[0], fade[1]) : tint && a.image ? tinted : undefined,
          );
        if (a.actor.id === selected && !index && !a.ghost) outline = [x, y, w, h, a.c, a.s, a.circle];
      }
    }
    if (outline) this.add(...outline, 1, selectedInk, 1);
  }
}

const wgsl = `
@group(0) @binding(0) var sprites: texture_2d<f32>;
struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) local: vec2f,
  @location(1) shape: vec4f,
  @location(2) color: vec4f,
  @location(3) @interpolate(flat) uv: vec4f,
  @location(4) @interpolate(flat) previous: vec4f,
}

@vertex fn vertex(@builtin(vertex_index) i: u32, @location(0) rect: vec4f,
    @location(1) style: vec4f, @location(2) color: vec4f, @location(3) projection: vec2f, @location(4) uv: vec4f, @location(5) previous: vec4f) -> Vertex {
  let corner = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0;
  let p = corner * (rect.zw + vec2f(select(1.0 + style.w,0.,style.z<0.)));
  let yAxis = select(vec2f(-style.y, style.x), previous.xy, style.z < -1.5);
  let rotated = mat2x2f(style.xy, yAxis) * p;
  return Vertex(vec4f((rect.xy + rotated) * projection, 0.0, 1.0), p, vec4f(rect.zw, style.zw), color, uv,previous);
}

fn texelAt(uv:vec4f, at:vec2f) -> vec4f {
    let texel=clamp(at,vec2f(0.),abs(uv.zw)-1.);
    let base=i32(uv.x);
    let index=u32(select(base,16777215-base,base<0)) + u32(texel.x) + u32(texel.y)*u32(uv.y);
    return textureLoad(sprites,vec2u(index%4096u,index/4096u),0);
}
fn sampleCell(uv:vec4f, p:vec2f) -> vec4f {
    return texelAt(uv,floor(abs(uv.zw)*0.5+p*uv.zw*vec2f(0.5,-0.5)));
}
fn sampleSmooth(uv:vec4f, p:vec2f) -> vec4f {
    let at=abs(uv.zw)*0.5+p*uv.zw*vec2f(0.5,-0.5)-0.5;
    let t=floor(at);
    let f=at-t;
    let below=mix(texelAt(uv,t),texelAt(uv,t+vec2f(1.,0.)),f.x);
    let above=mix(texelAt(uv,t+vec2f(0.,1.)),texelAt(uv,t+vec2f(1.,1.)),f.x);
    return mix(below,above,f.y);
}
@fragment fn fragment(v: Vertex) -> @location(0) vec4f {
  let edge = abs(v.local) - v.shape.xy;
  let ellipse = length(v.local / v.shape.xy) - 1.0;
  let d = select(max(edge.x, edge.y), ellipse, v.shape.z > 0.0);
  let width = max(fwidth(d), 0.000001);
  let filled = 0.5 - d / width;
  let stroke = 0.5 + v.shape.w / max(length(dpdx(v.local)), 0.000001) - abs(d) / width;
  let coverage = select(clamp(select(filled, stroke, v.shape.w > 0.0), 0.0, 1.0),1.,v.shape.z<0.);
  var ink = v.color;
  if (v.uv.y > 0.) {
    let p=v.local/v.shape.xy;
    ink=sampleCell(v.uv,p);
    if(v.shape.z < -1.5){ ink *= v.color; }
    else if(v.previous.x>1.5){ ink=sampleSmooth(v.uv,p); }
    else if(v.previous.y>0.){
      let old=sampleCell(v.previous,p);
      let weights=vec2f((1.-v.color.a)*ink.a,v.color.a*old.a);
      let alpha=weights.x+weights.y;
      ink=vec4f((ink.rgb*weights.x+old.rgb*weights.y)/max(alpha,0.000001),alpha);
    }
    else if(v.previous.x>0.5){ ink*=v.color; }
  }
  return vec4f(ink.rgb, ink.a * coverage);
}
`;

async function webGPU(canvas, adapter, fail) {
  const device = await adapter.requestDevice();
  let context;
  try {
    const format = navigator.gpu.getPreferredCanvasFormat();
    const module = device.createShaderModule({ code: wgsl });
    let offset = 0;
    const attributes = sizes.map((n, shaderLocation) => {
      const attribute = { shaderLocation, offset, format: "float32x" + n };
      offset += n * 4;
      return attribute;
    });
    const blend = { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" };
    const pipeline = await device.createRenderPipelineAsync({
      layout: "auto",
      vertex: {
        module,
        entryPoint: "vertex",
        buffers: [{ arrayStride: strideBytes, stepMode: "instance", attributes }],
      },
      fragment: {
        module,
        entryPoint: "fragment",
        targets: [
          { format, blend: { color: blend, alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" } } },
        ],
      },
      primitive: { topology: "triangle-strip" },
    });
    context = canvas.getContext("webgpu");
    context.configure({ device, format, alphaMode: "opaque" });
    device.lost.then((info) => {
      if (info.reason !== "destroyed") fail();
    });
    device.addEventListener("uncapturederror", fail);
    let buffer, texture, current, group;
    return {
      backend: "WebGPU",
      limit: device.limits.maxTextureDimension2D,
      draw(batch) {
        if (current !== batch.atlas) {
          current = batch.atlas;
          texture?.destroy();
          const size = [atlasWidth, current.height];
          texture = device.createTexture({
            size,
            format: "rgba8unorm",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
          });
          device.queue.writeTexture({ texture }, current.data, { bytesPerRow: atlasWidth * 4 }, size);
          group = device.createBindGroup({
            layout: pipeline.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: texture.createView() }],
          });
        }
        if (batch.smokeDirty) {
          batch.smokeDirty = false;
          device.queue.writeTexture(
            { texture, origin: [0, current.smokeRow] },
            current.data,
            { offset: current.smokeRow * atlasWidth * 4, bytesPerRow: atlasWidth * 4 },
            [atlasWidth, smokeRows],
          );
        }
        if (!buffer || buffer.size < batch.data.byteLength) {
          buffer?.destroy();
          buffer = device.createBuffer({
            size: batch.data.byteLength,
            usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
          });
        }
        if (batch.count) device.queue.writeBuffer(buffer, 0, batch.data, 0, batch.count * stride);
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: context.getCurrentTexture().createView(),
              loadOp: "clear",
              storeOp: "store",
              clearValue: [...batch.background, 1],
            },
          ],
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.setVertexBuffer(0, buffer);
        pass.draw(4, batch.count);
        pass.end();
        device.queue.submit([encoder.finish()]);
      },
      destroy() {
        device.removeEventListener("uncapturederror", fail);
        context.unconfigure();
        texture?.destroy();
        buffer?.destroy();
        device.destroy();
      },
    };
  } catch (error) {
    device.destroy();
    throw error;
  }
}

const glVertex = `#version 300 es
layout(location=0) in vec4 rect;
layout(location=1) in vec4 style;
layout(location=2) in vec4 tint;
layout(location=3) in vec2 projection;
layout(location=4) in vec4 sprite;
layout(location=5) in vec4 prior;
flat out vec4 previous;
flat out vec4 uv;
out vec2 local;
out vec4 shape;
out vec4 color;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  local = corner * (rect.zw + (style.z<0. ? 0. : 1.0 + style.w));
  vec2 axisY = style.z < -1.5 ? prior.xy : vec2(-style.y, style.x);
  vec2 rotated = mat2(style.xy, axisY) * local;
  gl_Position = vec4((rect.xy + rotated) * projection, 0.0, 1.0);
  shape = vec4(rect.zw, style.zw);
  color = tint;
  uv = sprite;
  previous=prior;
}`;

const glFragment = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D sprites;
flat in highp vec4 previous;
flat in highp vec4 uv;
in vec2 local;
in vec4 shape;
in vec4 color;
out vec4 outputColor;
vec4 texelAt(vec4 coords, vec2 at) {
    vec2 texel=clamp(at,vec2(0.),abs(coords.zw)-1.);
    int base=int(coords.x);
    int index=(base<0 ? 16777215-base : base)+int(texel.x)+int(texel.y)*int(coords.y);
    return texelFetch(sprites,ivec2(index%4096,index/4096),0);
}
vec4 sampleCell(vec4 coords, vec2 p) {
    return texelAt(coords,floor(abs(coords.zw)*0.5 + p*coords.zw*vec2(0.5,-0.5)));
}
vec4 sampleSmooth(vec4 coords, vec2 p) {
    vec2 at=abs(coords.zw)*0.5 + p*coords.zw*vec2(0.5,-0.5) - 0.5;
    vec2 t=floor(at);
    vec2 f=at-t;
    vec4 below=mix(texelAt(coords,t),texelAt(coords,t+vec2(1.,0.)),f.x);
    vec4 above=mix(texelAt(coords,t+vec2(0.,1.)),texelAt(coords,t+vec2(1.,1.)),f.x);
    return mix(below,above,f.y);
}
void main() {
  vec2 edge = abs(local) - shape.xy;
  float ellipse = length(local / shape.xy) - 1.0;
  float d = shape.z > 0.0 ? ellipse : max(edge.x, edge.y);
  float width = max(fwidth(d), 0.000001);
  float filled = 0.5 - d / width;
  float stroke = 0.5 + shape.w / max(length(dFdx(local)), 0.000001) - abs(d) / width;
  float coverage = shape.z<0. ? 1. : clamp(shape.w > 0.0 ? stroke : filled, 0.0, 1.0);
  vec4 ink=color;
  if (uv.y > 0.) {
    vec2 p=local/shape.xy;
    ink=sampleCell(uv,p);
    if(shape.z < -1.5) { ink *= color; }
    else if(previous.x>1.5) { ink=sampleSmooth(uv,p); }
    else if(previous.y>0.) {
      vec4 old=sampleCell(previous,p);
      vec2 weights=vec2((1.-color.a)*ink.a,color.a*old.a);
      float alpha=weights.x+weights.y;
      ink=vec4((ink.rgb*weights.x+old.rgb*weights.y)/max(alpha,0.000001),alpha);
    }
    else if(previous.x>0.5) { ink *= color; }
  }
  outputColor = vec4(ink.rgb, ink.a * coverage);
}`;

function webGL(canvas, fail) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false });
  if (!gl) throw new Error("Game View unavailable: enable WebGPU or WebGL2 and reload");
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, glVertex],
    [gl.FRAGMENT_SHADER, glFragment],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    throw new Error("Game View shader failed: update the browser and reload");
  }
  gl.useProgram(program);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  let offset = 0;
  sizes.forEach((n, i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, n, gl.FLOAT, false, strideBytes, offset);
    gl.vertexAttribDivisor(i, 1);
    offset += n * 4;
  });
  canvas.addEventListener("webglcontextlost", fail);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  let current,
    allocated = 0;
  return {
    backend: "WebGL2",
    limit: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
    draw(batch) {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.clearColor(...batch.background, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (!batch.count) return;
      if (current !== batch.atlas) {
        current = batch.atlas;
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          atlasWidth,
          current.height,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          current.data,
        );
      }
      if (batch.smokeDirty) {
        batch.smokeDirty = false;
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          current.smokeRow,
          atlasWidth,
          smokeRows,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          current.data,
          current.smokeRow * atlasWidth * 4,
        );
      }
      if (allocated < batch.data.byteLength) {
        allocated = batch.data.byteLength;
        gl.bufferData(gl.ARRAY_BUFFER, allocated, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, batch.data, 0, batch.count * stride);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, batch.count);
    },
    destroy() {
      canvas.removeEventListener("webglcontextlost", fail);
      gl.deleteBuffer(buffer);
      gl.deleteTexture(texture);
      gl.useProgram(null);
      gl.deleteProgram(program);
    },
  };
}

export async function createRenderer(canvas, world) {
  if (world?.mode === "ThreeD") return (await import("./renderer3d.js")).createScene(canvas);
  const batch = new Batch();
  let destroyed = false;
  let failure;
  const fail = () => {
    if (destroyed || failure) return;
    failure = new Error("Game View lost the graphics device: reload to retry");
    canvas.dispatchEvent(new CustomEvent("renderererror", { detail: failure }));
  };
  let renderer;
  try {
    if (navigator.gpu) {
      // The first cold Vulkan probe may return null, like the GPUI host's.
      const adapter = (await navigator.gpu.requestAdapter()) ?? (await navigator.gpu.requestAdapter());
      if (adapter) renderer = await webGPU(canvas, adapter, fail);
    }
  } catch {
    // An adapter can be present even if the device or shader is unavailable.
  }
  renderer ??= webGL(canvas, fail);
  return {
    backend: renderer.backend,
    pick(event) {
      const rect = canvas.getBoundingClientRect();
      return batch.pick((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
    },
    draw(scene, options = {}) {
      if (destroyed) return;
      if (failure) throw failure;
      const width = canvas.clientWidth,
        height = canvas.clientHeight;
      if (!width || !height) return;
      const scale =
        Math.min(window.devicePixelRatio, renderer.limit / Math.max(width, height)) *
        (scene.world?.render?.scale ?? 1);
      const w = Math.max(1, Math.round(width * scale)),
        h = Math.max(1, Math.round(height * scale));
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      batch.fill(scene, options, width, height);
      renderer.draw(batch);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      renderer.destroy();
    },
  };
}
