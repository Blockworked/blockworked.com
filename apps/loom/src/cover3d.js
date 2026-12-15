// Project a bounded opening-frame illustration for the gallery and chat cards.
// Only math runs in the Worker. No GPU, project scripts or external resources.
import { Vector3 } from "three/src/math/Vector3.js";
import { Euler } from "three/src/math/Euler.js";
import { Quaternion } from "three/src/math/Quaternion.js";

const vec = (a) => new Vector3(...a);
const near = 0.02;
const round = (n) => Math.round(Math.max(-1e6, Math.min(1e6, n)) * 10) / 10;

function clip(points) {
  let last = points.at(-1);
  const out = [];
  for (const point of points) {
    if (point.z >= near !== last.z >= near) {
      out.push(last.clone().lerp(point, (near - last.z) / (point.z - last.z)));
    }
    if (point.z >= near) out.push(point);
    last = point;
  }
  return out;
}

export function cover3D({ actors, world }) {
  const { camera, lighting, background } = world;
  const eye = vec(camera.position);
  const forward = vec(camera.look_at).sub(eye).normalize();
  const right = forward
    .clone()
    .cross(new Vector3(0, 1, 0))
    .normalize();
  if (!right.lengthSq()) right.x = 1;
  const up = right.clone().cross(forward);
  const sun = vec(lighting.light_direction).normalize();
  const focal = (270 * camera.zoom) / Math.tan(Math.PI / 8);
  const faces = [];
  for (const a of actors) {
    const get = (key) => a.components.find((c) => c.component === key);
    if (get("Render")?.visible === false) continue;
    const { color, shape, size, radius, height = 0 } = get("Look").visual;
    const { position, scale, rotation, stretch = [1, 1, 1] } = get("Place").placement;
    const orientation = new Quaternion().setFromEuler(new Euler(...rotation.map((v) => (v * Math.PI) / 180)));
    const center = vec(position).sub(eye);
    const transform = (p) =>
      p.multiply(vec(stretch)).multiplyScalar(scale).applyQuaternion(orientation).add(center);
    function face(vertices, normal) {
      const points = clip(vertices.map((v) => new Vector3(v.dot(right), -v.dot(up), v.dot(forward))));
      if (points.length < 3) return;
      const intensity =
        lighting.ambient_brightness / 125 + (Math.max(0, normal.dot(sun)) * lighting.illuminance) / 14000;
      const fill =
        "#" +
        color
          .slice(1)
          .match(/../g)
          .map((c) =>
            Math.min(255, Math.round(parseInt(c, 16) * Math.sqrt(intensity)))
              .toString(16)
              .padStart(2, "0"),
          )
          .join("");
      const corners = points.map((p) => [round((p.x * focal) / p.z), round((p.y * focal) / p.z)]);
      const depth = points.reduce((sum, p) => sum + p.z, 0) / points.length;
      faces.push({ depth, corners, fill });
    }
    if (shape === "Sphere" || shape === "Capsule") {
      // Two semicircles at opposite ends of the projected local Y axis.
      const axis = transform(new Vector3(0, 1, 0)).sub(center);
      const angle = Math.atan2(axis.dot(up), axis.dot(right));
      const r = radius * Math.abs(scale) * Math.max(...stretch.map(Math.abs));
      const vertices = [];
      for (const sign of [1, -1]) {
        const end = center.clone().addScaledVector(axis, (sign * height) / 2);
        for (let i = 0; i <= 10; i++) {
          const t = angle + (i / 10 - 0.5) * Math.PI;
          vertices.push(
            end
              .clone()
              .addScaledVector(right, sign * r * Math.cos(t))
              .addScaledVector(up, sign * r * Math.sin(t)),
          );
        }
      }
      face(vertices, forward.clone().negate());
      continue;
    }
    const plane = shape === "Plane";
    const half = (plane ? [size[0], 0, size[1]] : size).map((v) => v / 2);
    for (const axis of plane ? [1] : [0, 1, 2]) {
      for (const sign of [1, -1]) {
        const normal = new Vector3().setComponent(axis, sign).applyQuaternion(orientation);
        const extent = half[axis] * Math.abs(scale * stretch[axis]);
        if (normal.dot(center) + extent >= 0) continue;
        const corners = [
          [1, 1],
          [-1, 1],
          [-1, -1],
          [1, -1],
        ].map(([x, y]) => {
          const v = new Vector3().setComponent(axis, sign * Math.sign(scale * stretch[axis]));
          return transform(
            v
              .setComponent((axis + 1) % 3, x)
              .setComponent((axis + 2) % 3, y)
              .multiply(vec(half)),
          );
        });
        face(corners, normal);
      }
    }
  }
  const polygons = faces.sort((a, b) => b.depth - a.depth).map(({ corners, fill }) => [corners, fill]);
  return JSON.stringify({ background, shapes: [], polygons });
}
