import { validRoom } from "../public/audio-room.js";
import { validateSceneBodies, physicsMaterials } from "../public/body-data.js";
import { validateJoints } from "./validate-joints.js";
import { validateController } from "./validate-controller.js";
import { pluginBlock, pluginComponent } from "../public/plugin-data.js";
import { validateComponent } from "../public/components.js";
import { validatePrefabs } from "../public/prefab.js";
import { validateEnvironmentLinks } from "./validate-environment.js";
import { validateDrawing } from "../public/art-source.js";
import { validateModels } from "../public/model-data.js";
import { validateSurface, validateEnvironment } from "./surface.js";
import { validTerrain } from "./validate-terrain.js";
import { solids, bodyComponent } from "../public/scene.js";
import { maxPlayers } from "../public/multiplayer.js";
import thirdPerson from "./third-person.json" with { type: "json" };
import starter from "./starter.json" with { type: "json" };

import { measure, withinBudget } from "../public/media.js";
import { projectBytes, documentBytes } from "../public/limits.js";
export const MAX_PROJECT_BYTES = projectBytes;
const invalid = "Unsupported project: export a project from the web editor";
const unsafe = "Private or external data: remove credentials, paths and links before sharing";

function check(ok, message = invalid) {
  if (!ok) throw new Error(message);
}

function object(value, fields, optional = "") {
  check(value && Object.getPrototypeOf(value) === Object.prototype);
  const required = fields ? fields.split(" ") : [];
  const allowed = new Set([...required, ...optional.split(" ").filter(Boolean)]);
  check(required.every((k) => Object.hasOwn(value, k)) && Object.keys(value).every((k) => allowed.has(k)));
}

function list(value, max = 2048) {
  check(Array.isArray(value) && value.length <= max);
  return value;
}

function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b))
    return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
}

function inspect(value, publish, depth = 0, budget = { left: 100000 }, field = "", isTerrain = false) {
  check(depth <= 48 && --budget.left >= 0, "Project too complex: reduce nesting or split up scripts");
  if (value === null || typeof value === "boolean") return;
  if (typeof value === "number") return check(Number.isFinite(value) && Math.abs(value) <= 1e15);
  if (typeof value === "string") {
    const grid =
      isTerrain && ["heights", "holes", "splat"].includes(field) && /^grid1:[0-9a-f]{1,133128}$/.test(value);
    check((value.length <= 8192 || grid) && !value.includes("\0"));
    if (
      publish &&
      !(depth === 3 && field === "path" && /^assets\/scenes\/[^/\\]+\.blockscene$/.test(value))
    ) {
      check(
        !/(?:-----BEGIN [^\n]*PRIVATE KEY|\b(?:bearer\s+|password\s*[:=]|api[_ -]?key\s*[:=]|token\s*[:=]|secret\s*[:=])|(?:https?|file|data|javascript):|[\\]|(?:^|\s)\/\S|\.\.\/|(?:^|\s)assets\/|<script\b|data:application|\b(?:[a-z0-9_]+\/)+(?:[a-z0-9_-]+\.)[a-z0-9]+|\b(?:gh[pousr]_|github_pat_|sk-[\w-]{12}|AKIA[A-Z0-9]{16}))/i.test(
          value,
        ),
        unsafe,
      );
    }
    return;
  }
  check(typeof value === "object");
  if (budget.drawings?.has(value)) return;
  if (Array.isArray(value)) {
    for (const v of list(value, field === "tiles" ? 4096 : field === "pixels" ? 12000 : 2048))
      inspect(v, publish, depth + 1, budget);
  } else {
    check(Object.getPrototypeOf(value) === Object.prototype);
    for (const key of Object.keys(value)) {
      check(key.length <= 80 && !["__proto__", "prototype", "constructor"].includes(key));
      inspect(
        value[key],
        publish,
        depth + 1,
        budget,
        key,
        isTerrain ? field === "terrain" : key === "terrain" && value.component === "Terrain",
      );
    }
  }
}

