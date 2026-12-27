// Project a bounded opening-frame illustration for the gallery and chat cards.
// Only math runs in the Worker. No GPU, project scripts or external resources.
import { hexPixels, spriteCover } from "./sprite-cover.js";
import { unpack, positionPrecision } from "../public/model-data.js";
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

// For dense meshes keep the projected outline bounded. The points furthest
// along successive screen directions walk the silhouette in winding order.
function silhouette(points, right, up, forward) {
  const directions = Array.from({ length: 24 }, (_, i) => {
    const angle = (i * Math.PI) / 12;
    return {
      axis: right.clone().multiplyScalar(Math.cos(angle)).addScaledVector(up, Math.sin(angle)),
      best: -Infinity,
    };
  });
  const step = Math.ceil(points.length / 1024);
  for (let i = 0; i < points.length; i += step) {
    const p = points[i];
    const depth = p.dot(forward);
    if (depth < near) continue;
    for (const dir of directions) {
      const distance = p.dot(dir.axis) / depth;
      if (distance > dir.best) {
        dir.best = distance;
        dir.point = p;
      }
    }
  }
  return [...new Set(directions.map((dir) => dir.point).filter(Boolean))];
}

// Centre depth alone lets large floors paint over objects at the far end.
// For overlapping bounds, order faces wholly behind a visible plane first.
// Intersecting geometry and cycles retain the centre-depth fallback.
function paintOrder(faces) {
  faces.sort((a, b) => b.depth - a.depth);
  // A diagonal edge can separate two faces even when their boxes overlap.
  // Exclude those pairs so they cannot introduce false depth cycles.
  function separated(a, b) {
    const corners = a.corners;
    for (let i = 0; i < corners.length; i++) {
      const [x, y] = corners[i],
        [u, v] = corners[(i + 1) % corners.length];
      const dx = u - x,
        dy = v - y;
      if (!dx && !dy) continue;
      const project = ([px, py]) => (px - x) * dy - (py - y) * dx;
      const first = corners.map(project),
        second = b.corners.map(project);
      if (Math.max(...first) <= Math.min(...second) || Math.max(...second) <= Math.min(...first)) return true;
    }
    return false;
  }
  const behind = (a, b) => a.vertices.every((v) => b.normal.dot(v) <= b.offset + 1e-6);
  // Cap polygon overlap work on dense uploads. Ordinary starter scenes
  // compare a few hundred pairs after the bounds check.
  let budget = 12000;
  for (let i = 0; i < faces.length && budget > 0; i++) {
    const a = faces[i];
    for (let j = i + 1; j < faces.length; j++) {
      const b = faces[j];
      if (a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom) continue;
      if (--budget <= 0) break;
      const first = behind(a, b),
        second = behind(b, a);
      if (first !== second && !separated(a, b) && !separated(b, a))
        (first ? b : a).before.push(first ? a : b);
    }
  }
  const out = [];
  function paint(f) {
    if (f.visited) return;
    f.visited = true;
    f.before.forEach(paint);
    out.push([f.corners, f.fill]);
  }
  faces.forEach(paint);
  return out;
}

