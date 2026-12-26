// Native component records. Host validation and the inspector share these defaults.
const uid = () => crypto.randomUUID().replaceAll("-", "");
export function rigidbodyComponent(bodyType = "Dynamic") {
  return {
    component: "Rigidbody",
    rigidbody: {
      id: uid(),
      body_type: bodyType,
      simulated: true,
      mass: { mode: "Explicit", mass: 1 },
      linear_damping: 0,
      angular_damping: 0.05,
      use_gravity: true,
      gravity_scale: 1,
      interpolation: "None",
      collision_detection: "Discrete",
      constraints: { freeze_position: [false, false, false], freeze_rotation: [false, false, false] },
      max_linear_velocity: 10000,
      max_angular_velocity: 7,
      sleep_threshold: 0.005,
      max_depenetration_velocity: 10,
    },
  };
}
export function colliderGeometry(visual, threeD, kind = "FromLook") {
  if (kind === "FromLook") return { kind };
  const size = visual.size ?? visual.scale;
  const diameter = visual.radius * 2;
  const width = size?.[0] ?? diameter,
    height = visual.shape === "Plane" ? 0.2 : (size?.[1] ?? (visual.height ?? 0) + diameter);
  const depth = visual.shape === "Plane" ? size[1] : (size?.[2] ?? diameter);
  const radius = Math.min(width, height, threeD ? depth : Infinity) / 2;
  const shape = { kind };
  const a = [-width / 2, -height / 2],
    b = [width / 2, -height / 2];
  switch (kind) {
    case "Box":
      shape.size = [width, height, depth];
      break;
    case "Rect":
      shape.size = [width, height];
      break;
    case "Capsule2d":
      shape.size = [width, height];
      shape.horizontal = width > height;
      break;
    case "Capsule":
      Object.assign(shape, { radius, height, axis: "Y" });
      break;
    case "Circle":
    case "Sphere":
      shape.radius = radius;
      break;
    case "Polygon":
      shape.points = [a, b, [width / 2, height / 2], [-width / 2, height / 2]];
      break;
    case "Chain":
      shape.points = [a, b, [width / 2, height / 2]];
      shape.closed = false;
      break;
    case "Edge":
      Object.assign(shape, { a, b });
      break;
    default:
      throw Error("Choose a supported collider shape.");
  }
  return { kind: "Shape", shape };
}
export function colliderComponent(visual, threeD, kind = "FromLook") {
  return {
    component: "Collider",
    collider: {
      id: uid(),
      name: "",
      enabled: true,
      geometry: colliderGeometry(visual, threeD, kind),
      center: [0, 0, 0],
      rotation: [0, 0, 0],
      material: { kind: "Default" },
      trigger: false,
      layer: 1,
      legacy_mask: 255,
      queryable: true,
      one_way: false,
    },
  };
}

export function convertBody(actor, threeD) {
  const legacy = actor.components.find((c) => c.component === "Body")?.physics;
  if (!legacy) throw Error("Choose a physics body first.");
  const part = colliderComponent(actor.components.find((c) => c.component === "Look").visual, threeD);
  const collider = part.collider;
  Object.assign(collider, {
    trigger: legacy.trigger,
    layer: legacy.collision_layer,
    legacy_mask: legacy.collision_mask,
    one_way: legacy.one_way && !legacy.trigger,
  });
  if (threeD)
    collider.material_overrides = {
      static_friction: legacy.friction,
      dynamic_friction: legacy.friction,
      bounciness: legacy.restitution,
    };
  actor.components = actor.components.filter((c) => c.component !== "Body");
  if (!threeD || legacy.body !== "Static") {
    const rb = rigidbodyComponent(legacy.body);
    const body = rb.rigidbody;
    body.mass =
      legacy.mass != null || legacy.trigger
        ? { mode: "Explicit", mass: legacy.mass ?? 1 }
        : { mode: "Density", density: legacy.density };
    body.gravity_scale = legacy.gravity_scale;
    if (legacy.lock_rotation) body.constraints.freeze_rotation = [threeD, threeD, true];
    if (threeD && legacy.body === "Dynamic") body.collision_detection = "ContinuousDynamic";
    actor.components.push(rb);
  }
  actor.components.push(part);
}