function id(v) {
  check(typeof v === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(v));
}
function name(v) {
  check(typeof v === "string" && v.trim().length > 0 && v.length <= 150 && !/[\x00-\x1f]/.test(v));
}
function color(v) {
  check(typeof v === "string" && /^#[\da-f]{6}$/i.test(v));
}
function number(v, limit = 1000000) {
  check(Number.isFinite(v) && Math.abs(v) <= limit);
}
function point(v, n, limit) {
  check(list(v, n).length === n);
  for (const x of v) number(x, limit);
}
function position(v) {
  id(v.id);
  for (const x of [v.x, v.y]) {
    number(x);
    check(Number.isInteger(x));
  }
}

// Native 2D camera rules. The browser has no roll yet, and shake waits on its blocks.
function camera2d(rules) {
  object(rules, "lock_x lock_y bounds soft_edge zoom_height zoom pixel_snap rotation shake");
  const { lock_x, lock_y, bounds, soft_edge, zoom_height, zoom, pixel_snap, rotation, shake } = rules;
  for (const flag of [lock_x, lock_y, pixel_snap]) check(typeof flag === "boolean");
  if (bounds !== null) {
    object(bounds, "min max");
    point(bounds.min, 2);
    point(bounds.max, 2);
    check(bounds.min[0] <= bounds.max[0] && bounds.min[1] <= bounds.max[1], "Invalid 2D camera bounds: keep min below max.");
  }
  number(soft_edge);
  number(zoom_height);
  check(soft_edge >= 0 && zoom_height >= 0);
  if (zoom !== null) {
    number(zoom);
    check(zoom >= 0.05 && zoom <= 64);
  }
  check(rotation === 0, "Loom cannot turn the 2D view yet: set the 2D camera rotation to 0.");
  object(shake, "max_offset max_angle frequency decay");
  const { max_offset, max_angle, frequency, decay } = shake;
  number(max_offset, 2000);
  number(max_angle, 90);
  number(frequency, 200);
  number(decay, 100);
  check(max_offset >= 0 && max_angle >= 0 && frequency >= 0.1 && decay >= 0);
  return rules;
}

// A 2D world's lightning, as desktop keeps it: the player washes the
// background with each strike's flash and plays the built-in thunder.
function lightning(settings) {
  object(
    settings,
    "storm rate region_min region_max intensity color decay flash_height range sky_pulse thunder thunder_volume thunder_sound seed",
  );
  const { storm, rate, region_min, region_max, intensity, decay, flash_height, range, sky_pulse, thunder } = settings;
  check(typeof storm === "boolean" && typeof thunder === "boolean");
  number(rate, 600);
  check(rate >= 0);
  point(region_min, 3);
  point(region_max, 3);
  check(region_min.every((v, i) => v <= region_max[i]), "Invalid lightning region: keep min below max.");
  number(intensity, 1e12);
  check(intensity >= 0);
  color(settings.color);
  number(decay, 10);
  check(decay >= 0.01);
  number(flash_height, 10000);
  number(range);
  number(sky_pulse, 1000);
  number(settings.thunder_volume, 100);
  check(flash_height >= 0 && range >= 1 && sky_pulse >= 0 && settings.thunder_volume >= 0);
  check(settings.thunder_sound === "", "Loom plays the built-in thunder only for now.");
  check(Number.isInteger(settings.seed) && settings.seed >= 0 && settings.seed <= 0xffffffff);
  return settings;
}

// Native PlayerCamera fields; the browser turns, zooms, smooths and pulls the view in from walls.
function playerCamera(rig) {
  const flags = "enabled look invert_y turn_body collision zoom eye_follows_stance".split(" ");
  const ranges = {
    player: [0, 7],
    sensitivity: [0, 100],
    stick_speed: [0, 10000],
    min_pitch: [-89, 89],
    max_pitch: [-89, 89],
    smoothing: [0, 10],
    collision_radius: [0, 100],
    min_distance: [0, 1000],
    zoom_min: [0.1, 1000],
    zoom_max: [0.1, 1000],
    zoom_speed: [0, 1000],
    look_ahead: [0, 1000],
    look_ahead_smoothing: [0, 10],
  };
  const inside = (v, [low, high]) => Number.isFinite(v) && v >= low && v <= high;
  return (
    !!rig &&
    Object.getPrototypeOf(rig) === Object.prototype &&
    Object.keys(rig).length === flags.length + Object.keys(ranges).length + 1 &&
    flags.every((k) => typeof rig[k] === "boolean") &&
    Object.entries(ranges).every(([k, range]) => inside(rig[k], range)) &&
    Number.isInteger(rig.player) &&
    rig.min_pitch <= rig.max_pitch &&
    (!rig.zoom || rig.zoom_min <= rig.zoom_max) &&
    Array.isArray(rig.dead_zone) &&
    rig.dead_zone.length === 2 &&
    rig.dead_zone.every((n) => inside(n, [0, 1000]))
  );
}

function animationSpec(spec, threeD) {
  const fold = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());
  const { clips, states, initial, crossfade, rig, skin } = spec;
  if (spec.ragdoll) {
    const r=spec.ragdoll;
    object(r,"bones radius mass swing get_up");
    check(threeD && list(r.bones,32).length>=2 && new Set(r.bones).size===r.bones.length);
    for(const bone of r.bones) name(bone);
    for(const [key,min,max] of [["radius",0.005,2],["mass",0.01,10000],["swing",0,180],["get_up",0,10]]){
      number(r[key],max);check(r[key]>=min);
    }
  }
  check(rig === "" || (!threeD && typeof rig === "string" && /^rig-[a-f0-9]{32}$/.test(rig)));
  if (skin !== "") {
    check(!!rig);
    name(skin);
  }
  check(
    list(clips, 16).length &&
      same(spec, {
        clips,
        states,
        initial,
        crossfade,
        rig,
        skin,
        slot_tints: [],
        ...(threeD && spec.layers ? {layers:thirdPerson.animation.layers} : {}),
        ...(threeD && spec.ik ? {ik:thirdPerson.animation.ik} : {}),
        ...(threeD && spec.ragdoll ? {ragdoll:spec.ragdoll} : {}),
      }),
  );
  number(crossfade, 10);
  check(crossfade >= 0);
  const labels = new Set();
  for (const clip of clips) {
    const { name: label, sheet, fps, loop_mode, markers, durations } = clip;
    name(label);
    point(clip.motion, 2, 1000);
    if (clip.rig_animation !== "") {
      check(threeD || !!rig);
      name(clip.rig_animation);
    }
    check(
      same(clip, {
        name: label,
        sheet,
        fps,
        loop_mode,
        markers,
        durations,
        frames: [],
        motion: clip.motion,
        rig_animation: clip.rig_animation,
        seconds: threeD ? clip.seconds : 0,
      }),
    );
    let count;
    if (threeD) {
      number(clip.seconds, 60);
      check(sheet === null && clip.seconds >= 0.001 && list(durations, 0).length === 0);
      count = Math.ceil(clip.seconds * fps);
    } else {
      object(sheet, "columns rows first count image");
      const { columns, rows, first } = sheet;
      count = sheet.count;
      check(
        [columns, rows, first, count].every(Number.isInteger) &&
          columns >= 1 &&
          columns <= 64 &&
          rows >= 1 &&
          rows <= 64 &&
          first >= 0 &&
          count >= 1 &&
          count <= 128 &&
          first + count <= columns * rows,
      );
    }
    check(
      ["Once", "Loop", "PingPong"].includes(loop_mode) && Number.isFinite(fps) && fps >= 0.1 && fps <= 60,
    );
    for (const secs of list(durations, count))
      check(Number.isFinite(secs) && (secs === 0 || (secs >= 0.016 && secs <= 60)));
    for (const marker of list(markers, Math.min(count, 128))) {
      object(marker, "name frame");
      name(marker.name);
      check(Number.isInteger(marker.frame) && marker.frame >= 0 && marker.frame < count);
    }
    check(new Set(markers.map((m) => m.frame)).size === markers.length);

    check(![...labels].some((n) => fold(n) === fold(label)));
    labels.add(label);
  }
  const targets = new Set();
  for (const state of list(states, 16)) {
    object(state, "name clip speed next transitions root_motion", "blend");
    if (Object.hasOwn(state, "blend")) {
      const space = state.blend;
      object(space, "x y points");
      name(space.x);
      if (space.y !== "") name(space.y);
      check(list(space.points, 16).length > 0);
      for (const p of space.points) {
        object(p, "clip x y", "stride contacts");
        check(labels.has(p.clip));
        number(p.x);
        number(p.y);
        // How far one cycle carries the body, and where each foot plants
        // and lifts in it, so clips mixed in step keep their footfalls.
        if (Object.hasOwn(p, "stride")) {
          number(p.stride, 1000);
          check(p.stride >= 0);
        }
        for (const contact of p.contacts ?? []) {
          point(contact, 2, 1);
          check(contact.every((t) => t >= 0));
        }
        if (Object.hasOwn(p, "contacts")) check(list(p.contacts, 8).length > 0);
      }
    }
    name(state.name);
    number(state.speed, 8);
    check(state.speed >= 0 && typeof state.root_motion === "boolean" && labels.has(state.clip));
    check(state.name === state.name.trim() && ![...targets].some((n) => fold(n) === fold(state.name)));
    targets.add(state.name);
  }
  check(initial === "" || targets.has(initial));
  for (const state of states) {
    check(state.next === "" || targets.has(state.next));
    for (const edge of list(state.transitions, 16)) {
      object(edge, "to when blend");
      check(targets.has(edge.to));
      number(edge.blend, 10);
      check(edge.blend >= -1);
      const { when } = edge;
      if (when.kind === "Ended") {
        object(when, "kind");
        continue;
      }
      name(when.name);
      if (when.kind === "Variable") {
        object(when, "kind name compare value");
        check(
          ["Less", "LessOrEqual", "Equal", "NotEqual", "Greater", "GreaterOrEqual"].includes(when.compare),
        );
        check(typeof when.value === "string" && when.value.length <= 150);
      } else {
        object(when, "kind name");
        check(["Marker", "Trigger"].includes(when.kind));
      }
    }
  }
}
function tilemap(m) {
  object(
    m,
    "tileset tile_size width height sheet_columns sheet_rows tiles solid passable animations autotiles regions",
  );
  const count = m.sheet_columns * m.sheet_rows;
  const valid = (v) => Number.isInteger(v) && v >= 0 && v < count;
  check(typeof m.tileset === "string" && /^image-[a-f0-9]{32}$/.test(m.tileset));
  check(
    [m.width, m.height, m.sheet_columns, m.sheet_rows].every(
      (v) => Number.isInteger(v) && v >= 1 && v <= 256,
    ) && count <= 1024,
  );
  point(m.tile_size, 2, 1024);
  check(m.tile_size.every((v) => v >= 1));
  check(list(m.tiles, 4096).length === m.width * m.height && m.tiles.every((v) => v === -1 || valid(v)));
  check(typeof m.solid === "boolean" && list(m.passable, count).every(valid));
  for (const anim of list(m.animations, count)) {
    object(anim, "tile frames fps");
    number(anim.fps, 60);
    check(
      anim.fps >= 0.1 && valid(anim.tile) && list(anim.frames, 128).length > 0 && anim.frames.every(valid),
    );
  }
  for (const region of list(m.regions, count)) {
    object(region, "tile kind");
    check(valid(region.tile) && ["Spawn", "Checkpoint", "Kill", "Ladder", "Water"].includes(region.kind));
  }
  for (const entries of [m.regions, m.animations])
    check(new Set(entries.map((e) => e.tile)).size === entries.length);
  for (const set of list(m.autotiles, 16)) {
    object(set, "name mode rules");
    name(set.name);
    check(["Edge", "Blob"].includes(set.mode));
    check(new Set(list(set.rules, 47).map((rule) => rule.mask)).size === set.rules.length);
    for (const rule of set.rules) {
      object(rule, "mask tile");
      check(
        Number.isInteger(rule.mask) &&
          rule.mask >= 0 &&
          rule.mask <= (set.mode === "Edge" ? 15 : 255) &&
          valid(rule.tile),
      );
    }
  }
}
// Native ParticleSpec, as Blockloom's exporter checks it: normalized, no ribbon, flipbook, lit or soft.
const emitterModules = {
  Force: { force: "vec" },
  Drag: { amount: [0, 100] },
  CurlNoise: { strength: [-1e4, 1e4], scale: [1e-4, 100], speed: [0, 100] },
  Turbulence: { strength: [-1e4, 1e4], scale: [1e-4, 100] },
  Attractor: { target: "name", strength: [-1e5, 1e5], radius: [0, 1e5], kill_radius: [0, 1e5] },
  Collide: { bounce: [0, 1], friction: [0, 1], lifetime_loss: [0, 1], kill: "flag" },
  KillPlane: { point: "vec", normal: "unit" },
};
const ribbonDefault = {
  enabled: false,
  source: "Particles",
  points: 16,
  step: 0.25,
  tessellation: 2,
  width: 0.2,
  width_curve: { keys: [{ t: 0, v: 1 }, { t: 1, v: 0 }] },
  color: { keys: [] },
  face_camera: true,
  intensity: 1,
  heads: true,
};
const flipbookDefault = { image: "", columns: 1, rows: 1, fps: 0, random_start: false, blend: true };
function sorted(keys) {
  return Array.isArray(keys) && keys.length <= 16 && keys.every((k, i) => i === 0 || keys[i - 1].t <= k.t);
}
function curve(c) {
  return plain(c, "keys") && sorted(c.keys) && c.keys.every((k) => plain(k, "t v") && within(k.t, 0, 1) && within(k.v, -1e4, 1e4));
}
function gradient(g) {
  const hex = (v) => typeof v === "string" && /^#[\da-f]{6}$/i.test(v);
  return (
    plain(g, "keys") &&
    sorted(g.keys) &&
    g.keys.every((k) => plain(k, "t color alpha") && within(k.t, 0, 1) && hex(k.color) && within(k.alpha, 0, 1))
  );
}
function emitterSpec(e) {
  const hex = (v) => typeof v === "string" && /^#[\da-f]{6}$/i.test(v);
  const whole = (v, low, high) => Number.isInteger(v) && v >= low && v <= high;
  const vec = (v, low, high) => Array.isArray(v) && v.length === 3 && v.every((x) => within(x, low, high));
  const shape = e?.shape;
  const shapeOk =
    (plain(shape, "shape") && shape.shape === "Point") ||
    (plain(shape, "shape radius surface") && shape.shape === "Sphere" && within(shape.radius, 0, 1e4) && typeof shape.surface === "boolean") ||
    (plain(shape, "shape size") && shape.shape === "Box" && vec(shape.size, 0, 1e4)) ||
    (plain(shape, "shape radius") && shape.shape === "Cone" && within(shape.radius, 0, 1e4));
  const module = (m) => {
    const fields = emitterModules[m?.module];
    if (!fields || !plain(m, ["module", ...Object.keys(fields)].join(" "))) return false;
    return Object.entries(fields).every(([k, rule]) => {
      const v = m[k];
      if (rule === "vec") return vec(v, -1e5, 1e5) || (m.module === "KillPlane" && vec(v, -1e6, 1e6));
      if (rule === "unit") return vec(v, -1, 1) && Math.abs(Math.hypot(...v) - 1) < 1e-3;
      if (rule === "flag") return typeof v === "boolean";
      if (rule === "name") return v === "" || short(v);
      return within(v, ...rule);
    });
  };
  const r = e?.render;
  return (
    plain(
      e,
      "rate lifetime speed spread gravity_scale size_start size_end color_start color_end max wind shape direction bursts modules render ribbon sim duration",
    ) &&
    within(e.rate, 0, 1e5) &&
    within(e.lifetime, 0.05, 60) &&
    within(e.speed, 0, 1e5) &&
    within(e.spread, 0, 360) &&
    within(e.gravity_scale, 0, 4) &&
    within(e.size_start, 0, 1e4) &&
    within(e.size_end, 0, 1e4) &&
    hex(e.color_start) &&
    hex(e.color_end) &&
    whole(e.max, 1, 65536) &&
    within(e.wind, 0, 4) &&
    shapeOk &&
    ["Facing", "Outward"].includes(e.direction) &&
    Array.isArray(e.bursts) &&
    e.bursts.length <= 16 &&
    e.bursts.every(
      (b) =>
        plain(b, "time count cycles interval") &&
        within(b.time, 0, 3600) &&
        whole(b.count, 0, 65536) &&
        whole(b.cycles, 0, 4294967295) &&
        within(b.interval, 0.01, 3600),
    ) &&
    Array.isArray(e.modules) &&
    e.modules.length <= 8 &&
    e.modules.every(module) &&
    plain(
      r,
      "blend facing stretch lit soft intensity flipbook size color alpha rotation spin random_rotation size_random translucency",
    ) &&
    ["Additive", "Alpha"].includes(r.blend) &&
    ["Camera", "Velocity", "Flat"].includes(r.facing) &&
    within(r.stretch, 0, 10) &&
    r.lit === false &&
    r.soft === 0 &&
    within(r.intensity, 0, 1000) &&
    same(r.flipbook, flipbookDefault) &&
    curve(r.size) &&
    gradient(r.color) &&
    curve(r.alpha) &&
    curve(r.rotation) &&
    within(r.spin, -7200, 7200) &&
    typeof r.random_rotation === "boolean" &&
    within(r.size_random, 0, 1) &&
    r.translucency === 0 &&
    same(e.ribbon, ribbonDefault) &&
    ["Auto", "Cpu"].includes(e.sim) &&
    within(e.duration, 0.1, 3600)
  );
}
function components(owner, threeD, scene) {
  const items = owner.components;
  const seen = new Set();
  for (const c of list(items, 26)) {
    check(c && (!seen.has(c.component) || ["Constraint", "Collider", "Plugin", "Script"].includes(c.component)));
    seen.add(c.component);
    switch (c.component) {
      case "Script":
        // The file it names is checked with the Library.
        object(c, "component path");
        check(typeof c.path === "string");
        break;
      case "Plugin":
        check(threeD);
        pluginComponent(c);
        check(
          items.filter((p) => p?.component === "Plugin" && p.record?.type_id === c.record.type_id).length === 1,
        );
        break;
      case "Room":
        validateComponent(c, threeD);
        if (c.room.doorway_3d) {
          const target = scene.actors.find((a) => a?.id === c.room.doorway_3d.to);
          check(
            target && target !== owner && Array.isArray(target.components) &&
              target.components.some((part) => part?.component === "Room"),
            "Invalid doorway: link it to a different room in this scene",
          );
        }
        break;
      case "Hazard":
      case "Conveyor":
        validateComponent(c, threeD);
        break;
      case "Prefab":
      case "Rigidbody":
      case "Collider":
        break;
      case "CharacterMotor":
      case "CharacterController":
        validateController(c, owner, scene);
        break;
      case "Joint":
      case "Constraint":
        validateJoints(c, owner, scene);
        break;
      case "Sprite": {
        // Blockloom 2D sprite settings Loom draws: flips, order and Y-sort.
        check(!threeD);
        object(c, "component sprite");
        const v = c.sprite;
        object(
          v,
          "flip_x flip_y order y_sort slice stack palette palette_index outline_width outline_color glow casts_shadow",
        );
        check([v.flip_x, v.flip_y, v.y_sort].every((b) => typeof b === "boolean"));
        check(Number.isInteger(v.order) && Math.abs(v.order) <= 40);
        check(Number.isInteger(v.palette_index) && v.palette_index >= 0 && v.palette_index <= 255);
        color(v.outline_color);
        check(v.slice === null && v.stack === null && v.palette === "");
        check(v.outline_width === 0 && v.glow === 0 && v.casts_shadow === false);
        break;
      }
      case "Parallax": {
        // A Blockloom 2D layer that scrolls at its own rate against the view.
        check(!threeD);
        object(c, "component parallax");
        const p = c.parallax;
        object(p, "scroll wrap dim");
        point(p.scroll, 2);
        check(p.scroll.every((v) => v >= 0 && v <= 2));
        check(Array.isArray(p.wrap) && p.wrap.length === 2 && p.wrap.every((b) => typeof b === "boolean"));
        check(Number.isFinite(p.dim) && p.dim >= 0 && p.dim <= 1);
        break;
      }
      case "Trail": {
        // A Blockloom 2D trail: fading copies stamped on an interval.
        check(!threeD);
        object(c, "component trail");
        object(c.trail, "interval life color");
        check(Number.isFinite(c.trail.interval) && c.trail.interval >= 0.016 && c.trail.interval <= 1);
        check(Number.isFinite(c.trail.life) && c.trail.life >= 0.05 && c.trail.life <= 5);
        color(c.trail.color);
        break;
      }
      case "Parent":
        object(c, "component parent offset");
        id(c.parent);
        check(c.parent !== owner.id && scene.actors.some((a) => a.id === c.parent));
        if (c.offset !== null) point(c.offset, 3);
        break;
      case "Material":
      case "Light":
        check(threeD);
        validateSurface(c);
        break;
      case "Camera":
        validateSurface(c);
        break;
      case "Emitter":
        object(c, "component emitter");
        check(
          threeD && emitterSpec(c.emitter),
          "Invalid emitter: re-export it from Blockloom, which checks its dials for the web",
        );
        break;
      case "PlayerCamera":
        object(c, "component player_camera");
        check(
          playerCamera(c.player_camera) && items.some((p) => p?.component === "Camera"),
          "Invalid player camera: give the actor a Camera and keep pitch within -89 to 89 and zoom within 0.1 to 1000",
        );
        break;
      case "Terrain":
        check(threeD && validTerrain(c, items));
        break;
      case "Place":
        object(c, "component placement");
        object(c.placement, "position rotation scale", "stretch");
        point(c.placement.position, 3);
        point(c.placement.rotation, 3);
        number(c.placement.scale, 1000);
        if (Object.hasOwn(c.placement, "stretch")) point(c.placement.stretch, 3, 1000);
        break;
      case "Animation":
        object(c, "component animation");
        animationSpec(c.animation, threeD);
        break;
      case "Look": {
        object(c, "component visual");
        const v = c.visual;
        if (threeD && v?.shape === "Model") break;
        if (v?.shape === "Tilemap") {
          object(v, "shape tilemap");
          tilemap(v.tilemap);
          if (threeD) {
            const body = items.find((part) => part?.component === "Body");
            check(v.tilemap.solid ? body?.physics?.body === "Static" : !body);
            check(!items.some((part) => part?.component === "CharacterController"));
          }
          break;
        }
        if (!threeD && v?.shape === "Image") {
          object(v, "shape path size");
          check(typeof v.path === "string" && /^image-[a-f0-9]{32}$/.test(v.path));
          point(v.size, 2, 100000);
          check(v.size.every((x) => x > 0));
          break;
        }
        check(v && (threeD ? solids : ["Rect", "Circle"]).includes(v.shape));
        color(v.color);
        if (["Rect", "Cuboid", "Plane"].includes(v.shape)) {
          object(v, "shape size color");
          point(v.size, v.shape === "Cuboid" ? 3 : 2, 100000);
          check(v.size.every((x) => x > 0));
        } else {
          object(v, v.shape === "Capsule" ? "shape radius height color" : "shape radius color");
          if (v.shape === "Capsule") {
            number(v.height, 100000);
            check(v.height > 0);
          }
          number(v.radius, 100000);
          check(v.radius > 0);
        }
        break;
      }
      case "Render":
        object(c, "component visible layer");
        check(typeof c.visible === "boolean" && Number.isInteger(c.layer) && Math.abs(c.layer) <= 32767);
        break;
      case "Body": {
        const {
          body,
          lock_rotation,
          friction,
          restitution,
          gravity_scale,
          density,
          mass,
          one_way,
          trigger,
          collision_layer,
          collision_mask,
        } = c.physics ?? {};
        check(["Static", "Dynamic", "Kinematic"].includes(body) && typeof lock_rotation === "boolean");
        number(density, 10000);
        check(typeof one_way === "boolean" && (!one_way || (!threeD && body === "Static")));
        if (mass !== null) {
          number(mass, 1e6);
          check(mass >= 0.001);
        }
        check(density >= 0.001 && typeof trigger === "boolean");
        check(Number.isInteger(collision_layer) && collision_layer >= 1 && collision_layer <= 8);
        check(Number.isInteger(collision_mask) && collision_mask >= 0 && collision_mask <= 255);
        number(friction, 10);
        number(restitution, 1);
        number(gravity_scale, 100);
        check(friction >= 0 && restitution >= 0);
        const expected = bodyComponent(body);
        Object.assign(expected.physics, {
          lock_rotation,
          friction,
          restitution,
          gravity_scale,
          density,
          mass,
          one_way,
          trigger,
          collision_layer,
          collision_mask,
        });
        check(same(c, expected));
        break;
      }
      default:
        throw new Error(invalid);
    }
  }
  check(seen.has("Place") && seen.has("Look"));
}