export function cover3D({ actors, world, plugin_resources }, media) {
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
  const sampleTiles = spriteCover({ actors, plugin_resources }, undefined, media?.samples);
  // Layered models can paint floors first. Keep silhouettes for large uploads.
  const detailed =
    actors.some((a) => a.components.some((c) => c.component === "Render" && c.layer !== 0)) &&
    actors.every((a) =>
      a.components.some((c) => c.visual?.shape === "Model" || (c.component === "Render" && !c.visible)),
    );
  let triangleBudget = detailed ? 12000 : 192;
  let glossBudget = 16;
  for (const a of actors) {
    const get = (key) => a.components.find((c) => c.component === key);
    if (get("Render")?.visible === false) continue;
    const visual = get("Look").visual;
    const { shape, radius, height = 0 } = visual;
    const color = visual.color ?? visual.tint;
    const size = shape === "Model" ? visual.scale : visual.size;
    const { position, scale, rotation, stretch = [1, 1, 1] } = get("Place").placement;
    const orientation = new Quaternion().setFromEuler(new Euler(...rotation.map((v) => (v * Math.PI) / 180)));
    const center = vec(position).sub(eye);
    const transform = (p) =>
      p.multiply(vec(stretch)).multiplyScalar(scale).applyQuaternion(orientation).add(center);
    function face(vertices, normal, paint = color) {
      const points = clip(vertices.map((v) => new Vector3(v.dot(right), -v.dot(up), v.dot(forward))));
      if (points.length < 3) return;
      const intensity =
        lighting.ambient_brightness / 125 + (Math.max(0, normal.dot(sun)) * lighting.illuminance) / 14000;
      const fill =
        "#" +
        paint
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
      const xs = corners.map((p) => p[0]),
        ys = corners.map((p) => p[1]);
      faces.push({
        layer: get("Render")?.layer ?? 0,
        depth,
        corners,
        fill,
        vertices,
        normal,
        offset: normal.dot(vertices[0]),
        left: Math.min(...xs),
        right: Math.max(...xs),
        top: Math.min(...ys),
        bottom: Math.max(...ys),
        before: [],
      });
    }
    if (visual.tilemap) {
      const samples = [];
      sampleTiles(samples, visual, {
        position: [0, 0],
        rotation: [0, 0, 0],
        scale,
        stretch,
      });
      const normal = new Vector3(0, 0, 1).applyQuaternion(orientation);
      if (normal.dot(center) > 0) normal.negate();
      for (const [x, y, w, h, , , paint] of samples) {
        const point = (u, v) =>
          new Vector3(x + (u * w) / 2, y + (v * h) / 2, 0).applyQuaternion(orientation).add(center);
        face([point(-1, 1), point(-1, -1), point(1, -1), point(1, 1)], normal, paint);
      }
      continue;
    }
    if (shape === "Model") {
      const data = media?.models.get(visual.path) ?? plugin_resources?.[0]?.payload[visual.path];
      if (!data) continue;
      const clip = data.clips.find((c) => c.name === visual.animation) ?? data.clips[0];
      const positions = unpack(clip?.frames[0] ?? data.positions, Int16Array);
      const indices = unpack(data.indices, Uint16Array);
      const colors = unpack(data.colors, Uint8Array);
      const points = [];
      const dimensions = vec(size).multiplyScalar(1 / positionPrecision);
      for (let i = 0; i < positions.length; i += 3)
        points.push(transform(new Vector3().fromArray(positions, i).multiply(dimensions)));
      const tx = data.texture;
      const pixels = tx && hexPixels(tx.pixels);
      const uv = tx && unpack(tx.uv, Int16Array);
      const tint = color
        .slice(1)
        .match(/../g)
        .map((c) => parseInt(c, 16));
      function sample(a, b, c) {
        let pixel = 0xffffffff;
        if (tx) {
          const coord = (axis, size) => {
            const value = (uv[2 * a + axis] + uv[2 * b + axis] + uv[2 * c + axis]) / (3 * 2047);
            return Math.floor((value - Math.floor(value)) * size);
          };
          pixel = pixels(4 * (coord(1, tx.height) * tx.width + coord(0, tx.width)));
        }
        return (
          "#" +
          tint
            .map((channel, i) => {
              const linear = (colors[3 * a + i] + colors[3 * b + i] + colors[3 * c + i]) / (3 * 255);
              return Math.round((channel * Math.sqrt(linear) * ((pixel >>> (24 - i * 8)) & 255)) / 255)
                .toString(16)
                .padStart(2, "0");
            })
            .join("")
        );
      }
      if (indices.length > triangleBudget * 3) {
        const outline = silhouette(points, right, up, forward);
        if (outline.length >= 3)
          face(outline, forward.clone().negate(), sample(indices[0], indices[1], indices[2]));
      } else {
        triangleBudget -= indices.length / 3;
        for (let i = 0; i < indices.length; i += 3) {
          const [a, b, c] = indices.subarray(i, i + 3);
          const normal = points[b].clone().sub(points[a]).cross(points[c].clone().sub(points[a])).normalize();
          if (normal.dot(points[a]) >= 0) {
            if (detailed) continue;
            normal.negate();
          }
          face([points[a], points[b], points[c]], normal, sample(a, b, c));
        }
      }
      continue;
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
      const view = forward.clone().negate();
      face(vertices, view);
      // A dark lower hemisphere and a sun glint keep polished metal readable
      // in the small, flat gallery image. The player traces the real scene.
      const material = get("Material")?.material;
      if (shape === "Sphere" && material?.metallic > 0.6 && material.roughness < 0.25 && glossBudget > 0) {
        glossBudget--;
        const disk = (x, y, rad, arc) =>
          Array.from({ length: 13 }, (_, i) => {
            const angle = (i / 12) * arc;
            return center
              .clone()
              .addScaledVector(view, r * 0.01)
              .addScaledVector(right, r * (x + rad * Math.cos(angle)))
              .addScaledVector(up, r * (y - rad * Math.sin(angle)));
          });
        const shade =
          "#" +
          color
            .slice(1)
            .match(/../g)
            .map((c) =>
              Math.round(parseInt(c, 16) * 0.51)
                .toString(16)
                .padStart(2, "0"),
            )
            .join("");
        face(disk(0, 0, 1, Math.PI), view, shade);
        face(disk(sun.dot(right) * 0.47, sun.dot(up) * 0.47, 0.14, 2 * Math.PI), view, lighting.light_color);
      }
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
  const polygons = detailed
    ? [...Map.groupBy(faces, (f) => f.layer)]
        .sort(([a], [b]) => a - b)
        .flatMap(([, group]) => paintOrder(group))
    : paintOrder(faces);
  if (detailed) {
    // Overlap adjacent SVG triangles slightly to hide antialiasing seams.
    for (const [points] of polygons) {
      if (points.length !== 3) continue;
      const x = (points[0][0] + points[1][0] + points[2][0]) / 3;
      const y = (points[0][1] + points[1][1] + points[2][1]) / 3;
      for (const p of points) {
        const dx = p[0] - x,
          dy = p[1] - y;
        const amount = Math.min(0.25, 1.6 / Math.hypot(dx, dy));
        p[0] = round(p[0] + dx * amount);
        p[1] = round(p[1] + dy * amount);
      }
    }
  }
  return JSON.stringify({ background, shapes: [], polygons });
}
