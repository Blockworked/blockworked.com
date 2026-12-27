import { rigFrame } from "../public/rig.js";
import { mapSize, animatedTiles, openingClip } from "../public/sprites.js";
import { library } from "../public/model-data.js";
import { imageBlocks } from "../public/image-codec.js";

// Legacy images and embedded model textures can split an RGBA pixel across chunks.
export function hexPixels(chunks) {
  let total = 0;
  const ends = chunks.map((c) => (total += c.length));
  return (offset) => {
    let start = offset * 2;
    let low = 0,
      high = ends.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (ends[mid] <= start) low = mid + 1;
      else high = mid;
    }
    start -= ends[low - 1] ?? 0;
    let hex = chunks[low].slice(start, start + 8);
    while (hex.length < 8) hex += chunks[++low].slice(0, 8 - hex.length);
    return parseInt(hex, 16);
  };
}

// Decode only one block at a time, gathering exact texels for the whole scene.
function gather(image, samples) {
  const offsets = [...samples.keys()].sort((a, b) => a - b);
  let at = 0,
    start = 0;
  const needed = (offset, length) => {
    start = offset;
    return offsets[at] < offset + length;
  };
  for (const block of imageBlocks(image.pixels, image.width * image.height * 4, needed)) {
    const bytes = new DataView(block.buffer, block.byteOffset, block.byteLength);
    while (at < offsets.length && offsets[at] < start + block.byteLength) {
      const offset = offsets[at++];
      samples.set(offset, bytes.getUint32(offset - start));
    }
    if (at === offsets.length) break;
  }
}

