// A stackless hierarchy in local space. Rigid motion only updates the
// instance table, so rotating or moving a model never rebuilds its tree.
import { Box3, Vector3 } from "three/webgpu";
const leafSize = 6;
export const maxTriangles = 65536;
export const rowWidth = 1024;

export function packGeometry(geometry) {
  const position = geometry.attributes.position;
  const index = geometry.index?.array;
  const size = (index?.length ?? position.count) / 3;
  if (!size || size > maxTriangles) return null;
  // One RGB24 integer fits exactly in a float. Reuse the fourth channel
  // of each position so painted models, terrain and voxels retain their color.
  const colors = geometry.attributes.color;
  const uv = geometry.userData.map && geometry.attributes.uv;
  const byte = (value) => Math.round(Math.min(1, Math.max(0, value)) * 255);
  function tint(t, i) {
    if (!colors) return 0xffffff;
    const v = vertex(t, i);
    return byte(colors.getX(v)) + 256 * byte(colors.getY(v)) + 65536 * byte(colors.getZ(v));
  }
  const ids = Uint32Array.from({ length: size }, (_, i) => i);
  const centres = new Float32Array(3 * size);
  const vertex = (t, i) => (index ? index[3 * t + i] : 3 * t + i);
  const point = new Vector3();
  const bytes = [];
  const get = (t, i) => point.fromBufferAttribute(position, vertex(t, i));
  for (let t = 0; t < size; t++)
    for (let i = 0; i < 3; i++) {
      const p = get(t, i);
      for (let axis = 0; axis < 3; axis++) centres[3 * t + axis] += p.getComponent(axis) / 3;
    }
  function write(start, end) {
    const bounds = new Box3();
    for (let k = start; k < end; k++) for (let i = 0; i < 3; i++) bounds.expandByPoint(get(ids[k], i));
    const at = bytes.length;
    const count = end - start;
    bytes.push(...bounds.min.toArray(), 0, ...bounds.max.toArray(), count <= leafSize ? count : 0);
    if (count <= leafSize) {
      for (let k = start; k < end; k++) {
        const t = ids[k];
        const a = get(t, 0).clone();
        bytes.push(
          ...a.toArray(), tint(t, 0),
          ...get(t, 1).sub(a).toArray(), tint(t, 1),
          ...get(t, 2).sub(a).toArray(), tint(t, 2),
        );
        // Textured triangles carry two more texels with three UV pairs.
        if (uv) {
          for (let i = 0; i < 3; i++) {
            const v = vertex(t, i);
            bytes.push(uv.getX(v), uv.getY(v));
          }
          bytes.push(0, 0);
        }
      }
    } else {
      const span = bounds.getSize(point);
      const axis = span.x > span.y ? (span.x > span.z ? 0 : 2) : span.y > span.z ? 1 : 2;
      ids.subarray(start, end).sort((a, b) => centres[3 * a + axis] - centres[3 * b + axis]);
      const mid = start + Math.floor(count / 2);
      write(start, mid);
      write(mid, end);
    }
    // Relative jump (texels) to the sibling or the end of the object.
    bytes[at + 3] = (bytes.length - at) / 4;
  }
  write(0, size);
  geometry.userData.rayFaces = ids;
  geometry.userData.rayVersion = position.version;
  geometry.userData.rayUv = uv?.version;
  return new Float32Array(bytes);
}

// Sampled rigs keep their topology. Refit bounds bottom-up without sorting.
export function refitGeometry(geo) {
  const pos = geo.attributes.position;
  const { rayTree: data, rayFaces } = geo.userData;
  const uv = geo.userData.map && geo.attributes.uv;
  const moved = pos.version !== geo.userData.rayVersion;
  const animated = geo.userData.rayUv !== uv?.version;
  if (!moved && !animated) return false;
  geo.userData.rayUv = uv?.version;
  geo.userData.rayVersion = pos.version;
  const stride = geo.userData.map ? 20 : 12;
  const vertices = pos.array,
    index = geo.index?.array;
  let cursor = 0;
  function refit(at) {
    const count = data[at + 7],
      first = at + 8;
    if (count === 0) {
      const second = refit(first),
        end = refit(second);
      if (!moved) return end;
      for (let axis = 0; axis < 3; axis++) {
        data[at + axis] = Math.min(data[first + axis], data[second + axis]);
        data[at + 4 + axis] = Math.max(data[first + 4 + axis], data[second + 4 + axis]);
      }
      return end;
    }
    if (moved) {
      data.fill(Infinity, at, at + 3);
      data.fill(-Infinity, at + 4, at + 7);
    }
    for (let n = 0; n < count; n++) {
      const triangle = rayFaces[cursor++] * 3;
      const dst = first + stride * n;
      for (let v = 0; v < 3; v++) {
        const vertex = index ? index[triangle + v] : triangle + v;
        const offset = vertex * 3;
        if (animated) {
          data[dst + 12 + 2 * v] = uv.getX(vertex);
          data[dst + 13 + 2 * v] = uv.getY(vertex);
        }
        if (!moved) continue;
        for (let axis = 0; axis < 3; axis++) {
          const x = vertices[offset + axis];
          data[dst + 4 * v + axis] = v === 0 ? x : x - data[dst + axis];
          data[at + axis] = Math.min(data[at + axis], x);
          data[at + 4 + axis] = Math.max(data[at + 4 + axis], x);
        }
      }
    }
    return first + count * stride;
  }
  refit(0);
  return true;
}
