import { bodyComponent } from "../public/scene.js";
import { constraint } from "../public/joints.js";
import { defaults } from "../public/surface-defaults.js";
import { meshRecord, pack, positionPrecision } from "../public/model-data.js";

const tau = 2 * Math.PI;

// Four swept sheet-metal blades. Twist the tips so the highlights travel
// across each blade when the fan turns.
function rotor() {
  const vertices = [],
    indices = [];
  const outline = [
    [0.06, -0.04, 0],
    [0.44, -0.17, -0.06],
    [1.01, -0.03, -0.09],
    [1.22, 0.28, -0.03],
    [1.13, 0.51, 0.04],
    [0.75, 0.63, 0.1],
    [0.37, 0.38, 0.08],
    [0.06, 0.1, 0.02],
  ];
  for (let i = 0; i < 4; i++) {
    const angle = (i * tau) / 4;
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const start = vertices.length / 3;
    for (const [x, y, z] of outline) vertices.push(x * c - y * s, x * s + y * c, z);
    for (let j = 1; j < outline.length - 1; j++) indices.push(start, start + j, start + j + 1);
  }
  return { vertices, indices };
}

function lathe(profile, count = 12) {
  const vertices = [],
    indices = [];
  for (const [row, [radius, y]] of profile.entries()) {
    for (let i = 0; i < count; i++) {
      const angle = (tau * i) / count;
      vertices.push(radius * Math.cos(angle), y, radius * Math.sin(angle));
      const a = row * count + i,
        b = row * count + ((i + 1) % count);
      if (row > 0) indices.push(a - count, a, b, b, b - count, a - count);
    }
  }
  return { vertices, indices };
}