// Interface screens are Blockloom's tree documents. The player lays them out
// and refuses what it can't draw, so this bounds their shape and size, and
// the project-wide check keeps their text free of links and paths.
const screenKeys =
  "version nodes theme tokens classes stylesheets scale reference_size safe_area components animations inputs";
const nodeKeys =
  "name widget place spacing style class fx transition tooltip world_actor bindings actions variants page instance_of instance legacy access touch children";
const interfaceMessage = "Invalid interface: export a fresh copy from Blockloom";
// A packed interface file: a game names its screens and stylesheets by file
// name, and the file travels in the Library.
function interfaceFile(v, extension) {
  check(
    typeof v === "string" &&
      v.length <= 120 &&
      v.endsWith("." + extension) &&
      !v.startsWith(".") &&
      !/[/\\\u0000-\u001f]/.test(v),
    interfaceMessage,
  );
}
// What a screen reader hears of a widget: one short line, and a role from
// the player's own list.
const spokenRoles = "Heading Button Link Image Text Group Status Alert Decoration".split(" ");
function spokenAs(access) {
  object(access, "", "label role");
  const { label = "", role } = access;
  check(
    typeof label === "string" && [...label].length <= 200 && !/[\u0000-\u001f\u007f-\u009f]/.test(label),
    "Spoken names are one line of at most 200 characters",
  );
  check(role === undefined || spokenRoles.includes(role), interfaceMessage);
}
// A widget that is one of the game's own touch controls.
function touchControl(touch) {
  object(touch, "", "control action left right up down touch_only");
  const { control = "None", touch_only = false, ...actions } = touch;
  check(["None", "Hold", "Stick"].includes(control) && typeof touch_only === "boolean", interfaceMessage);
  check(
    Object.values(actions).every((name) => typeof name === "string" && [...name].length <= 64),
    "Invalid touch control: pick its input actions again in Blockloom",
  );
}
function interfaceNodes(nodes, depth, budget) {
  for (const node of list(nodes, 256)) {
    check(depth < 32 && --budget.left >= 0, "Interface too large: use up to 512 widgets nested 32 deep");
    object(node, "", nodeKeys);
    name(node.name ?? "widget");
    check(!Object.hasOwn(node, "widget") || (node.widget && typeof node.widget === "object"), interfaceMessage);
    if (Object.hasOwn(node, "access")) spokenAs(node.access);
    if (Object.hasOwn(node, "touch")) touchControl(node.touch);
    if (Object.hasOwn(node, "children")) interfaceNodes(node.children, depth + 1, budget);
    if (Object.hasOwn(node, "instance")) {
      object(node.instance, "", "component inputs slots");
      for (const slot of Object.values(node.instance.slots ?? {})) interfaceNodes(slot, depth + 1, budget);
    }
  }
}
function interfaceDocument(doc) {
  object(doc, "", screenKeys);
  const { version = 2, theme = "Dark", scale = "ConstantPixel" } = doc;
  check(version === 2, "Unsupported interface: save it again in the current Blockloom");
  check(["Dark", "Light", "HighContrast"].includes(theme), interfaceMessage);
  check(["ConstantPixel", "ScaleWithSize", "ScaleWithHeight", "ScaleWithWidth"].includes(scale) || typeof scale === "object", interfaceMessage);
  if (Object.hasOwn(doc, "reference_size")) point(doc.reference_size, 2, 100000);
  if (Object.hasOwn(doc, "safe_area")) point(doc.safe_area, 4, 100000);
  for (const sheet of list(doc.stylesheets ?? [], 16)) interfaceFile(sheet, "blockstyle");
  const budget = { left: 512 };
  interfaceNodes(doc.nodes ?? [], 0, budget);
  const parts = doc.components ?? {};
  check(parts && typeof parts === "object" && Object.keys(parts).length <= 64, interfaceMessage);
  for (const part of Object.values(parts)) {
    object(part, "", "nodes exports");
    interfaceNodes(part.nodes ?? [], 0, budget);
  }
}
// The screens a scene or the game draws over the world.
function interfaceLayers(layers) {
  const seen = new Set();
  for (const layer of list(layers, 16)) {
    object(layer, "screen", "open inputs");
    interfaceFile(layer.screen, "blockui");
    check(!seen.has(layer.screen), "List each interface screen once");
    seen.add(layer.screen);
    check(!Object.hasOwn(layer, "open") || typeof layer.open === "boolean", interfaceMessage);
    check(!Object.hasOwn(layer, "inputs") || (layer.inputs && typeof layer.inputs === "object" && !Array.isArray(layer.inputs)), interfaceMessage);
  }
}

