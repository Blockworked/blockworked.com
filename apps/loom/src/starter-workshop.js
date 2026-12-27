import { bodyComponent } from "../public/scene.js";
import { constraint } from "../public/joints.js";
import { defaults } from "../public/surface-defaults.js";
import parts from "./starter-objects/workshop.json" with { type: "json" };
import desk from "./starter-objects/desk.json" with { type: "json" };
import { objects } from "./starter-objects.js";

export function workshop(project, { box, sphere, script, key, num, op, block, surface }) {
  const model = objects(project, box, { ...parts, ...desk });
  const { world } = project;
  world.background = "#B8CABB";
  world.camera = { position: [1.4, 4.3, 8.1], look_at: [0, 1.6, 0], zoom: 1.23 };
  Object.assign(world.lighting, { ambient_brightness: 88, illuminance: 9200, light_direction: [-4, 7, 5] });
  const blades = model("rotor", "Blades", [-1.18, 2.2, 0.214], [2.598, 2.598, 0.376], "#75ACD8");
  const variable = (name) => ({ kind: "Var", name });
  const set = (name, v) => block("SetVariable", { name, value: num(v) });
  const rotorBody = bodyComponent("Dynamic");
  rotorBody.physics.lock_rotation = false;
  // Match the original axle inertia with the thicker imported blades.
  rotorBody.physics.mass = 1.05;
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

  model("desk", "Desktop", [0, 0, 0], [18, 0.1, 7.2]);
  model("motor", "Motor", [-1.18, 2.219, -0.44], [0.936, 0.973, 1.452]);
  model("stand", "Fan base", [-1.18, 0.95, -0.598], [1.885, 1.9, 1.885]);
  for (let i = 0; i < 4; i++) {
    const button = model(
      "switch",
      message(i),
      [-1.66 + 0.32 * i, 0.275, -0.17],
      [0.3, 0.33, 0.3],
      i ? "#FFFFFF" : "#FF644F",
    );
    script(button, 36, block("WhenClicked"), block("Broadcast", { name: message(i) }));
  }
  model("ceramic", "Lamp base", [1.57, 1.075, -0.4], [0.888, 2.15, 0.888]);
  const shade = model("shade", "Shade", [1.57, 2.764, -0.4], [1.57, 1.792, 1.57]);
  model("bulb", "Socket", [1.57, 2.21, -0.4], [0.229, 0.12, 0.229]);
  const bulb = sphere("Bulb", [1.57, 2.29, -0.4], 0.235, "#FFE5AF");
  surface(bulb, { emissive: "#FFCF76", emissive_energy: 3 });
  const lamp = structuredClone(defaults.Light);
  Object.assign(lamp.light, { color: "#FFCA7C", intensity: 640, range: 6 });
  bulb.components.push(lamp);
  bulb.variables.push({ name: "lit", value: num(1) });
  function light(on) {
    return [
      set("lit", on ? 1 : 0),
      block("SetLightIntensity", { intensity: num(on ? 640 : 0) }),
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
  model("book", "Notebook", [0.75, 0.104, 0.84], [0.208, 1.453, 1.254], "#FFFFFF", undefined, [0, 11, 90]);
}