export function workshop(project, { box, sphere, script, key, num, op, block, surface }) {
  const cream = "#E7D9AD",
    marine = "#21565F",
    brass = "#CE8741",
    dark = "#233039",
    red = "#EB5627";
  const meshes = {};
  project.plugin_resources = [{ ...meshRecord, payload: meshes }];
  function mesh(name, position, color, { vertices, indices }, rotation = [0, 0, 0]) {
    const id = "mesh-" + crypto.randomUUID().replaceAll("-", "");
    const scale = [0, 1, 2].map(
      (axis) => 2 * Math.max(...vertices.filter((_, i) => i % 3 === axis).map(Math.abs)),
    );
    const positions = Int16Array.from(vertices, (v, i) => Math.round((positionPrecision * v) / scale[i % 3]));
    meshes[id] = {
      positions: pack(positions),
      indices: pack(Uint16Array.from(indices)),
      colors: pack(new Uint8Array(vertices.length).fill(255)),
      normals: null,
      metalness: 90,
      roughness: 110,
      texture: null,
      clips: [],
    };
    const actor = box(name, position, scale, color, undefined, rotation);
    actor.components.find((c) => c.component === "Look").visual = {
      shape: "Model",
      path: id,
      tint: color,
      scale,
      animation: "",
    };
    return actor;
  }

  const { world } = project;
  world.background = "#23313A";
  world.camera = { position: [2.2, 3.35, 7.6], look_at: [0, 1.76, 0], zoom: 1.16 };
  Object.assign(world.lighting, { ambient_brightness: 50, illuminance: 8300, light_direction: [-5, 7, 6] });
  const blades = mesh("Blades", [-1, 2.2, 0.23], red, rotor(), [0, 0, 12]);
  const variable = (name) => ({ kind: "Var", name });
  const set = (name, v) => block("SetVariable", { name, value: num(v) });
  const rotorBody = bodyComponent("Dynamic");
  rotorBody.physics.lock_rotation = false;
  const axle = constraint("Hinge");
  axle.constraint.name = "Axle";
  Object.assign(axle.constraint.motor, { mode: "Velocity", target: 120, damping: 20, max_force: 30 });
  blades.components.push(rotorBody, axle);
  const speeds = [0, 120, 360, 720];
  const motor = (i) => block("JointAct", { joint: "Axle", action: "MotorSpeed", value: num(speeds[i]) });
  const message = (i) => (i ? "Speed " + i : "Stop");
  for (const [i, k] of ["space", "1", "2", "3"].entries()) {
    script(blades, 36 + 310 * i, key(k), motor(i));
    script(blades, 188 + 310 * i, block("WhenMessage", { name: message(i) }), motor(i));
  }

  box("Desktop", [0, -0.14, -2], [22, 0.28, 12], "#A75635");
  box("Wall", [0, 3.45, -2.7], [28, 7, 0.18], "#34515B");
  box("Skirting", [0, 0.16, -2.55], [28, 0.32, 0.16], "#263E47");
  box("Rubber foot", [-1, 0.065, 0], [1.96, 0.13, 1.48], dark);
  box("Fan base", [-1, 0.205, 0], [1.9, 0.2, 1.43], marine);
  for (let i = 0; i < 4; i++) {
    const button = box(
      i ? "Speed " + i : "Stop",
      [-1.54 + 0.36 * i, 0.38, 0.43],
      [0.31, 0.16, 0.36],
      i ? cream : red,
    );
    script(button, 36, block("WhenClicked"), block("Broadcast", { name: message(i) }));
  }
  box("Column", [-1, 1.22, -0.46], [0.42, 1.9, 0.4], marine);
  box("Column trim", [-1, 0.56, -0.46], [0.45, 0.11, 0.43], brass);
  mesh(
    "Motor",
    [-1, 2.2, -0.33],
    marine,
    lathe([
      [0, -0.5],
      [0.33, -0.5],
      [0.47, -0.32],
      [0.47, 0.5],
      [0, 0.5],
    ]),
    [90, 0, 0],
  );
  const hub = sphere("Hub", [-1, 2.2, 0.48], 0.32, cream);
  surface(hub, { roughness: 0.28, metallic: 0.28 });
  sphere("Pin", [-1, 2.2, 0.74], 0.12, brass);
  for (let i = 0; i < 20; i++) {
    const angle = (i * tau) / 20;
    box(
      "Rim " + (i + 1),
      [-1 + 1.43 * Math.cos(angle), 2.2 + 1.43 * Math.sin(angle), 0.2],
      [0.105, 0.47, 0.34],
      marine,
      undefined,
      [0, 0, i * 18],
    );
  }
  for (let i = 0; i < 3; i++)
    box("Rear stay " + (i + 1), [-1, 2.2, -0.025], [0.049, 2.82, 0.14], brass, undefined, [0, 0, i * 60]);

  mesh(
    "Lamp base",
    [1.97, 0.115, -0.4],
    dark,
    lathe([
      [0, -0.115],
      [0.79, -0.115],
      [0.76, 0.01],
      [0.56, 0.115],
      [0, 0.115],
    ]),
  );
  const pole = box("Brass stem", [1.97, 1.56, -0.4], [0.106, 2.68, 0.106], brass);
  surface(pole, { roughness: 0.34, metallic: 0.64 });
  const shade = mesh(
    "Shade",
    [1.97, 2.94, -0.4],
    cream,
    lathe([
      [1, -0.46],
      [0.61, 0.46],
      [0.56, 0.46],
      [0.94, -0.46],
    ]),
  );
  const bulb = sphere("Bulb", [1.97, 2.43, -0.4], 0.26, "#FFE5AF");
  surface(bulb, { emissive: "#FFCF76", emissive_energy: 3 });
  const lamp = structuredClone(defaults.Light);
  Object.assign(lamp.light, { color: "#FFCA7C", intensity: 105, range: 6 });
  bulb.components.push(lamp);
  bulb.variables.push({ name: "lit", value: num(1) });
  function light(on) {
    return [
      set("lit", on ? 1 : 0),
      block("SetLightIntensity", { intensity: num(on ? 105 : 0) }),
      block("SetEmissiveStrength", { strength: num(on ? 3 : 0) }),
    ];
  }
  for (const part of [shade, bulb])
    script(part, 36, block("WhenClicked"), block("Broadcast", { name: "Switch lamp" }));
  script(bulb, 216, key("l"), block("Broadcast", { name: "Switch lamp" }));
  script(
    bulb,
    396,
    block("WhenMessage", { name: "Switch lamp" }),
    block("IfElse", {
      condition: op("Eq", variable("lit"), num(1)),
      then_body: light(false),
      else_body: light(true),
    }),
  );
  box("Notebook cover", [1.24, 0.055, 1.09], [1.7, 0.11, 1.04], dark, undefined, [0, 11, 0]);
  box("Pages", [1.24, 0.15, 1.09], [1.63, 0.12, 1], cream, undefined, [0, 11, 0]);
  box("Notebook", [1.24, 0.24, 1.09], [1.7, 0.06, 1.04], "#427F75", undefined, [0, 11, 0]);
  box("Pencil", [1.32, 0.31, 1.06], [1.33, 0.08, 0.08], "#EDA825", undefined, [0, 34, 0]);
}