// Field signatures from Blockloom's palette. Text, booleans, values and nested stacks.
const commands = new Map();
function allow(types, fields = "") {
  for (const type of types.split(" ")) commands.set(type, fields ? fields.split(" ") : []);
}
allow(
  "WhenStarted WhenQualityDrops WhenTouched WhenClicked WhenCloned WhenSceneStarts WhenSceneEnds WhenCutsceneEnds StopTweens StopAnimation CaptureProbes HideAllUi ClearFocus PauseGame ResumeGame SkipCutscene EscapeLoop ContinueLoop StopAll",
);
allow("WhenKeyPressed", "$key");
allow("WhenActionPressed", "$action");
allow(
  "WhenMessage Broadcast WhenTestRuns SaveVariable ClearSavedVariable DeleteAllOfList ReverseList DeleteAllOfDict",
  "$name",
);
allow("WhenCollision", "$with $phase $scope");
allow("WhenEnterRoom", "$room");
allow("WhenWeather", "$weather");
allow("WhenParticles WhenMotor", "$event");
allow("WhenAnimationEnds", "$clip");
allow("WhenAnimationMarker", "$marker");
allow("WhenCutsceneSignal", "$signal");
allow("WhenPlayerJoins WhenPlayerLeaves", "$player");
allow("WhenUiEvent", "$element $event");
allow("WhenUiClicked WhenUiChanged", "$element");
allow("Wait", "duration");
allow("WaitUntil", "condition");
allow("If While", "condition *body");
allow("IfElse", "condition *then_body *else_body");
allow("Repeat", "count *body");
allow("Forever", "*body");
allow("Return", "value");
allow("SwitchScene", "scene transition");
allow("PlayCutscene", "cutscene");
allow("SetTimeScale", "scale");
allow("Hitstop", "frames");
allow("Move", "steps");
allow("GoTo SetGravity ApplyImpulse SetVelocity SetCloudDrift StrikeLightning", "x y z");
allow("NavigateTo", "x y z speed");
allow("ChangePosition", "$axis by");
allow("Glide", "seconds x y z $easing");
allow("Turn SetRotation", "$axis degrees");
allow("PointTowards", "$target");
allow("SetScale", "factor");
allow("TweenScale", "factor seconds $easing");
allow("TweenRotation", "$axis degrees seconds $easing");
allow("TweenColor", "color seconds $easing");
allow("SetBody", "$body");
allow("SetTrigger", "?trigger");
allow("SetCollisionLayer", "layer");
allow("SetCollisionMask", "mask");
allow("SetDensity SetFogDensity", "density");
allow("SetMass", "mass");
allow("AddForce AddTorque ControllerMove", "$mode x y z");
allow("SetController SetMotor SetClouds SetWind SetPrecipitation SetWater", "$property value");
allow("MotorAct", "$action x y z");
allow("JointAct", "$action $joint value");
allow("CastRay", "$hits $triggers from_x from_y from_z to_x to_y to_z");
allow("CastBall", "$triggers radius from_x from_y from_z to_x to_y to_z");
allow("OverlapBall", "$triggers radius x y z");
allow("FindClosest", "$triggers range x y z");
allow("Say", "text");
allow("SetVisible", "?visible");
allow("SetColor FadeScreen", "color");
allow("SetEmissiveStrength", "strength");
allow("SetSpriteDial SetLook2d SetEmitterDial", "$dial value");
allow("PlayAnimation", "clip speed");
allow("SetAnimationSpeed", "speed");
allow("FireAnimationTrigger", "name");
allow("SetRigSlot", "slot attachment");
allow("SetSlotTint", "slot color");
allow("SetIkTarget", "constraint x y");
allow("BurstParticles", "count");
allow("SetTrailEnabled SetLightShadows SetHdrOutput SetRayTracing", "?enabled");
allow("SetEmitterPlaying", "?playing");
allow("Fracture DeleteActor", "target");
allow("Splash PuffSmoke", "x y z radius strength");
allow("SpawnDecal", "$preset x y z nx ny nz size lifetime fade");
allow("FadeDecals", "x y z radius seconds");
allow("SetCameraView", "$view");
allow("SetCameraPitch", "degrees");
allow("SetCameraFov", "fov");
allow("CameraShake", "amount");
allow("SetLetterbox", "on");
allow("SetExposure", "ev");
allow("SetLightIntensity", "intensity");
allow("SetShadowDistance", "distance");
allow("EnableVolume", "?enabled volume");
allow("SetVolumeWeight", "volume weight");
allow("SetTimeOfDay", "time");
allow("AdvanceTime", "hours");
allow("SetCloudLayer", "layer $property value");
allow("BlendWeather", "weather seconds");
allow("SetAurora", "kp");
allow("SetLightningRate", "rate");
allow("PaintTile", "map tile x y z");
allow("SetParallax", "layer $axis value");
allow("SetRenderSetting", "$setting value");
allow("SetPeakBrightness", "nits");
allow("SetGiBounces", "bounces");
allow("SetGiSamples", "samples");
allow("PlaySound", "sound volume pitch ?loop $bus");
allow("PlaySoundAt", "sound volume pitch ?loop $bus target");
allow("StopSound", "sound");
allow("StopEmitterSound", "sound target");
allow("RetuneEmitterSound", "sound volume pitch target");
allow("SetSoundVolume", "sound volume");
allow("SetSoundPitch", "sound pitch");
allow("SetBusVolume", "$bus volume");
allow("SetReverb", "$preset");
allow("MuffleUnderwater", "$bus ?enabled");
allow("CreateClone", "$of");
allow("CreateActor", "name x y z");
allow("AttachComponent DetachComponent", "$component");
allow("SetComponentField", "$component $field value");
allow("SetParent", "parent");
allow("OpenScreen CloseScreen", "screen");
allow("SetUiProp", "$prop element value");
allow("SetUiTheme", "$theme");
allow("SetElementTheme BindUi SetUiItems ScrollUi", "element value");
allow("HideElement DeleteElement FocusElement", "element");
allow("SetMouseLocked", "?locked");
allow("BindAction", "action binding");
allow("ClearActionBindings", "action");
allow("RumbleGamepad", "strength duration");
allow("SetVariable ChangeVariable AddToList", "$name value");
allow("SwitchSaveSlot DeleteSaveSlot", "slot");
allow("SetLanguage", "language");
allow("DeleteOfList", "$name index");
allow("ShiftList", "$name amount");
allow("InsertIntoList", "$name value index");
allow("ReplaceItemOfList", "$name index value");
allow("LoadJsonIntoList LoadJsonIntoDict", "$name json");
allow("SetDictValue", "$name key value");
allow("DeleteDictKey", "$name key");
allow("RunBranch", "$name");
allow("BlockHeader", "$block_id");

