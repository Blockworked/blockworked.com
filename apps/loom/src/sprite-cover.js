import { library, unpack } from "../public/model-data.js";

// Share the existing gallery and chat preview drawing path. Cap the whole
// cover's sample grid, independent of the number of actors or image sizes.
export function spriteCover(project) {
  const images = library(project);
  const decoded = new Map();
  const count = project.actors.filter((a) => a.components.some((c) => c.visual?.shape === "Image")).length;
  const resolution = Math.floor(Math.sqrt(576 / Math.max(1, count)));
  return (shapes, visual, place, sheet, layer) => {
    const { path, size } = visual;
    const item = images[path];
    if (!decoded.has(path)) decoded.set(path, unpack(item.pixels, Uint8Array));
    const data = decoded.get(path);
    const { columns = 1, rows = 1, first = 0 } = sheet ?? {};
    const width = item.width / columns,
      height = item.height / rows;
    const nx = Math.min(width, resolution),
      ny = Math.min(height, resolution);
    const { position, rotation, scale, stretch = [1, 1] } = place;
    const dx = (size[0] * scale * stretch[0]) / nx,
      dy = (size[1] * scale * stretch[1]) / ny;
    const angle = (rotation[2] * Math.PI) / 180,
      c = Math.cos(angle),
      s = Math.sin(angle);
    for (let j = 0; j < ny; j++) {
      const y = ((first / columns) | 0) * height + Math.floor(((j + 0.5) * height) / ny);
      const offset = (y * item.width + (first % columns) * width) * 4;
      for (let i = 0; i < nx; i++) {
        const start = offset + Math.floor(((i + 0.5) * width) / nx) * 4;
        if (data[start + 3] < 128) continue;
        const color =
          "#" + [...data.subarray(start, start + 3)].map((b) => b.toString(16).padStart(2, "0")).join("");
        const u = dx * (i + 0.5 - nx / 2),
          v = dy * (ny / 2 - j - 0.5);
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