function requireBody(ok, message = "Invalid physics component. Check the body's dimensions and settings.") {
  if (!ok) throw Error(message);
}
function fields(obj, required, optional = "") {
  requireBody(obj && Object.getPrototypeOf(obj) === Object.prototype);
  const keys = required.split(" "),
    allowed = optional.split(" ");
  requireBody(
    keys.every((k) => Object.hasOwn(obj, k)) &&
      Object.keys(obj).every((k) => keys.includes(k) || (k && allowed.includes(k))),
  );
}
function number(n, lo = -1e5, hi = 1e5) {
  requireBody(Number.isFinite(n) && n >= lo && n <= hi);
}
const boolean = (v) => requireBody(typeof v === "boolean");
function vector(v, size, check = number) {
  requireBody(Array.isArray(v) && v.length === size);
  for (const n of v) check(n);
}
function validGeometry(g, threeD) {
  if (g?.kind === "FromLook") return fields(g, "kind");
  fields(g, "kind shape");
  const s = g.shape;
  requireBody(
    g.kind === "Shape" &&
      (threeD
        ? ["Box", "Capsule", "Sphere"]
        : ["Circle", "Rect", "Capsule2d", "Polygon", "Chain", "Edge"]
      ).includes(s?.kind),
  );
  const positive = (n) => number(n, 0.0001);
  switch (s.kind) {
    case "Box":
    case "Rect":
      fields(s, "kind size");
      vector(s.size, threeD ? 3 : 2, positive);
      break;
    case "Circle":
    case "Sphere":
      fields(s, "kind radius");
      positive(s.radius);
      break;
    case "Capsule":
      fields(s, "kind radius height axis");
      positive(s.radius);
      number(s.height, 2 * s.radius);
      requireBody(["X", "Y", "Z"].includes(s.axis));
      break;
    case "Capsule2d":
      fields(s, "kind size horizontal");
      vector(s.size, 2, positive);
      boolean(s.horizontal);
      break;
    case "Edge":
    case "Chain":
    case "Polygon": {
      const polygon = s.kind === "Polygon";
      const edge = s.kind === "Edge";
      fields(s, edge ? "kind a b" : polygon ? "kind points" : "kind points closed");
      if (s.kind === "Chain") boolean(s.closed);
      const points = edge ? [s.a, s.b] : s.points;
      requireBody(
        Array.isArray(points) && points.length >= (polygon || s.closed ? 3 : 2) && points.length <= 64,
        "Use at most 64 points, at least two per edge or three per closed shape.",
      );
      for (const p of points) vector(p, 2);
      const unique = new Set(points.map((p) => p.map(Math.fround).join()));
      requireBody(unique.size === points.length, "Use a different position for each point.");
      if (polygon) {
        // Strict left half-planes reject inverted, collinear and star polygons.
        const rounded = points.map((p) => p.map(Math.fround));
        for (const [i, a] of rounded.entries()) {
          const b = rounded[(i + 1) % rounded.length];
          for (const p of rounded)
            if (p !== a && p !== b)
              requireBody(
                (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 1e-9,
                "Use a convex polygon and list its points counterclockwise.",
              );
        }
      }
    }
  }
}
function validRigidbody(r, threeD) {
  fields(
    r,
    "id body_type simulated mass linear_damping angular_damping use_gravity gravity_scale interpolation collision_detection constraints max_linear_velocity max_angular_velocity sleep_threshold max_depenetration_velocity",
  );
  requireBody(["Dynamic", "Kinematic"].includes(r.body_type) || (!threeD && r.body_type === "Static"));
  boolean(r.simulated);
  boolean(r.use_gravity);
  requireBody(!threeD || r.simulated);
  if (r.mass?.mode === "Density") {
    fields(r.mass, "mode density");
    number(r.mass.density, 0.001, 1e4);
  } else {
    fields(r.mass, "mode mass");
    requireBody(r.mass.mode === "Explicit");
    number(r.mass.mass, 0.001, 1e6);
  }
  number(r.linear_damping, 0, 1e4);
  number(r.angular_damping, 0, 1e4);
  number(r.gravity_scale, -100, 100);
  number(r.max_linear_velocity, 0.01, 1e6);
  number(r.max_angular_velocity, 0.01, 1e6);
  requireBody(
    r.sleep_threshold === 0.005 && r.max_depenetration_velocity === 10 &&
      (r.interpolation === "None" || (threeD && r.interpolation === "Interpolate")),
  );
  requireBody(
    ["Discrete", "Continuous"].includes(r.collision_detection) ||
      (threeD && ["ContinuousDynamic", "ContinuousSpeculative"].includes(r.collision_detection)),
  );
  fields(r.constraints, "freeze_position freeze_rotation");
  const { freeze_position: p, freeze_rotation: q } = r.constraints;
  vector(p, 3, boolean);
  vector(q, 3, boolean);
  requireBody(threeD || (!p[2] && !q[0] && !q[1]));
}
// The project's own physics materials by id, each with the world it was made for.
export function physicsMaterials(project) {
  return new Map((project?.physics?.materials?.materials ?? []).map((m) => [m.id, m.dimension]));
}
function validCollider(c, threeD, materials) {
  fields(
    c,
    "id name enabled geometry center rotation material trigger layer queryable one_way",
    "legacy_mask material_overrides",
  );
  requireBody(typeof c.name === "string" && c.name.length <= 80 && !/[\x00-\x1f]/.test(c.name));
  for (const v of [c.enabled, c.trigger, c.queryable, c.one_way]) boolean(v);
  requireBody(!c.one_way || (!threeD && !c.trigger), "Only solid 2D colliders can be one-way.");
  requireBody(Number.isInteger(c.layer) && c.layer >= 1 && c.layer <= 8);
  if (Object.hasOwn(c, "legacy_mask"))
    requireBody(Number.isInteger(c.legacy_mask) && c.legacy_mask >= 0 && c.legacy_mask <= 255);
  vector(c.center, 3);
  vector(c.rotation, 3);
  requireBody(threeD || (c.center[2] === 0 && c.rotation[0] === 0 && c.rotation[1] === 0));
  if (c.material?.kind === "Default") fields(c.material, "kind");
  else if (c.material?.kind === "Asset") {
    fields(c.material, "kind id");
    requireBody(
      materials.get(c.material.id) === (threeD ? "Three" : "Two"),
      "Missing physics material: pick one from the project library made for this world.",
    );
  } else {
    fields(c.material, "kind name");
    requireBody(c.material.kind === "BuiltIn" && ["Ice", "Rubber", "No Bounce"].includes(c.material.name));
  }
  if (Object.hasOwn(c, "material_overrides")) {
    const o = c.material_overrides;
    requireBody(threeD && o && Object.getPrototypeOf(o) === Object.prototype && Object.keys(o).length > 0);
    for (const [k, v] of Object.entries(o)) {
      requireBody(["static_friction", "dynamic_friction", "bounciness"].includes(k));
      number(v, 0, k === "bounciness" ? 1 : 10);
    }
  }
  validGeometry(c.geometry, threeD);
}

export function validateBodies(actor, threeD, ids = new Set(), materials = new Map()) {
  const items = actor.components;
  const colliders = items.filter((c) => c.component === "Collider");
  const bodies = items.filter((c) => c.component === "Rigidbody");
  if (!colliders.length && !bodies.length) return 0;
  requireBody(
    !items.some(
      (c) =>
        ["Body", "Terrain", "CharacterController", "CharacterMotor"].includes(c.component) ||
        c.visual?.tilemap,
    ),
    "Remove the existing body, terrain or controller before adding a collider.",
  );
  requireBody(
    bodies.length <= 1 && colliders.length <= 8 && colliders.some((c) => c.collider?.enabled),
    "Keep one to eight colliders per actor with at least one enabled.",
  );
  for (const component of [...colliders, ...bodies]) {
    const key = component.component.toLowerCase();
    fields(component, "component " + key);
    const spec = component[key];
    requireBody(
      typeof spec?.id === "string" && /^[a-zA-Z0-9_-]{1,120}$/.test(spec.id) && !ids.has(spec.id),
      "Each collider and rigidbody needs a unique ID.",
    );
    ids.add(spec.id);
    if (key === "collider") validCollider(spec, threeD, materials);
    else validRigidbody(spec, threeD);
  }
  return colliders.length;
}
export function validateSceneBodies(actors, threeD, materials = new Map()) {
  const ids = new Set();
  let count = 0;
  for (const actor of actors) count += validateBodies(actor, threeD, ids, materials);
  requireBody(count <= 128, "Use up to 128 colliders in each scene.");
}