const operators = new Set(
  `ActionDown ActionPressed ActionReleased ActionValue ActiveVolumes ActorCount
ActorLocalPosition ActorPosition Add And AngularVelocity AnimationPlaying Atmosphere
BusVolume CameraAtBounds CameraDirection CameraPosition CameraZoom Case CastsShadows
CircleHit CollisionLayer ComponentField ControllerNumber ControllerText CurrentClip
CurrentFrame CurrentQuality CurrentScene CurrentTime CurrentWeather CutsceneTime
DictAsJson DictHasKey DictKeys DictLength DictValue DistanceTo Div DlssAvailable
DrawCalls Eq False FrameTime GamePaused GamepadAxis GamepadButtonDown GamepadConnected Gt
Gte IndexOf IsClone IsCutscenePlaying IsGrounded IsHdrDisplay IsNight IsRayTracing
IsScreenShaking IsTrigger IsTweening Join JointNumber KeyDown Language LastIndexOf Length
LetterOf LightLevel ListAmount ListAsJson ListContains ListIsEmpty ListItem
ListItemExists ListItemNumber ListLength LocalizedText Lt Lte Mass Math Mod MotorNumber
MotorText MouseButtonDown MouseDeltaX MouseDeltaY MouseDown MouseLocked MouseX MouseY Mul
MyLocalPosition MyParent MyPosition MyRotation Neq NewActor NewLine Not Or ParticleCount
ParticleEventCount ParticleEventPosition PeakBrightness PlayerConnected PlayerCount PlayerKeyDown
QueryNumber QueryText Random RayDistance RayHit RayTracingAvailable RoomContaining Round
SaveSlot SaveSlots SceneLuminance SceneNames ScreenCover SoundPlaying Sub SunElevation
Tab TileAt TimeOfDay Timer TouchCount TouchX TouchY Touching True UiExists UiFocus
UiSelectedIndex UiShown UiText UiValue Underwater Velocity WaterHeight`.split(/\s+/),
);

