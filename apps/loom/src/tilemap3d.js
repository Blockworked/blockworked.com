import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Plane,
  Sphere,
  SRGBColorSpace,
  Vector3,
} from "three/webgpu";
import { library, unpack } from "../public/model-data.js";
import { animatedTiles, mapSize } from "../public/sprites.js";

// Like the desktop mesh, top-left sheet rows descend along local Y. The
// bounds include empty cells so a new map can still be framed and painted.
export function tileGeometry(map) {
  const [w, h] = mapSize(map);
  const [tw, th] = map.tile_size;
  const geo = new BufferGeometry();
  const positions = [],
    normals = [],
    indices = [];
  for (let i = 0; i < map.tiles.length; i++) {
    if (map.tiles[i] < 0) continue;
    const l = (i % map.width) * tw - w / 2,
      r = l + tw;
    const t = h / 2 - Math.floor(i / map.width) * th,
      b = t - th;
    const j = positions.length / 3;
    positions.push(l, t, 0, l, b, 0, r, b, 0, r, t, 0);
    normals.push(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1);
    indices.push(j, j + 1, j + 2, j, j + 2, j + 3);
  }
  geo.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute("normal", new BufferAttribute(new Float32Array(normals), 3));
  geo.setAttribute("uv", new BufferAttribute(new Float32Array((positions.length / 3) * 2), 2));
  geo.setIndex(indices);
  geo.boundingBox = new Box3(new Vector3(-w / 2, -h / 2, 0), new Vector3(w / 2, h / 2, 0));
  geo.boundingSphere = geo.boundingBox.getBoundingSphere(new Sphere());
  return geo;
}

export function animateTiles(geo, map, time) {
  const frames = animatedTiles(map, time);
  let offset = 0,
    changed = false;
  const uv = geo.attributes.uv;
  const shown = (geo.userData.shown ??= []);
  const cols = map.sheet_columns,
    rows = map.sheet_rows;
  for (const tile of map.tiles) {
    if (tile < 0) continue;
    const n = frames.get(tile) ?? tile;
    if (shown[offset / 8] !== n) {
      const l = (n % cols) / cols,
        t = Math.floor(n / cols) / rows;
      const r = l + 1 / cols,
        b = t + 1 / rows;
      uv.array.set([l, t, l, b, r, b, r, t], offset);
      shown[offset / 8] = n;
      changed = true;
    }
    offset += 8;
  }
  if (changed) uv.needsUpdate = true;
  return changed;
}

export function tileSheets() {
  const cache = new Map();
  function texture(id, resources, mode) {
    const key = mode + id;
    const image = library({ plugin_resources: resources })[id];
    if (!image?.pixels) throw Error("Missing texture. Choose an image in Assets.");
    let sheet = cache.get(key);
    const prev = sheet?.image;
    if (
      prev &&
      prev !== image &&
      (prev.width !== image.width ||
        prev.height !== image.height ||
        prev.pixels.length !== image.pixels.length ||
        prev.pixels.some((s, i) => s !== image.pixels[i]))
    ) {
      sheet.tex.dispose();
      cache.delete(key);
      sheet = null;
    }
    if (!sheet) {
      const tex = new DataTexture(unpack(image.pixels, Uint8Array), image.width, image.height);
      if (mode === "tiles") tex.colorSpace = SRGBColorSpace;
      else {
        // Tangent vectors are linear data. Primitives use bottom-up UVs.
        if (mode === "bottom") {
          tex.repeat.y = -1;
          tex.offset.y = 1;
        }
        tex.generateMipmaps = true;
        tex.magFilter = LinearFilter;
        tex.minFilter = LinearMipmapLinearFilter;
      }
      tex.needsUpdate = true;
      cache.set(key, (sheet = { tex }));
    }
    sheet.image = image;
    sheet.used = true;
    return sheet.tex;
  }
  return {
    texture: (map, resources) => texture(map.tileset, resources, "tiles"),
    normal: (id, resources, topDown) => texture(id, resources, topDown ? "top" : "bottom"),
    prune(dispose = false) {
      for (const [id, sheet] of cache) {
        if (!sheet.used || dispose) {
          sheet.tex.dispose();
          cache.delete(id);
        }
        sheet.used = false;
      }
    },
  };
}

export function applySheet(mesh, map, tex) {
  mesh.geometry.userData.map = tex;
  mesh.geometry.userData.tileset = true;
  mesh.userData.modelPath = map.tileset;
  Object.assign(mesh.material, { map: tex, side: DoubleSide, alphaTest: 0.5 });
  // Avoid issuing empty GPU draws while the grid is still blank.
  mesh.material.visible = mesh.geometry.index.count > 0;
}

export function tileGrid(map) {
  const [w, h] = mapSize(map),
    [tw, th] = map.tile_size;
  const lines = [];
  for (let x = 0; x <= map.width; x++) {
    const at = x * tw - w / 2;
    lines.push(at, -h / 2, 0, at, h / 2, 0);
  }
  for (let y = 0; y <= map.height; y++) {
    const at = y * th - h / 2;
    lines.push(-w / 2, at, 0, w / 2, at, 0);
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(new Float32Array(lines), 3));
  const grid = new LineSegments(
    geo,
    new LineBasicMaterial({
      color: 0x80bfff,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      opacity: 0.65,
    }),
  );
  grid.renderOrder = 3;
  return grid;
}

// Intersect the mathematical plane rather than the visible triangles. A
// brush can start in an empty cell and work from either side of the map.
export function tilePoint(ray, mesh, map) {
  if (!mesh?.visible || Math.abs(mesh.matrixWorld.determinant()) < 1e-10) return null;
  const local = ray.clone().applyMatrix4(new Matrix4().copy(mesh.matrixWorld).invert());
  if (Math.abs(local.direction.z) < 1e-7) return null;
  const at = local.intersectPlane(new Plane(new Vector3(0, 0, 1)), new Vector3());
  if (!at) return null;
  const col = Math.floor(map.width / 2 + at.x / map.tile_size[0]);
  const row = Math.floor(map.height / 2 - at.y / map.tile_size[1]);
  return col >= 0 && col < map.width && row >= 0 && row < map.height ? [col, row] : null;
}
