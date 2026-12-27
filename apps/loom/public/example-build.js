import { colliderComponent, convertBody } from "./body-data.js";
import { library, positionPrecision, unpack } from "./model-data.js";

const encode = (text) => new TextEncoder().encode(text);

// The player reads glTF instead of Studio mesh records.
function modelFile(mesh, tint) {
  const positions = Float32Array.from(unpack(mesh.positions, Int16Array), (v) => v / positionPrecision);
  const indices = unpack(mesh.indices, Uint16Array);
  const colors = Float32Array.from(unpack(mesh.colors, Uint8Array), (v) => v / 255);
  const buffers = [],
    bufferViews = [],
    accessors = [];
  function add(data, type, componentType, bounds = {}) {
    const index = buffers.length;
    const bytes = new Uint8Array(data.buffer);
    buffers.push({
      byteLength: bytes.length,
      uri: "data:application/octet-stream;base64," + btoa(String.fromCharCode(...bytes)),
    });
    bufferViews.push({ buffer: index, byteLength: bytes.length });
    accessors.push({
      bufferView: index,
      componentType,
      type,
      count: type === "VEC3" ? data.length / 3 : data.length,
      ...bounds,
    });
    return index;
  }
  const axes = [0, 1, 2].map((i) => positions.filter((_, j) => j % 3 === i));
  const attributes = {
    POSITION: add(positions, "VEC3", 5126, {
      min: axes.map((a) => Math.min(...a)),
      max: axes.map((a) => Math.max(...a)),
    }),
    COLOR_0: add(colors, "VEC3", 5126),
  };
  if (mesh.normals)
    attributes.NORMAL = add(
      Float32Array.from(unpack(mesh.normals, Int8Array), (v) => v / 127),
      "VEC3",
      5126,
    );
  const rgb = tint
    .slice(1)
    .match(/../g)
    .map((v) => (parseInt(v, 16) / 255) ** 2.2);
  const pbrMetallicRoughness = {
    baseColorFactor: [...rgb, 1],
    metallicFactor: mesh.metalness / 255,
    roughnessFactor: mesh.roughness / 255,
  };
  return encode(
    JSON.stringify({
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0] }],
      // Blockloom faces imported models toward +Z.
      nodes: [{ mesh: 0, rotation: [0, 1, 0, 0] }],
      meshes: [{ primitives: [{ attributes, indices: add(indices, "SCALAR", 5123), material: 0 }] }],
      materials: [{ doubleSided: true, pbrMetallicRoughness }],
      buffers,
      bufferViews,
      accessors,
    }),
  );
}

// Keep the legacy five-cell voxel base and its raised collision shapes.
function yardColliders(actor, visual, { side, edits }) {
  actor.components = actor.components.filter((c) => c.component !== "Body");
  const cell = visual.scale.map((v) => v / side);
  function box(start, size) {
    const part = colliderComponent(visual, true, "Box");
    part.collider.geometry.shape.size = size.map((n, i) => n * cell[i]);
    part.collider.center = start.map((v, i) => (v + (size[i] - side) / 2) * cell[i]);
    actor.components.push(part);
  }
  box([0, 0, 0], [side, 5, side]);
  const raised = new Set(edits.filter(([, y, , m]) => m && y >= 5).map(([x, y, z]) => [x, y, z].join()));
  for (const key of raised) {
    const [x, y, z] = key.split(",").map(Number);
    let width = 1;
    while (raised.delete([x + width, y, z].join())) width++;
    box([x, y, z], [width, 1, 1]);
  }
}

// The player bakes glTF colors at load time. Keep color blocks live on solid
// balls whose mesh and explicit collider describe the same sphere.
function tintableBall(actor, visual, mesh) {
  const shape = actor.components.find((c) => c.collider)?.collider.geometry.shape;
  if (shape?.kind !== "Sphere" || !visual.scale.every((n) => n === shape.radius * 2)) return false;
  if (
    mesh.texture ||
    mesh.clips.length ||
    !actor.strands.some((s) => s.instructions.some((i) => i.kind.type === "SetColor"))
  )
    return false;
  const colors = unpack(mesh.colors, Uint8Array);
  if (!colors.every((c, i) => c === colors[i % 3])) return false;
  const points = unpack(mesh.positions, Int16Array);
  for (let i = 0; i < points.length; i += 3) {
    const r = Math.hypot(points[i], points[i + 1], points[i + 2]) / positionPrecision;
    if (Math.abs(r - 0.5) > 0.01) return false;
  }
  return true;
}