function literal(v) {
  object(v, "kind value");
  check(
    (v.kind === "Number" && Number.isFinite(v.value)) ||
      (v.kind === "Text" && typeof v.value === "string") ||
      (v.kind === "Bool" && typeof v.value === "boolean"),
  );
}
function value(v) {
  check(v && typeof v.kind === "string");
  switch (v.kind) {
    case "Var":
    case "Param":
      object(v, "kind name");
      name(v.name);
      break;
    case "Bool":
      object(v, "kind");
      break;
    case "Op":
      object(v, "kind op args saved");
      if (v.op === "PluginRead") {
        // A plugin reporter names its plugin and block as text in its first two slots.
        const [plugin, block] = list(v.args, 128);
        check(plugin?.kind === "Text" && block?.kind === "Text");
        pluginBlock(plugin.value, block.value, "reporter");
      } else check(operators.has(v.op), "Unsupported reporter: use a built-in web reporter");
      for (const arg of list(v.args, 128)) value(arg);
      value(v.saved);
      break;
    case "Call":
      object(v, "kind block_id args branches saved");
      id(v.block_id);
      for (const arg of list(v.args, 128)) value(arg);
      for (const branch of list(v.branches, 16)) stack(branch);
      value(v.saved);
      break;
    default:
      literal(v);
  }
}
function stack(items) {
  for (const instruction of list(items)) {
    object(instruction, "id kind");
    id(instruction.id);
    const k = instruction.kind;
    check(k && typeof k.type === "string");
    if (k.type === "Verb") {
      object(k, "type verb args");
      check(
        [
          "set_property",
          "set_surface",
          "play_layer",
          "stop_layer",
          "set_layer_weight",
          "look_at",
          "look_at_point",
          "stop_looking",
          "pass_test",
          "fail_test",
          "expect",
          "go_limp",
          "get_up",
        ].includes(k.verb),
      );
      for (const arg of list(k.args, 128)) value(arg);
      continue;
    }
    if (k.type === "CallBlock" || k.type === "BranchCallBlock") {
      object(k, k.type === "CallBlock" ? "type block_id args" : "type block_id args branches");
      id(k.block_id);
      for (const arg of list(k.args, 128)) value(arg);
      if (k.type === "BranchCallBlock") for (const branch of list(k.branches, 16)) stack(branch);
      continue;
    }
    if (k.type === "PluginBlock") {
      object(k, "type plugin block args");
      pluginBlock(k.plugin, k.block, "statement");
      for (const arg of list(k.args, 128)) value(arg);
      continue;
    }
    if (k.type === "WhenPlugin") {
      object(k, "type plugin block event args");
      pluginBlock(k.plugin, k.block, "hat");
      check(typeof k.event === "string" && /^[a-z_]{1,64}$/.test(k.event));
      for (const arg of list(k.args, 128)) check(typeof arg === "string" && arg.length <= 150);
      continue;
    }
    if (k.type === "SetReverb") {
      check(typeof k.preset === "string" &&
        ["off", "none", "", "small room", "room", "hall", "cave", "cathedral", "tunnel", "underwater"]
          .includes(k.preset.trim().toLowerCase()), "Unknown reverb: choose a room preset or Off");
    }
    const fields = commands.get(k.type);
    check(fields, "Unsupported block: remove plugin and non-browser blocks before uploading");
    const key = (f) => f.replace(/^[$?*]/, "");
    object(k, ["type", ...fields.map(key)].join(" "));
    for (const f of fields) {
      const v = k[key(f)];
      if (f.startsWith("$")) check(typeof v === "string");
      else if (f.startsWith("?")) check(typeof v === "boolean");
      else if (f.startsWith("*")) stack(v);
      else value(v);
    }
  }
}

function data(variables, lists, dicts) {
  for (const v of list(variables, 256)) {
    object(v, "name value");
    name(v.name);
    literal(v.value);
  }
  for (const [items, field] of [
    [lists, "items"],
    [dicts, "entries"],
  ]) {
    for (const item of list(items, 256)) {
      object(item, "name editor_visible editor_x editor_y " + field);
      name(item.name);
      check(
        typeof item.editor_visible === "boolean" &&
          Number.isInteger(item.editor_x) &&
          Number.isInteger(item.editor_y),
      );
      for (const entry of list(item[field])) {
        if (field === "items") literal(entry);
        else {
          object(entry, "key value");
          check(typeof entry.key === "string");
          literal(entry.value);
        }
      }
    }
  }
}

function definition(d) {
  object(d, "id identifier description pieces shape color icon");
  id(d.id);
  color(d.color);
  check(["Normal", "Ending", "ReturnsValue", "ReturnsBool"].includes(d.shape));
  check(
    typeof d.identifier === "string" &&
      typeof d.description === "string" &&
      typeof d.icon === "string" &&
      /^[a-z0-9-]{0,64}$/.test(d.icon),
  );
  let branches = 0;
  for (const p of list(d.pieces, 128)) {
    id(p?.id);
    switch (p.kind) {
      case "Label":
        object(p, "kind id text");
        name(p.text);
        break;
      case "Branch":
        object(p, "kind id name");
        name(p.name);
        branches++;
        break;
      case "Button":
        object(p, "kind id text title inputs");
        name(p.text);
        name(p.title);
        for (const key of list(p.inputs, 128)) id(key);
        break;
      case "Input":
        object(p, "kind id name value_type", "component default_value multiline ui");
        name(p.name);
        check(["Any", "Bool"].includes(p.value_type));
        for (const key of ["component", "multiline"]) if (key in p) check(typeof p[key] === "boolean");
        if (p.default_value != null) literal(p.default_value);
        if (p.ui != null) {
          object(p.ui, "", "choices screen_only");
          if ("screen_only" in p.ui) check(typeof p.ui.screen_only === "boolean");
          for (const c of list(p.ui.choices ?? [], 128)) {
            object(c, "label value");
            name(c.label);
            check(typeof c.value === "string");
          }
        }
        break;
      default:
        throw new Error(invalid);
    }
  }
  check(branches <= 16 && d.pieces.some((p) => p.kind === "Label"));
}

// A child follows its parent each frame, so a loop would never settle.
function validateParents(actors) {
  const parent = new Map();
  for (const a of actors) {
    const link = a.components.find((c) => c.component === "Parent");
    if (link) parent.set(a.id, link.parent);
  }
  for (const start of parent.keys()) {
    let at = start;
    for (let n = 0; parent.has(at); n++) {
      at = parent.get(at);
      check(at !== start && n <= parent.size, "Parent loop: hang the actor off one that isn't under it");
    }
  }
}
function actor(a, threeD, scene) {
  object(a, "id name components strands floating_values comments variables lists dicts block_defs");
  id(a.id);
  name(a.name);
  components(a, threeD, scene);
  data(a.variables, a.lists, a.dicts);
  for (const d of list(a.block_defs, 256)) definition(d);
  for (const s of list(a.strands, 1024)) {
    object(s, "id x y instructions");
    position(s);
    stack(s.instructions);
  }
  for (const item of list(a.floating_values, 512)) {
    object(item, "id x y value origin_block_id");
    position(item);
    value(item.value);
    if (item.origin_block_id !== null) id(item.origin_block_id);
  }
  for (const c of list(a.comments, 512)) {
    object(c, "id x y text collapsed attached_to");
    position(c);
    check(typeof c.text === "string" && typeof c.collapsed === "boolean");
    if (c.attached_to !== null) id(c.attached_to);
  }
}

function short(v) {
  return typeof v === "string" && v.trim().length > 0 && [...v].length <= 64 && !/\p{Cc}/u.test(v);
}
function within(v, low, high) {
  return Number.isFinite(v) && v >= low && v <= high;
}
function plain(v, fields) {
  return (
    !!v &&
    Object.getPrototypeOf(v) === Object.prototype &&
    Object.keys(v).sort().join(" ") === fields.split(" ").sort().join(" ")
  );
}

// The names the player knows, as in Blockloom's sense and input modules.
const keyNames = new Set([
  ..."space,up arrow,down arrow,left arrow,right arrow,enter,escape,shift,control,alt,tab,backspace,back".split(","),
  ..."abcdefghijklmnopqrstuvwxyz0123456789",
]);
const padButtons = new Set(
  "south east north west c z lefttrigger lefttrigger2 righttrigger righttrigger2 select start mode leftthumb rightthumb dpadup dpaddown dpadleft dpadright".split(
    " ",
  ),
);
const padAxes = new Set("leftstickx leftsticky leftz rightstickx rightsticky rightz".split(" "));

function binding(b) {
  const direction = () => Number.isInteger(b.direction) && within(b.direction, -1, 1);
  switch (b?.binding) {
    case "Key":
      // A single printable character works as itself.
      return plain(b, "binding key") && (keyNames.has(b.key) || /^[^\s\p{Cc}]$/u.test(b.key));
    case "Mouse":
      return plain(b, "binding button") && ["Left", "Right", "Middle"].includes(b.button);
    case "GamepadButton":
      return plain(b, "binding button") && padButtons.has(b.button);
    case "GamepadAxis":
      return plain(b, "binding axis direction") && padAxes.has(b.axis) && direction();
    case "MouseDelta":
      return plain(b, "binding axis direction") && ["x", "y"].includes(b.axis) && direction();
  }
  return false;
}

function processor(p) {
  switch (p?.processor) {
    case "DeadZone":
      return plain(p, "processor min max") && within(p.min, 0, 1) && within(p.max, 0, 1);
    case "Scale":
      return plain(p, "processor x y") && within(p.x, -100, 100) && within(p.y, -100, 100);
    case "Invert":
      return plain(p, "processor x y") && typeof p.x === "boolean" && typeof p.y === "boolean";
    case "Normalize":
      return plain(p, "processor");
  }
  return false;
}

// New editor exports include the headset defaults. Older projects omit them.
const nativeAndroid = { ...starter.android, headset: false };
const nativeQuality = { ...starter.settings.quality, vr_edges: "Full", vr_mode: "Default", vr_refresh_hz: 0 };

