import parts from "./starter-objects/cradle.json" with { type: "json" };
import desk from "./starter-objects/desk.json" with { type: "json" };
import { objects, roundBody } from "./starter-objects.js";
import { constraint } from "../public/joints.js";

export function cradle(project, { box, script, key, num, text, op, block, everyFrame, vec, surface }) {
  const model = objects(project, box, { ...parts, ...desk });
  const { world } = project;
  // Keep travel at 3.8 m/s below the 20 mm gap so impacts resolve one pair at a time.
  world.fixed_rate = 240;
  const radius = 0.4;
  const spacing = 2 * radius + 0.02;
  world.camera = { position: [0.5, 3.8, 8.7], look_at: [0, 1.41, 0], zoom: 1.28 };
  world.background = "#8A513E";
  Object.assign(world.lighting, { light_direction: [-3, 6, 4], illuminance: 9400, ambient_brightness: 86 });
  Object.assign(world.lighting.ray_tracing, { enabled: true, bounces: 2, samples: 1 });
  for (let i = -2; i <= 2; i++) {
    const name = "Ball " + (i + 3);
    const x = i * spacing;
    const ball = model("ball", name, [x, 0.73, 0], [0.8, 0.8, 0.8], "#FFFFFF", "Dynamic");
    surface(ball, { metallic: 0.72, roughness: 0.065 });
    Object.assign(ball.components.find((c) => c.component === "Body").physics, {
      lock_rotation: false,
      friction: 0,
      restitution: 1,
    });
    roundBody(ball, radius);
    const hinge = constraint("Hinge");
    hinge.constraint.anchor = [0, 2.1, 0];
    hinge.constraint.limit = { enabled: true, min: -65, max: 65 };
    ball.components.push(hinge);
    const pull = () => block("SetVelocity", vec(i > 0 ? 3.8 : -3.8, 0, 0));
    if (Math.abs(i) === 2) {
      script(ball, 40, key(i > 0 ? "right arrow" : "left arrow"), pull());
      script(ball, 200, block("WhenClicked"), pull());
    }
    script(ball, 360, key("space"), block("SetVelocity", vec(0, 0, 0)));
    // Give the base priority over the strings in the gallery triangle budget.
    if (i === -2) model("base", "Foot", [0, 0.15, 0], [8.2, 0.3, 3.44]);
    const link = model("link", "Rod " + (i + 3), [x, 1.95, 0], [0.12, 1.76, 2.42]);
    const at = (axis) => op("ActorPosition", text(name), text(axis));
    const middle = (axis, pivot) =>
      op("Add", num(pivot), op("Mul", num(0.88 / 2.1), op("Sub", at(axis), num(pivot))));
    const slope = op("Div", op("Sub", at("X"), num(x)), op("Sub", num(2.83), at("Y")));
    script(
      link,
      40,
      ...everyFrame(
        block("GoTo", { x: middle("X", x), y: middle("Y", 2.83), z: num(0) }),
        block("SetRotation", { axis: "Z", degrees: op("Math", text("Atan"), slope) }),
      ),
    );
  }
  for (const sign of [-1, 1]) {
    const z = sign * 1.19;
    model("beam", "Cross bar " + sign, [0, 2.83, z], [6.37, 0.156, 0.138]);
    model("left", "Left post " + sign, [-3.531, 1.604, z], [0.693, 2.608, 0.138]);
    model("right", "Right post " + sign, [3.531, 1.604, z], [0.693, 2.608, 0.138]);
  }
  model("desk", "Desk", [0, 0, 0], [18, 0.1, 7.6]);
  box("Wall", [0, 3, -3.9], [22, 8, 0.2], "#A6C3C4");
  // Off-camera light panels give the steel a distinct reflection.
  for (let i = -1; i <= 1; i++) {
    const window = box("Window " + (i + 2), [-1 + i * 2.2, 3.2, 9], [2.04, 5.2, 0.11], "#FFEDD2");
    surface(window, { emissive: "#FFEDD2", emissive_energy: 3 });
  }
}