// Share the existing gallery and chat preview drawing path. Cap the whole
// cover's sample grid, independent of the number of actors or image sizes.
export function spriteCover(project, plan, resolved) {
  const images = library(project);
  const sampled = new Map(),
    legacy = new Map();
  const count = project.actors.filter((a) =>
    a.components.some((c) => c.visual?.shape === "Image" || c.visual?.tilemap),
  ).length;
  const resolution = Math.floor(Math.sqrt(576 / Math.max(1, count)));
  // Static sprites share a larger sample budget. Give the backdrop more samples
  // than small icons, then merge runs of the same color to bound the SVG size.
  const grids = new Map();
  let samples = 0;
  for (const actor of project.actors) {
    const visual = actor.components.find((c) => c.visual)?.visual;
    if (visual?.shape !== "Image" || actor.components.some((c) => c.animation)) continue;
    const { width, height } = images[visual.path];
    const grid = visual.size.map((n, i) => Math.min(i ? height : width, Math.max(12, Math.ceil(n / 6))));
    grids.set(visual, grid);
    samples += grid[0] * grid[1];
  }
  const reduction = Math.max(1, Math.sqrt(samples / 16384));
  let planning = true;
  function read(path, offset) {
    const image = images[path];
    if (image.pixels[0] === "media1") {
      if (plan) {
        if (!plan.has(path)) plan.set(path, new Map());
        plan.get(path).set(offset, 0);
        return 0;
      }
      return resolved.get(path).get(offset);
    }
    if (image.pixels[0] !== "rgba1") {
      if (planning) return 0;
      if (!legacy.has(path)) legacy.set(path, hexPixels(image.pixels));
      return legacy.get(path)(offset);
    }
    if (!sampled.has(path)) sampled.set(path, new Map());
    const points = sampled.get(path);
    if (planning) {
      points.set(offset, 0);
      return 0;
    }
    return points.get(offset);
  }
  function sprite(shapes, visual, place, sheet, layer, rig) {
    const map = visual.tilemap;
    const path = map?.tileset ?? visual.path;
    const size = map ? mapSize(map) : visual.size;
    const animated = map && animatedTiles(map);
    const item = rig ? { width: resolution, height: resolution } : images[path];
    const data = rig ? rigPixels(images[rig], images, read, resolution) : null;
    if (rig) sheet = null;
    const columns = map?.sheet_columns ?? sheet?.columns ?? 1;
    const rows = map?.sheet_rows ?? sheet?.rows ?? 1;
    const width = item.width / columns,
      height = item.height / rows;
    const grid = grids.get(visual);
    const [nx, ny] = grid
      ? grid.map((n) => Math.max(1, Math.floor(n / reduction)))
      : [Math.min(width * (map?.width ?? 1), resolution), Math.min(height * (map?.height ?? 1), resolution)];
    const { position, rotation, scale, stretch = [1, 1] } = place;
    const dx = (size[0] * scale * stretch[0]) / nx,
      dy = (size[1] * scale * stretch[1]) / ny;
    const pitchX = map ? Math.abs(dx) : dx,
      pitchY = map ? Math.abs(dy) : dy;
    const angle = (rotation[2] * Math.PI) / 180,
      c = Math.cos(angle),
      s = Math.sin(angle);
    const startIndex = shapes?.length;
    let stride = 1;
    const limit = 2048 / Math.max(count, 1) + (nx * ny) / 12;
    for (let j = 0; j < ny; j += stride) {
      let previous;
      const row = ((j + 0.5) * (map?.height ?? 1)) / ny;
      for (let i = 0; i < nx; i += stride) {
        const col = ((i + 0.5) * (map?.width ?? 1)) / nx;
        const cell = map ? map.tiles[Math.floor(row) * map.width + Math.floor(col)] : (sheet?.first ?? 0);
        if (cell < 0) continue;
        const first = animated?.get(cell) ?? cell;
        const y = Math.floor(first / columns) * height + Math.floor((row % 1) * height);
        const x = (first % columns) * width + Math.floor((col % 1) * width);
        const start = (y * item.width + x) * 4;
        const pixel = data ? data.getUint32(start) : read(path, start);
        if ((pixel & 255) < 128) {
          previous = null;
          continue;
        }
        const color = "#" + (pixel >>> 8).toString(16).padStart(6, "0");
        const w = Math.min(stride, nx - i),
          h = Math.min(stride, ny - j);
        if (grid && previous?.[6] === color) {
          previous[0] += (c * pitchX * w) / 2;
          previous[1] += (s * pitchX * w) / 2;
          previous[2] += Math.abs(dx) * w;
          continue;
        }
        const u = pitchX * (i + w / 2 - nx / 2),
          v = pitchY * (ny / 2 - j - h / 2);
        previous = [
          position[0] + c * u - s * v,
          position[1] + s * u + c * v,
          Math.abs(dx) * w,
          Math.abs(dy) * h,
          rotation[2],
          "Rect",
          color,
          layer,
        ];
        shapes.push(previous);
      }
      // Reuse a subset of the planned samples for noisy images.
      if (grid && shapes && shapes.length - startIndex > limit) {
        shapes.length = startIndex;
        stride *= 2;
        j = -stride;
      }
    }
    // A small overlap closes SVG antialiasing gaps at card size.
    if (grid && shapes) {
      for (let i = startIndex; i < shapes.length; i++) {
        const row = shapes[i];
        for (let j = 0; j < 4; j++) {
          if (j >= 2) row[j] += Math.min(2, row[j] / 3);
          row[j] = Math.round(row[j] * 100) / 100;
        }
      }
    }
  }

  if (plan || Object.values(images).some((item) => item.pixels?.[0] === "rgba1")) {
    for (const actor of project.actors) {
      const get = (key) => actor.components.find((c) => c.component === key);
      const visual = get("Look")?.visual;
      if (get("Render")?.visible === false || !(visual?.shape === "Image" || visual?.tilemap)) continue;
      const spec = get("Animation")?.animation;
      sprite(null, visual, get("Place").placement, spec && openingClip(spec).sheet, 0, spec?.rig);
    }
    for (const [id, points] of sampled) gather(images[id], points);
  }
  planning = false;
  return sprite;
}

// Composite into the cover's fixed sample grid, independent of bone count.
function rigPixels(rig, images, read, size) {
  const frame = rigFrame(rig, images);
  const result = new Uint8ClampedArray(size * size * 4);
  for (const [i, x, y, a, b, c, d, tw, th, r, g, blue, alpha] of rig.setup) {
    const id = frame.ids[i],
      image = images[id];
    const det = a * d - b * c;
    if (Math.abs(det) < 1e-8 || alpha <= 0) continue;
    for (let row = 0; row < size; row++) {
      const v = frame.y - y + (0.5 - (row + 0.5) / size) * frame.height;
      for (let col = 0; col < size; col++) {
        const u = frame.x - x + ((col + 0.5) / size - 0.5) * frame.width;
        const tx = Math.floor((0.5 + (d * u - c * v) / (det * (tw || image.width))) * image.width);
        const ty = Math.floor((0.5 + (b * u - a * v) / (det * (th || image.height))) * image.height);
        if (tx < 0 || tx >= image.width || ty < 0 || ty >= image.height) continue;
        const src = (ty * image.width + tx) * 4,
          dest = (row * size + col) * 4;
        const pixel = read(id, src);
        if ((pixel & 255) * alpha < 128) continue;
        result[dest] = (pixel >>> 24) * r;
        result[dest + 1] = ((pixel >>> 16) & 255) * g;
        result[dest + 2] = ((pixel >>> 8) & 255) * blue;
        result[dest + 3] = 255;
      }
    }
  }
  return new DataView(result.buffer);
}