// Custom actions, sounds and the rest the browser plays; it picks its own quality and display.
function validateSettings(settings) {
  object(settings, "quality input sound display", "style screens");
  if (Object.hasOwn(settings, "style")) interfaceFile(settings.style, "blockstyle");
  if (Object.hasOwn(settings, "screens")) interfaceLayers(settings.screens);
  check(
    (same(settings.quality, starter.settings.quality) || same(settings.quality, nativeQuality)) &&
      same(settings.display, starter.settings.display),
    "Unsupported render settings: export a fresh copy from the editor",
  );
  const { sound } = settings;
  check(
    plain(sound, "master_volume music_volume sfx_volume") && Object.values(sound).every((v) => within(v, 0, 2)),
    "Invalid sound settings: keep each volume within 0 to 2",
  );
  object(settings.input, "actions", "touch_controls");
  check(
    !Object.hasOwn(settings.input, "touch_controls") || typeof settings.input.touch_controls === "boolean",
    "Invalid input settings: turn on-screen touch controls on or off again in Blockloom",
  );
  const actions = settings.input.actions;
  check(Array.isArray(actions) && actions.length <= 64, "Too many input actions: use up to 64");
  const names = new Set();
  const bindings = (v) => Array.isArray(v) && v.length <= 16 && v.every(binding);
  for (const a of actions) {
    const fine =
      a &&
      Object.getPrototypeOf(a) === Object.prototype &&
      Object.keys(a).every((k) => ["name", "bindings", "kind", "composite", "processors", "map", "player", "touch_image", "touch_label"].includes(k)) &&
      short(a.name) &&
      !names.has(a.name.toLowerCase()) &&
      bindings(a.bindings) &&
      (!Object.hasOwn(a, "kind") || ["Axis", "Vector2"].includes(a.kind)) &&
      (!Object.hasOwn(a, "composite") ||
        (plain(a.composite, "left right up down") && Object.values(a.composite).every(bindings))) &&
      (!Object.hasOwn(a, "processors") ||
        (Array.isArray(a.processors) && a.processors.length <= 8 && a.processors.every(processor))) &&
      (!Object.hasOwn(a, "map") || short(a.map)) &&
      (!Object.hasOwn(a, "touch_image") || /^image-[a-f0-9]{32}$/.test(a.touch_image)) &&
      (!Object.hasOwn(a, "touch_label") || short(a.touch_label)) &&
      (!Object.hasOwn(a, "player") || (Number.isInteger(a.player) && within(a.player, 1, 8)));
    check(
      fine,
      "Invalid input action: use a unique name up to 64 characters, known keys and buttons, up to 16 bindings per list and up to 8 processors",
    );
    names.add(a.name.toLowerCase());
  }
}

// A project's own physics material library and layer matrix.
function validatePhysics(physics) {
  const error = "Unsupported physics settings: export a fresh copy from the editor";
  object(physics, "schema_version profile materials layers");
  check(Number.isInteger(physics.schema_version) && within(physics.schema_version, 0, 1), error);
  check(["Legacy", "Unity"].includes(physics.profile), error);
  object(physics.layers, "", "names disabled_3d disabled_2d");
  const { names = [], disabled_3d = [], disabled_2d = [] } = physics.layers;
  check(Array.isArray(names) && names.length <= 32 && names.every((n) => typeof n === "string" && [...n].length <= 64 && !/\p{Cc}/u.test(n)), error);
  for (const pairs of [disabled_3d, disabled_2d])
    check(
      Array.isArray(pairs) &&
        pairs.length <= 528 &&
        pairs.every(
          (p) =>
            Array.isArray(p) &&
            p.length === 2 &&
            p.every((n) => Number.isInteger(n) && within(n, 1, 32)) &&
            p[0] <= p[1],
        ),
      error,
    );
  object(physics.materials, "materials");
  const materials = physics.materials.materials;
  check(Array.isArray(materials) && materials.length <= 64, "Too many physics materials: use up to 64");
  const ids = new Set();
  const combine = ["Average", "Minimum", "Multiply", "Maximum"];
  for (const m of materials) {
    const body = m?.material;
    const fine =
      plain(m, "id name dimension material") &&
      typeof m.id === "string" &&
      /^[a-zA-Z0-9_-]{1,100}$/.test(m.id) &&
      !ids.has(m.id) &&
      short(m.name) &&
      within(body?.bounciness, 0, 1) &&
      (m.dimension === "Three"
        ? plain(body, "static_friction dynamic_friction bounciness friction_combine bounce_combine") &&
          within(body.static_friction, 0, 1000) &&
          within(body.dynamic_friction, 0, 1000) &&
          combine.includes(body.friction_combine) &&
          combine.includes(body.bounce_combine)
        : m.dimension === "Two" && plain(body, "friction bounciness") && within(body.friction, 0, 1000));
    check(fine, "Invalid physics material: check its name, friction and bounciness");
    ids.add(m.id);
  }
}

// Game systems run in the player like scripts: each names its packed
// WebAssembly build. Disabled ones stay out of the export.
function validateSystems(systems, sceneIds) {
  const seen = new Set();
  for (const system of list(systems, 16)) {
    object(system, "id path", "scenes");
    check(
      typeof system.id === "string" &&
        system.id.trim() === system.id &&
        system.id.length >= 1 &&
        system.id.length <= 100 &&
        !/[\u0000-\u001f]/.test(system.id) &&
        !seen.has(system.id) &&
        typeof system.path === "string" &&
        /^asset-[a-f0-9]{32}$/.test(system.path),
      "Invalid game system: export a fresh copy from the editor",
    );
    seen.add(system.id);
    if (Object.hasOwn(system, "scenes")) {
      const scenes = list(system.scenes, 16);
      check(
        scenes.length > 0 && scenes.every((id) => sceneIds.has(id)) && new Set(scenes).size === scenes.length,
        "Invalid game system scenes: export a fresh copy from the editor",
      );
    }
  }
}

