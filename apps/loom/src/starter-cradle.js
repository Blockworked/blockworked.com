import { constraint } from "../public/joints.js";

export function cradle(
  project,
  { box, sphere, script, key, num, text, op, block, everyFrame, vec, surface },
) {
  const { world } = project;
  // Keep travel at 3.8 m/s below the 20 mm gap so impacts resolve one pair at a time.
  world.fixed_rate = 240;
  const radius = 0.4;
  const spacing = 2 * radius + 0.02;
  world.camera = { position: [1.3, 3.1, 8.3], look_at: [0, 1.62, 0], zoom: 1.28 };
  world.background = "#8A513E";
  Object.assign(world.lighting, { light_direction: [-3, 6, 4], illuminance: 7600, ambient_brightness: 68 });
  Object.assign(world.lighting.ray_tracing, { enabled: true, bounces: 2, samples: 1 });
  const ink = "#183234",
    brass = "#CB8D40",
    steel = "#E0E7F0";
  for (let i = -2; i <= 2; i++) {
    const name = "Ball " + (i + 3);
    const x = i * spacing;
    const ball = sphere(name, [x, 0.73, 0], radius, steel, "Dynamic");
    surface(ball, { metallic: 0.81, roughness: 0.065 });
    Object.assign(ball.components.find((c) => c.component === "Body").physics, {
      lock_rotation: false,
      friction: 0,
      restitution: 1,
    });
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
    // The rod ends inside the polished ball, just below the surface.
    const link = box("Rod " + (i + 3), [x, 1.95, 0], [0.03, 1.76, 0.03], ink);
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
    box("Clamp " + (i + 3), [x, 2.83, 0], [0.12, 0.19, 0.19], brass);
  }
  box("Cross bar", [0, 2.83, 0], [5.46, 0.145, 0.145], ink);
  box("Foot", [0, 0.13, -0.3], [5.8, 0.26, 2.3], ink);
  box("Plinth", [0, 0.27, -0.3], [5.67, 0.06, 2.18], brass);
  for (const sign of [-1, 1]) {
    box("Post " + sign, [sign * 2.6, 1.57, -0.85], [0.14, 2.69, 0.14], ink);
    box("Arm " + sign, [sign * 2.6, 2.83, -0.45], [0.16, 0.16, 1.16], brass);
    box("Collar " + sign, [sign * 2.6, 0.43, -0.85], [0.21, 0.26, 0.21], brass);
  }
  box("Desk", [0, -0.2, 1.55], [25, 0.4, 8.5], "#D19052");
  box("Wall", [0, 3, -3], [22, 8, 0.2], "#8EBEB2");
  box("Dado", [0, 0.6, -2.83], [22, 1.2, 0.12], "#28555C");
  for (let i = -1; i <= 1; i++) {
    const window = box("Window " + (i + 2), [-1 + i * 2.2, 3.2, 9], [2.04, 5.2, 0.11], "#FFEDD2");
    surface(window, { emissive: "#FFEDD2", emissive_energy: 3 });
  }
}
