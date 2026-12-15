import { rigFrame } from "../public/rig.js";
import { mapSize, animatedTiles } from "../public/sprites.js";
import { library, unpack } from "../public/model-data.js";

// Share the existing gallery and chat preview drawing path. Cap the whole
// cover's sample grid, independent of the number of actors or image sizes.
export function spriteCover(project) {
  const images = library(project);
  const decoded = new Map();
  const count = project.actors.filter((a) =>
    a.components.some((c) => c.visual?.shape === "Image" || c.visual?.tilemap),
  ).length;
  const resolution = Math.floor(Math.sqrt(576 / Math.max(1, count)));
  const read = (path) => {
    if (!decoded.has(path)) decoded.set(path, unpack(images[path].pixels, Uint8Array));
    return decoded.get(path);
  };
  return (shapes, visual, place, sheet, layer, rig) => {
    const map = visual.tilemap;
    const path = map?.tileset ?? visual.path;
    const size = map ? mapSize(map) : visual.size;
    const animated = map && animatedTiles(map);
    const item = rig ? { width: resolution, height: resolution } : images[path];
    const data = rig ? rigPixels(images[rig], images, read, resolution) : read(path);
    if (rig) sheet = null;
    const columns = map?.sheet_columns ?? sheet?.columns ?? 1;
    const rows = map?.sheet_rows ?? sheet?.rows ?? 1;
    const width = item.width / columns,
      height = item.height / rows;
    const nx = Math.min(width * (map?.width ?? 1), resolution),
      ny = Math.min(height * (map?.height ?? 1), resolution);
    const { position, rotation, scale, stretch = [1, 1] } = place;
    const dx = (size[0] * scale * stretch[0]) / nx,
      dy = (size[1] * scale * stretch[1]) / ny;
    const pitchX = map ? Math.abs(dx) : dx,
      pitchY = map ? Math.abs(dy) : dy;
    const angle = (rotation[2] * Math.PI) / 180,
      c = Math.cos(angle),
      s = Math.sin(angle);
    for (let j = 0; j < ny; j++) {
      const row = ((j + 0.5) * (map?.height ?? 1)) / ny;
      for (let i = 0; i < nx; i++) {
        const col = ((i + 0.5) * (map?.width ?? 1)) / nx;
        const cell = map ? map.tiles[Math.floor(row) * map.width + Math.floor(col)] : (sheet?.first ?? 0);
        if (cell < 0) continue;
        const first = animated?.get(cell) ?? cell;
        const y = Math.floor(first / columns) * height + Math.floor((row % 1) * height);
        const x = (first % columns) * width + Math.floor((col % 1) * width);
        const start = (y * item.width + x) * 4;
        if (data[start + 3] < 128) continue;
        const color =
          "#" + [...data.subarray(start, start + 3)].map((b) => b.toString(16).padStart(2, "0")).join("");
        const u = pitchX * (i + 0.5 - nx / 2),
          v = pitchY * (ny / 2 - j - 0.5);
        shapes.push([
          position[0] + c * u - s * v,
          position[1] + s * u + c * v,
          Math.abs(dx),
          Math.abs(dy),
          rotation[2],
          "Rect",
          color,
          layer,
        ]);
      }
    }
  };
}

// Composite into the cover's fixed sample grid, independent of bone count.
function rigPixels(rig, images, read, size) {
  const frame = rigFrame(rig, images);
  const result = new Uint8ClampedArray(size * size * 4);
  for (const [i, x, y, a, b, c, d, tw, th, r, g, blue, alpha] of rig.setup) {
    const id = frame.ids[i],
      image = images[id],
      source = read(id);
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
        if (source[src + 3] * alpha < 128) continue;
        result[dest] = source[src] * r;
        result[dest + 1] = source[src + 1] * g;
        result[dest + 2] = source[src + 2] * blue;
        result[dest + 3] = 255;
      }
    }
  }
  return result;
}
