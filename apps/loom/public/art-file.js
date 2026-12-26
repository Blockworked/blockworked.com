// Desktop reads the same private PNG chunk and glTF extras. Other viewers use the baked art.
import { validateDrawing, validateModelSource } from "./art-source.js";
import { positionPrecision, unpack } from "./model-data.js";

const generator = "Blockloom model builder";
const chunk = 0x626c4172; // blAr
const utf8 = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let i = 0; i < 8; i++) byte = (byte >>> 1) ^ (byte & 1 ? 0xedb88320 : 0);
  return byte;
});

function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255];
  return ~crc >>> 0;
}

function pngSource(buffer, { width, height }) {
  const view = new DataView(buffer);
  if (
    buffer.byteLength < 45 ||
    view.getUint32(0) !== 0x89504e47 ||
    view.getUint32(4) !== 0x0d0a1a0a ||
    view.getUint32(12) !== 0x49484452 ||
    view.getUint32(buffer.byteLength - 8) !== 0x49454e44 ||
    view.getUint32(16) !== width ||
    view.getUint32(20) !== height
  )
    return {};
  for (let i = 8; i + 12 <= buffer.byteLength;) {
    const length = view.getUint32(i);
    const type = view.getUint32(i + 4);
    if (type === 0x49454e44 || i + 12 + length > buffer.byteLength) break;
    if (type === chunk) {
      if (
        length > 12 * 1024 * 1024 ||
        crc32(new Uint8Array(buffer, i + 4, length + 4)) !== view.getUint32(i + 8 + length)
      )
        break;
      const drawing = JSON.parse(decoder.decode(new Uint8Array(buffer, i + 8, length)));
      validateDrawing({ drawing, width, height });
      return { drawing };
    }
    i += length + 12;
  }
  return {};
}

function glbSource(buffer, size) {
  const view = new DataView(buffer);
  const word = (i) => view.getUint32(i, true);
  const length = word(12);
  const end = 20 + length;
  if (
    word(0) !== 0x46546c67 ||
    word(4) !== 2 ||
    word(8) !== size ||
    word(16) !== 0x4e4f534a ||
    length > 65536 ||
    length % 4 ||
    word(end + 4) !== 0x004e4942 ||
    word(end) + end + 8 !== size
  )
    return {};
  const root = JSON.parse(decoder.decode(new Uint8Array(buffer, 20, length)));
  if (
    root?.asset?.generator !== generator ||
    root.asset.version !== "2.0" ||
    root.buffers?.[0]?.byteLength !== word(end)
  )
    return {};
  const builder = root.extras?.blockloomModel;
  validateModelSource(builder);
  return { builder };
}

export async function readArtSource(file, data) {
  // A missing or damaged recipe leaves the already decoded asset usable.
  try {
    if (/\.png$/i.test(file.name) && file.size <= 32 * 1024 * 1024 && data.width && data.height)
      return pngSource(await file.arrayBuffer(), data);
    if (/\.glb$/i.test(file.name) && data.scale)
      return glbSource(await file.slice(0, 65536 + 28).arrayBuffer(), file.size);
  } catch {
    return {};
  }
  return {};
}

export async function readModelFile(file) {
  const { importGeometry, bakeModel } = await import("./renderer3d.js");
  const decoded = await importGeometry(file.name, await file.arrayBuffer());
  const { builder } = await readArtSource(file, decoded);
  if (!builder) return decoded;
  return { ...bakeModel(builder), builder };
}

async function drawingFile(item, canvas) {
  validateDrawing({ drawing: item.drawing, width: canvas.width, height: canvas.height });
  const png = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!png || png.size < 12) throw Error("PNG encoding failed: try a smaller drawing.");
  const json = utf8.encode(JSON.stringify(item.drawing));
  const bytes = new Uint8Array(json.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, json.length);
  view.setUint32(4, chunk);
  bytes.set(json, 8);
  view.setUint32(8 + json.length, crc32(bytes.subarray(4, -4)));
  return new Blob([png.slice(0, -12), bytes, png.slice(-12)], { type: "image/png" });
}