// Only the built-in, single-scene examples use this path. Keep the editable source intact.
export async function exampleBuild(source, player, world = {}) {
  const project = structuredClone(source);
  // The site's rooms run online play. This copy plays alone.
  delete project.multiplayer;
  for (const [part, values] of Object.entries(world)) Object.assign(project.world[part], values);
  const entries = [];
  function field(bytes) {
    const length = new DataView(new ArrayBuffer(4));
    length.setUint32(0, bytes.length, true);
    entries.push(length, bytes);
  }
  if (project.world.mode === "TwoD") {
    project.world.camera2d.zoom_height = 540;
  } else if (!project.actors.some((a) => a.components.some((c) => c.component === "Camera"))) {
    // Studio uses a 45 degree vertical field of view plus the project zoom.
    const { zoom, look_at } = project.world.camera;
    const fov = (360 / Math.PI) * Math.atan(Math.tan(Math.PI / 8) / zoom);
    project.actors.push({
      id: crypto.randomUUID().replaceAll("-", ""),
      name: "Starter camera",
      components: [
        { component: "Place", placement: { position: look_at, rotation: [0, 0, 0], scale: 1 } },
        { component: "Render", visible: false, layer: 0 },
        { component: "Camera", camera: { view: "Follow", fov } },
      ],
      strands: [],
    });
  }
  if (project.actors.some((actor) => actor.components.some((c) => c.component === "CharacterMotor"))) {
    const { actions } = project.settings.input;
    const composite = {};
    for (const name of ["Left", "Right", "Up", "Down"]) {
      composite[name.toLowerCase()] = actions.find((action) => action.name === name).bindings;
    }
    actions.push({
      name: "Move",
      kind: "Vector2",
      bindings: [],
      composite,
      processors: [{ processor: "Normalize" }],
    });
  }
  const images = library(project);
  const written = new Set();
  for (const actor of project.actors) {
    const joint = actor.components.find((c) => c.component === "Constraint");
    if (joint && actor.components.some((c) => c.component === "Body")) {
      convertBody(actor, true);
      // The fastest fan setting is two turns per second.
      if (joint.constraint.motor.mode === "Velocity")
        actor.components.find((c) => c.rigidbody).rigidbody.max_angular_velocity = 4 * Math.PI;
    }
    const visual = actor.components.find((c) => c.component === "Look")?.visual;
    if (visual?.shape === "Image") {
      const id = visual.path;
      visual.path = "assets/" + id + ".png";
      if (!written.has(id)) {
        const { encode: png } = await import("./image-png.js");
        const { width, height, pixels } = images[id];
        field(encode("game/" + visual.path));
        field(png({ width, height, data: unpack(pixels, Uint8Array), channels: 4 }));
        written.add(id);
      }
      continue;
    }
    if (visual?.shape !== "Model") continue;
    const mesh = project.plugin_resources[0].payload[visual.path];
    if (tintableBall(actor, visual, mesh)) {
      actor.components.find((c) => c.component === "Look").visual = {
        shape: "Sphere",
        radius: visual.scale[0] / 2,
        color: visual.tint,
      };
      continue;
    }
    if (mesh.voxel) yardColliders(actor, visual, mesh.voxel);
    // A shared mesh can have multiple tints. Write each file just once.
    const tint = visual.tint === "#FFFFFF" ? "" : "-" + visual.tint.slice(1);
    visual.path = "assets/" + visual.path + tint + ".gltf";
    if (written.has(visual.path)) continue;
    written.add(visual.path);
    field(encode("game/" + visual.path));
    field(modelFile(mesh, visual.tint));
  }
  delete project.plugin_resources;
  Object.assign(project.scenes[0], { actors: project.actors, world: project.world });
  field(encode("game/game.pack"));
  field(encode(JSON.stringify({ pack: 1, project, hdr: false })));
  const stream = new Blob(entries).stream().pipeThrough(new CompressionStream("gzip"));
  const data = await new Response(stream).blob();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await data.arrayBuffer()));
  const hash = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  const opening = { file: "opening-" + hash + ".pack", bytes: data.size };
  return { data, build: { version: 1, player, boot: project.default_scene, opening, scenes: {} } };
}