export function validateProject(project, { publish = false, description = "", detached = false } = {}) {
  // Drawing coordinates and embedded PNGs have their own strict schema and size limits.
  const drawings = new WeakSet();
  if (Array.isArray(project?.plugin_resources)) {
    const entries = project.plugin_resources.find((r) => r?.type_id === "Library")?.payload;
    if (entries && Object.getPrototypeOf(entries) === Object.prototype) {
      for (const [id, item] of Object.entries(entries)) {
        if (!/^image-[a-f0-9]{32}$/.test(id) || !item?.drawing) continue;
        validateDrawing(item);
        drawings.add(item.drawing);
      }
    }
  }
  inspect(project, publish, 0, { left: 100000, drawings });
  if (publish) inspect(description, true);
  if (detached)
    check(
      new TextEncoder().encode(JSON.stringify(project)).length <= documentBytes,
      "Scene and script data exceeds 8 MiB without media.",
    );
  object(project, Object.keys(starter).join(" "), "multiplayer plugin_resources physics systems");
  if (Object.hasOwn(project, "physics")) validatePhysics(project.physics);
  if (Object.hasOwn(project, "multiplayer")) {
    // Eight guests is the legacy default. New games store one to seven guests.
    const guests = project.multiplayer?.max_guests;
    check(
      Number.isInteger(guests) &&
        guests >= 1 &&
        (guests < maxPlayers || guests === 8) &&
        same(project.multiplayer, { enabled: true, max_guests: guests, port: 7777, announce: false }),
      "Unsupported network settings: use Multiplayer in the web editor",
    );
  }
  id(project.id);
  name(project.name);
  check(project.icon === "" && (same(project.android, starter.android) || same(project.android, nativeAndroid)));
  validateSettings(project.settings);
  const scenes = list(project.scenes, 16);
  const names = new Set();
  const ids = new Set();
  const actorIds = new Set();
  const paths = new Set();
  for (const scene of scenes) {
    object(scene, "id name path actors world");
    id(scene.id);
    name(scene.name);
    check(
      scene.name.length <= 100 &&
        scene.name.trim() === scene.name &&
        !scene.name.startsWith(".") &&
        !scene.name.endsWith(".") &&
        !/[\\/:*?"<>|]/.test(scene.name),
    );
    check(scene.path === "assets/scenes/" + scene.name + ".blockscene");
    const lower = scene.name.toLowerCase();
    check(!ids.has(scene.id) && !names.has(lower) && !paths.has(scene.path));
    ids.add(scene.id);
    names.add(lower);
    paths.add(scene.path);
    check(["TwoD", "ThreeD"].includes(scene.world?.mode));
    sceneDocument(scene, actorIds, physicsMaterials(project));
    const links=scene.actors.reduce((sum,a)=>sum+(a.components.find(c=>c.component==="Animation")?.animation.ragdoll?.bones.length??0),0);
    check(links<=256,"Use at most 256 simulated ragdoll bones per scene.");
  }
  check(ids.has(project.default_scene) && ids.has(project.active_scene));
  if (Object.hasOwn(project, "systems")) validateSystems(project.systems, ids);
  const active = scenes.find((s) => s.id === project.active_scene);
  check(
    same(active.actors, project.actors) && same(active.world, project.world),
    "Inconsistent scene data: export a fresh copy from the editor",
  );
  data(project.globals, project.global_lists, project.global_dicts);
  validatePrefabs(project, actor);
  validateModels(project, detached);
  if (!detached) withinBudget(measure(project));
  validateEnvironmentLinks(project);
}

// The world's Say bubble style, drawn as the desktop draws it. Custom
// bubble fonts wait for Loom to load fonts.
function speechBubble(style) {
  object(style, "background border text font_size max_width padding offset font_asset");
  for (const v of [style.background, style.border, style.text]) color(v);
  check(Number.isFinite(style.font_size) && style.font_size >= 1 && style.font_size <= 200);
  check(Number.isFinite(style.max_width) && style.max_width >= 40 && style.max_width <= 2000);
  point(style.padding, 2, 200);
  check(style.padding.every((v) => v >= 0));
  point(style.offset, 2, 2000);
  if (style.font_asset !== null && style.font_asset !== "") {
    throw new Error("Invalid speech bubble: Loom cannot use a custom bubble font yet.");
  }
}

// Navigation areas and links the player's navmesh routes "navigate to" by.
function navigation(settings) {
  object(settings, "areas links");
  const cost = (c) => check(Number.isFinite(c) && c >= 0 && c <= 1000);
  for (const area of list(settings.areas, 256)) {
    object(area, "center size cost layers");
    point(area.center, 2, 1000000);
    point(area.size, 2, 1000000);
    check(area.size.every((v) => v >= 0));
    cost(area.cost);
    check(Number.isInteger(area.layers) && area.layers >= 0 && area.layers <= 0xffffffff);
  }
  for (const link of list(settings.links, 256)) {
    object(link, "from to bidirectional cost layers");
    point(link.from, 2, 1000000);
    point(link.to, 2, 1000000);
    check(typeof link.bidirectional === "boolean");
    cost(link.cost);
    check(Number.isInteger(link.layers) && link.layers >= 0 && link.layers <= 0xffffffff);
  }
}

function hearingRules(rows) {
  const seen = new Set();
  const bytes = new TextEncoder();
  const line = (s) => typeof s === "string" && bytes.encode(s).length <= 128 && !/\p{Cc}/u.test(s);
  let listeners = 0;
  for (const cue of list(rows, 128)) {
    object(cue, "sound", "player listeners message radius path caption directional priority coalesce");
    const { sound, player = "", message = "", caption = "", radius = 0, path = "Opening",
      directional = false, priority = 0, coalesce = false } = cue;
    check(typeof sound === "string" && sound && sound.trim() === sound && sound.length <= 64 &&
      !/\p{Cc}/u.test(sound) && !seen.has(sound));
    seen.add(sound);
    const names = list(cue.listeners === undefined ? [] : cue.listeners, 512);
    listeners += names.length;
    check(listeners <= 2048 && names.every((s) => line(s) && s.trim()));
    check(line(player) && line(message) && line(caption));
    check((!names.length || message.trim()) && (!caption.trim() || player.trim()));
    check(within(radius, 0, 45) && ["Direct", "Opening"].includes(path));
    check(Number.isInteger(priority) && within(priority, 0, 255));
    check(typeof directional === "boolean" && typeof coalesce === "boolean");
  }
  return rows;
}

function soundscape(value, threeD) {
  const out = { ...starter.world.soundscape };
  const spec = value?.reverb;
  object(spec, "mix size decay damping excursion");
  check(validRoom([spec.mix, spec.size, spec.decay, spec.damping, spec.excursion]),
    "Invalid room: use 0 to 1 for each dial and 0.1 to 20 seconds for decay");
  out.reverb = spec;
  const buses = list(value.reverb_buses, 3);
  check(new Set(buses).size === buses.length && buses.every((bus) => ["Master", "Sfx", "Music"].includes(bus)),
    "Invalid reverb buses: choose each bus at most once");
  out.reverb_buses = buses;
  if (typeof value?.strict_emitters === "boolean") out.strict_emitters = value.strict_emitters;
  if (threeD) {
    const occlusion = value?.occlusion;
    object(occlusion, "enabled wall_gain wall_muffle max_walls obstruction");
    check(typeof occlusion.enabled === "boolean" &&
      [occlusion.wall_gain, occlusion.wall_muffle, occlusion.obstruction].every((v) => within(v, 0, 1)) &&
      Number.isInteger(occlusion.max_walls) && within(occlusion.max_walls, 1, 16));
    out.occlusion = occlusion;
    if (Object.hasOwn(value, "hearing")) out.hearing = hearingRules(value.hearing);
  }
  return out;
}

function sceneDocument(project, ids, materials) {
  check(project.world && typeof project.world === "object");
  const { background, gravity, fixed_rate } = project.world;
  color(background);
  point(gravity, 3, 100000);
  // The player steps the world 10 to 240 times a second, as its project asks.
  if (typeof fixed_rate !== "number" || !(fixed_rate >= 10 && fixed_rate <= 240)) {
    throw new Error("Invalid fixed rate: use 10 to 240 steps a second.");
  }
  interfaceDocument(project.world.interface);
  if (Object.hasOwn(project.world, "screens")) interfaceLayers(project.world.screens);
  speechBubble(project.world.speech_bubble);
  navigation(project.world.navigation);
  const { mode, camera, lighting } = project.world;
  const threeD = mode === "ThreeD";
  const expected = {
    ...starter.world,
    background,
    gravity,
    fixed_rate,
    interface: project.world.interface,
    ...(Object.hasOwn(project.world, "screens") && { screens: project.world.screens }),
    speech_bubble: project.world.speech_bubble,
    navigation: project.world.navigation,
    soundscape: soundscape(project.world.soundscape, threeD),
  };
  // Current GPUI writes these fields even when the effects are disabled.
  const defaults = {
    lighting2d: { bounce: 0, bounce_color: "#B4B4B4", bounce_cell: 8 },
    clouds: { blockiness: 0, step_size: 8, edge_softness: 0.25, top_tint: "#FFF9F3", underside_tint: "#D3E1FF", sun_light: 1, reuse: false },
  };
  for (const [section, fields] of Object.entries(defaults)) {
    const values = project.world[section];
    if (!values || !Object.keys(fields).some((key) => Object.hasOwn(values, key))) continue;
    expected[section] = { ...expected[section], ...fields };
  }
  if (threeD) {
    object(camera, "position look_at zoom");
    point(camera.position, 3);
    point(camera.look_at, 3);
    check(Math.hypot(...camera.position.map((v, i) => v - camera.look_at[i])) >= 0.01);
    number(camera.zoom, 100);
    check(camera.zoom >= 0.01);
    check(lighting && typeof lighting === "object");
    const { light_direction, light_color, ambient_color, illuminance, ambient_brightness } = lighting;
    point(light_direction, 3);
    check(Math.hypot(...light_direction) > 0);
    color(light_color);
    color(ambient_color);
    number(illuminance, 100000);
    number(ambient_brightness, 1000);
    check(illuminance >= 0 && ambient_brightness >= 0);
    expected.mode = mode;
    expected.camera = camera;
    expected.lighting = {
      ...starter.world.lighting,
      light_direction,
      light_color,
      ambient_color,
      illuminance,
      ambient_brightness,
    };
  }
  if (!threeD) {
    // The 2D view's zoom and rules, framed by the player as desktop Play does.
    object(camera, "position look_at zoom");
    number(camera.zoom, 100);
    check(camera.zoom >= 0.01, "Invalid world camera: use a zoom of 0.01 to 100.");
    expected.camera = { ...starter.world.camera, zoom: camera.zoom };
    expected.camera2d = camera2d(project.world.camera2d);
    expected.lightning = lightning(project.world.lightning);
  }
  if (threeD) {
    const { vfx } = project.world;
    object(vfx, "budget cpu_only");
    check(
      Number.isInteger(vfx.budget) && vfx.budget >= 1 && vfx.budget <= 4000000 && typeof vfx.cpu_only === "boolean",
      "Invalid particle budget: use 1 to 4000000 live particles",
    );
    expected.vfx = vfx;
    validateEnvironment(project.world, expected);
  }
  check(same(project.world, expected));
  let cells = 0;
  const count = { Terrain: 0, Light: 0, Camera: 0, Emitter: 0 };
  for (const a of list(project.actors, 128)) {
    actor(a, threeD, project);
    cells += a.components.find((c) => c.component === "Look").visual.tilemap?.tiles.length ?? 0;
    check(cells <= 4096, "Too many tiles: use at most 4,096 cells per scene");
    for (const c of a.components) if (Object.hasOwn(count, c.component)) count[c.component]++;
    check(!ids.has(a.id));
    ids.add(a.id);
  }
  validateSceneBodies(project.actors, threeD, materials);
  validateParents(project.actors);
  check(project.actors.length > 0 && count.Terrain <= 4 && count.Light <= 8 && count.Camera <= 1 && count.Emitter <= 32);
}