function modelFile({ builder, model, scale }) {
  validateModelSource(builder);
  if (!model.normals) throw Error("Model normals missing: open the model builder and save the model again.");
  const positions = unpack(model.positions, Int16Array);
  const normals = unpack(model.normals, Int8Array);
  const colors = unpack(model.colors, Uint8Array);
  const indices = unpack(model.indices, Uint16Array);
  const count = positions.length / 3;
  const stride = 40;
  const bytes = new Uint8Array(count * stride + Math.ceil(indices.byteLength / 4) * 4);
  const view = new DataView(bytes.buffer);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    const offset = i * stride;
    // The project normalizes each axis independently. Undo that transform for the GLB.
    const normal = scale.map((size, axis) => normals[3 * i + axis] / size);
    const length = Math.hypot(...normal) || 1;
    for (let axis = 0; axis < 3; axis++) {
      const index = 3 * i + axis;
      const p = Math.fround((positions[index] * scale[axis]) / positionPrecision);
      min[axis] = Math.min(min[axis], p);
      max[axis] = Math.max(max[axis], p);
      view.setFloat32(offset + 4 * axis, p, true);
      view.setFloat32(offset + 12 + 4 * axis, normal[axis] / length, true);
      view.setFloat32(offset + 24 + 4 * axis, colors[index] / 255, true);
    }
    view.setFloat32(offset + 36, 1, true);
  }
  for (let i = 0; i < indices.length; i++) view.setUint16(count * stride + 2 * i, indices[i], true);
  const doc = {
    asset: { version: "2.0", generator },
    extras: { blockloomModel: builder },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [
      { primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, material: 0 }] },
    ],
    materials: [{ pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.75 } }],
    buffers: [{ byteLength: bytes.length }],
    bufferViews: [
      { buffer: 0, byteLength: count * stride, byteStride: stride, target: 34962 },
      { buffer: 0, byteOffset: count * stride, byteLength: indices.byteLength, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count, type: "VEC3", min, max },
      { bufferView: 0, byteOffset: 12, componentType: 5126, count, type: "VEC3" },
      { bufferView: 0, byteOffset: 24, componentType: 5126, count, type: "VEC4" },
      { bufferView: 1, componentType: 5123, count: indices.length, type: "SCALAR" },
    ],
  };
  const json = utf8.encode(JSON.stringify(doc));
  const end = 20 + Math.ceil(json.length / 4) * 4;
  const header = new Uint8Array(end + 8);
  const write = new DataView(header.buffer);
  write.setUint32(0, 0x46546c67, true);
  write.setUint32(4, 2, true);
  write.setUint32(8, header.length + bytes.length, true);
  write.setUint32(12, end - 20, true);
  write.setUint32(16, 0x4e4f534a, true);
  header.set(json, 20);
  header.fill(32, 20 + json.length, end);
  write.setUint32(end, bytes.length, true);
  write.setUint32(end + 4, 0x004e4942, true);
  return new Blob([header, bytes], { type: "model/gltf-binary" });
}

export async function downloadArt(item, canvas) {
  const file = item.builder ? modelFile(item) : await drawingFile(item, canvas);
  download(item.name, item.builder ? ".glb" : ".png", file);
}

export function downloadSvg(name, drawing) {
  const { width, height, shapes, background } = drawing;
  if (![width, height].every((n) => Number.isInteger(n) && n >= 1 && n <= 8192))
    throw Error("Invalid canvas: resize the drawing before exporting.");
  validateDrawing({ drawing, width, height });
  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" stroke-linecap="round" stroke-linejoin="round">`,
  ];
  if (background) lines.push(`<image width="${width}" height="${height}" href="${background}"/>`);
  // Geometry, hex colors and the embedded PNG have passed the drawing schema.
  for (const shape of shapes) {
    const { points, fill, stroke, opacity, kind } = shape;
    const [[x, y], end] = points;
    if (points.length === 1) {
      lines.push(`<circle cx="${x}" cy="${y}" r="${shape.width / 2}" fill="${stroke}" fill-opacity="${opacity}"/>`);
      continue;
    }
    const [x2, y2] = end;
    const w = Math.abs(x2 - x), h = Math.abs(y2 - y);
    const style = `fill="${fill ?? "none"}" stroke="${stroke ?? "none"}" stroke-width="${shape.width}" fill-opacity="${opacity}" stroke-opacity="${opacity}"`;
    if (kind === "rect")
      lines.push(`<rect x="${Math.min(x, x2)}" y="${Math.min(y, y2)}" width="${w}" height="${h}" ${style}/>`);
    else if (kind === "ellipse")
      lines.push(`<ellipse cx="${(x + x2) / 2}" cy="${(y + y2) / 2}" rx="${w / 2}" ry="${h / 2}" ${style}/>`);
    else if (kind === "polygon") lines.push(`<polygon points="${points.join(" ")}" ${style}/>`);
    else lines.push(`<polyline points="${points.join(" ")}" ${style}/>`);
  }
  lines.push("</svg>");
  download(name, ".svg", new Blob([lines.join("\n")], { type: "image/svg+xml" }));
}

function download(title, ext, file) {
  const link = document.createElement("a");
  const name = title.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_");
  link.download = name.toLowerCase().endsWith(ext) ? name : name + ext;
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
