import { axisModes, constraint, jointKinds, maxJoints, motorModes, motors } from "../public/joints.js";

function check(ok) {
  if (!ok) throw Error("Invalid joint: check its bodies, name, axes and limits.");
}
function fields(value, keys) {
  check(
    value &&
      Object.getPrototypeOf(value) === Object.prototype &&
      Object.keys(value).length === keys.length &&
      keys.every((k) => Object.hasOwn(value, k)),
  );
}
function number(n, min = -1e6, max = 1e6) {
  check(Number.isFinite(n) && n >= min && n <= max);
}
function vec(a) {
  check(Array.isArray(a) && a.length === 3);
  for (const n of a) number(n);
}
const hasBody = (a) => a?.components?.some((c) => ["Body", "Collider"].includes(c.component));
export function validateJoints(c, actor, scene) {
  const legacy = c.component === "Joint";
  const s = legacy ? c.joint : c.constraint;
  fields(c, ["component", legacy ? "joint" : "constraint"]);
  check(hasBody(actor));
  check(s && typeof s.target === "string" && s.target !== actor.id);
  if (legacy || s.target) check(hasBody(scene.actors.find((a) => a.id === s.target)));
  vec(s.anchor);
  if (legacy) {
    fields(s, ["target", "kind", "anchor", "length"]);
    check(["Fixed", "Hinge", "Rope"].includes(s.kind));
    number(s.length, 0.01);
    return;
  }
  fields(s, Object.keys(constraint("Fixed", "").constraint));
  check(jointKinds.includes(s.kind) && (scene.world.mode === "ThreeD" || s.kind !== "Ball"));
  check(typeof s.id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(s.id));
  for (const v of [s.name, s.break_message])
    check(typeof v === "string" && v.length <= 80 && v === v.trim() && !/[\x00-\x1f]/.test(v));
  const local = actor.components.filter((x) => x.component === "Constraint");
  check(local.length <= maxJoints);
  const names = local.map((x, i) => (x.constraint.name || String(i + 1)).toLowerCase());
  check(new Set(names).size === names.length);
  const matches = scene.actors.flatMap((a) =>
    a.components.filter((x) => x.component === "Constraint" && x.constraint.id === s.id),
  );
  check(matches.length === 1);
  fields(s.limit, ["enabled", "min", "max"]);
  for (const flag of [s.enable_collision, s.auto_configure, s.enabled, s.limit.enabled])
    check(typeof flag === "boolean");
  for (const v of [s.connected_anchor, s.axis, s.connected_axis]) vec(v);
  if (motors.includes(s.kind) || s.kind === "Configurable") check(Math.hypot(...s.axis) >= 0.0001);
  const bound = s.limit.enabled && ["Hinge", "Ball"].includes(s.kind) ? 180 : 1e6;
  number(s.limit.min, -bound, bound);
  number(s.limit.max, -bound, bound);
  if (s.limit.enabled) check(s.limit.min <= s.limit.max);
  number(s.min_distance, 0);
  number(s.max_distance, 0.001);
  check(s.min_distance <= s.max_distance);
  fields(s.motor, ["mode", "target", "max_force", "stiffness", "damping"]);
  check(motorModes.includes(s.motor.mode) && (s.motor.mode === "Off" || motors.includes(s.kind)));
  number(s.motor.target);
  fields(s.spring, ["stiffness", "damping", "rest_length"]);
  for (const n of [
    s.motor.stiffness,
    s.motor.damping,
    s.motor.max_force,
    s.spring.stiffness,
    s.spring.damping,
    s.spring.rest_length,
  ])
    number(n, 0);
  for (const n of [s.break_force, s.break_torque]) if (n !== null) number(n, 0.000001);
  check(Array.isArray(s.axes) && s.axes.length === 6 && s.axes.every((m) => axisModes.includes(m)));
  check(Array.isArray(s.axis_limits) && s.axis_limits.length === 6);
  for (const [i, range] of s.axis_limits.entries()) {
    check(Array.isArray(range) && range.length === 2 && range[0] <= range[1]);
    for (const n of range) number(n, i < 3 ? -1e6 : -180, i < 3 ? 1e6 : 180);
  }
}
