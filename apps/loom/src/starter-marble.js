// A tabletop slalom. The launch, steering, gate collisions and restart are all editable stacks.
export function marble(
  project,
  { box, sphere, script, key, say, num, text, op, block, when, everyFrame, vec, surface },
) {
  const { world } = project;
  world.camera = { position: [0, 14, 10], look_at: [0, 0, 1.15], zoom: 1 };
  world.background = "#25323A";
  Object.assign(world.lighting, {
    light_direction: [-4, 10, 3],
    light_color: "#FFF3DA",
    illuminance: 9500,
    ambient_color: "#DDEBFF",
    ambient_brightness: 85,
  });

  const origin = [0, 0.42, 5.6];
  const ball = sphere("Marble", origin, 0.41, "#FFF6CF", "Dynamic");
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
  const rail = "#F5AD3E",
    ink = "#102D3A",
    ivory = "#F7E4BC",
    gate = "#ED5338";
  box("Case", [0, -0.53, 0], [8.8, 0.56, 14.8], ink);
  box("Table", [0, -0.14, 0], [8.5, 0.28, 14.5], "#20787B", "Static");
  for (const sign of [-1, 1]) {
    const side = sign < 0 ? "Left" : "Right";
    box(side + " cushion", [sign * 4.1, 0.3, 0], [0.36, 0.6, 14.5], rail, "Static");
    box(side + " inlay", [sign * 3.74, 0.008, 0], [0.055, 0.015, 14], ivory);
    box(side + " launch mark", [sign * 2.2, 0.01, 5.6], [2.8, 0.02, 0.09], ivory);
    box(side + " bank", [0, 0.3, sign * 7.08], [7.84, 0.6, 0.34], rail, "Static");
  }
  for (const [i, z] of [3, 0, -3].entries()) {
    const sign = i === 1 ? -1 : 1;
    const name = "Gate " + (i + 1);
    box(name, [sign * 1.45, 0.38, z], [4.9, 0.76, 0.42], gate, "Static");
    box(name + " stripe", [sign * 1.45, 0.77, z], [4.45, 0.02, 0.065], ivory);
    for (const edge of [-1, 1]) {
      const x = -sign * 2.35 + edge * 0.29;
      box(name + " arrow " + edge, [x, 0.015, z], [0.82, 0.03, 0.145], ivory, undefined, [0, -edge * 38, 0]);
    }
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
  for (let i = 0; i < 14; i++)
    for (let row = 0; row < 2; row++) {
      box(
        "Finish " + (2 * i + row + 1),
        [(i - 6.5) * 0.52, 0.014, -5.1 - row * 0.52],
        [0.52, 0.028, 0.52],
        (i + row) % 2 ? ink : ivory,
      );
    }
}
