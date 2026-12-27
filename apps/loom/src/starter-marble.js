import parts from "./starter-objects/marble.json" with { type: "json" };
import { objects, roundBody } from "./starter-objects.js";
import { colliderComponent } from "../public/body-data.js";

// A tabletop slalom. The launch, steering, gate collisions and restart are all editable stacks.
export function marble(
  project,
  { box, script, key, say, num, text, op, block, when, everyFrame, vec, surface },
) {
  const model = objects(project, box, parts);
  const { world } = project;
  world.camera = { position: [0, 14, 10], look_at: [0, 0, 1.15], zoom: 1 };
  world.background = "#38383D";
  Object.assign(world.lighting, {
    light_direction: [-4, 10, 3],
    light_color: "#FFF3DA",
    illuminance: 9500,
    ambient_color: "#DDEBFF",
    ambient_brightness: 85,
  });

  const origin = [0, 0.42, 5.6];
  const ball = model("marble", "Marble", origin, [0.82, 0.82, 0.82], "#FFF6CF", "Dynamic");
  roundBody(ball, 0.41);
  surface(ball, { metallic: 0.25, roughness: 0.17 });
  ball.variables.push({ name: "rolling", value: num(0) });
  const rolling = () => op("Eq", { kind: "Var", name: "rolling" }, num(1));
  const drive = (value) => block("SetVariable", { name: "rolling", value: num(value) });
  const tint = (color) => block("SetColor", { color: text(color) });
  const stop = () => block("SetVelocity", vec(0, 0, 0));
  const move = (axis, by) => block("ChangePosition", { axis, by: num(by) });
  script(ball, 32, key("space"), block("GoTo", vec(...origin)), stop(), tint("#FFF6CF"), say(""), drive(1));
  script(
    ball,
    440,
    ...everyFrame(
      when(
        rolling(),
        move("Z", -0.034),
        when(op("KeyDown", text("left arrow")), move("X", -0.09)),
        when(op("KeyDown", text("right arrow")), move("X", 0.09)),
        when(
          op("Lt", op("MyPosition", text("Z")), num(-5.25)),
          drive(0),
          stop(),
          tint("#79F9B7"),
          say("Clear!"),
        ),
      ),
    ),
  );
  const track = model("track", "Table", [0, 0, 0], [8.56, 1.2, 14.5]);
  function rail(size, center) {
    const part = colliderComponent({ size }, true, "Box");
    part.collider.center = center;
    track.components.push(part);
  }
  rail([8.56, 0.6, 14.5], [0, -0.3, 0]);
  for (const sign of [-1, 1]) {
    rail([0.36, 0.6, 14.5], [sign * 4.1, 0.3, 0]);
    rail([7.84, 0.6, 0.34], [0, 0.3, sign * 7.08]);
    model(
      "bank",
      sign < 0 ? "Far bank" : "Near bank",
      [0, 0, sign * 7.08],
      [0.34, 1.2, 7.84],
      "#FFFFFF",
      undefined,
      [0, -90 * sign, 0],
    );
  }
  for (const [i, z] of [3, 0, -3].entries()) {
    const sign = i === 1 ? -1 : 1;
    const name = "Gate " + (i + 1);
    model("gate", name, [sign * 1.45, 0.38, z], [4.9, 0.76, 0.42], "#FFFFFF", "Static");
    model("arrow", name + " arrow", [-sign * 2.35, 0.01, z], [0.81, 0.02, 1.4], "#4F5260");
    script(
      ball,
      1150 + i * 310,
      block("WhenCollision", { with: name, phase: "Enter", scope: "Collision" }),
      drive(0),
      stop(),
      tint("#FF9763"),
      say("Gate " + (i + 1) + ". Space to retry."),
    );
  }
  for (const sign of [-1, 1])
    model("flag", "Finish " + sign, [sign * 3.37, 0.85, -5.25], [1.04, 1.7, 0.16], "#FFFFFF", undefined, [
      0,
      sign > 0 ? 180 : 0,
      0,
    ]);
}
