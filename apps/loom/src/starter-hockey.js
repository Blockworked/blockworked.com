// Strike near an end of the paddle to bank the puck off a side rail.
export function hockey(
  project,
  { box, sphere, script, key, say, num, text, op, block, when, everyFrame, vec, surface },
) {
  const { world } = project;
  world.camera = { position: [0, 10, 8.9], look_at: [0, 0, 0.46], zoom: 1.04 };
  world.background = "#11172B";
  Object.assign(world.lighting, { light_direction: [-2, 6, 9], illuminance: 6400, ambient_brightness: 70 });
  Object.assign(world.lighting.ray_tracing, { enabled: true, bounces: 1, samples: 1 });
  Object.assign(world.post, { bloom_enabled: true, bloom_intensity: 0.35, vignette_strength: 0.18 });
  const blue = "#36CFFF",
    orange = "#FF5A23",
    white = "#FFF7CC",
    dark = "#1D2745";
  const light = (actor, emissive, emissive_energy) =>
    surface(actor, { emissive, emissive_energy, roughness: 0.25 });
  const variable = (name) => ({ kind: "Var", name });
  const set = (name, value) => block("SetVariable", { name, value });
  const move = (axis, by) => block("ChangePosition", { axis, by });
  const pos = (axis) => op("MyPosition", text(axis));
  const z = (name) => op("ActorPosition", text(name), text("Z"));
  const equals = (name, n) => op("Eq", variable(name), num(n));
  const ready = () => op("And", equals("speed", 0), equals("drift", 0));
  const serve = [0, 0.32, 0];
  const puck = sphere("Puck", serve, 0.32, white);
  light(puck, white, 1.8);
  for (const name of ["blue", "orange", "speed", "drift"]) project.globals.push({ name, value: num(0) });
  script(
    puck,
    36,
    key("space"),
    when(
      ready(),
      when(op("Or", equals("blue", 3), equals("orange", 3)), set("blue", num(0)), set("orange", num(0))),
      set("speed", num(-0.105)),
      set("drift", num(0.047)),
      say(""),
    ),
  );
  script(
    puck,
    620,
    ...everyFrame(
      move("X", variable("speed")),
      move("Z", variable("drift")),
      ...[-1, 1].map((sign) => {
        const past = (n, limit) => op(sign > 0 ? "Gt" : "Lt", n, num(sign * limit));
        return when(
          op("And", past(pos("Z"), 3.18), past(variable("drift"), 0)),
          set("drift", op("Mul", num(-1), variable("drift"))),
        );
      }),
    ),
  );

  for (const sign of [-1, 1]) {
    const player = sign < 0;
    const name = player ? "Blue paddle" : "Orange paddle";
    const color = player ? blue : orange;
    const bat = box(name, [sign * 5, 0.33, 0], [0.42, 0.66, 2.06], color);
    light(bat, color, 1.5);
    const step = (dir) => {
      const cmp = dir === 1 ? "Lt" : "Gt";
      const active = player
        ? op("KeyDown", text(dir === 1 ? "down arrow" : "up arrow"))
        : op(cmp, pos("Z"), z("Puck"));
      return when(
        op("And", active, op(cmp, pos("Z"), num(dir * 2.38))),
        move("Z", num(dir * (player ? 0.105 : 0.048))),
      );
    };
    script(bat, 36, ...everyFrame(step(-1), step(1)));
    const offset = () => op("Sub", pos("Z"), z(name));
    const past = (amount) => op(player ? "Lt" : "Gt", pos("X"), num(sign * amount));
    const point = player ? "orange" : "blue";
    const won = player ? "Orange wins" : "You win!";
    script(
      puck,
      player ? 1190 : 2090,
      ...everyFrame(
        when(
          op("And", past(4.47), op(player ? "Lt" : "Gt", variable("speed"), num(0))),
          block("IfElse", {
            condition: op("Lt", op("Mul", offset(), offset()), num(1.52)),
            then_body: [set("speed", num(-sign * 0.105)), set("drift", op("Mul", offset(), num(0.115)))],
            else_body: [
              block("ChangeVariable", { name: point, value: num(1) }),
              set("speed", num(0)),
              set("drift", num(0)),
              block("GoTo", vec(...serve)),
              say(player ? "Orange scores" : "You score!"),
              when(equals(point, 3), say(won)),
            ],
          }),
        ),
      ),
    );
    for (let n = 1; n <= 3; n++) {
      const lamp = box(
        name + " score " + n,
        [sign * (1.1 + n * 0.85), 0.31, -3.82],
        [0.63, 0.09, 0.32],
        player ? blue : orange,
      );
      light(lamp, color, 0);
      script(
        lamp,
        36,
        ...everyFrame(
          block("SetEmissiveStrength", {
            strength: op("Mul", num(3), op("Gte", variable(player ? "blue" : "orange"), num(n))),
          }),
        ),
      );
    }
    box(name + " end", [sign * 5.98, 0.04, 0], [0.36, 0.36, 7.2], dark);
    for (const edge of [-1, 1]) {
      light(
        box(name + " post " + edge, [sign * 5.99, 0.47, edge * 2.58], [0.2, 0.6, 1.95], color),
        color,
        1.6,
      );
      light(box(name + " rail " + edge, [sign * 2.95, 0.26, edge * 3.56], [5.8, 0.14, 0.1], color), color, 1);
    }
  }
  const ice = box("Ice", [0, -0.12, 0], [11.8, 0.24, 7.15], "#89A4CA");
  surface(ice, { metallic: 0.93, roughness: 0.08 });
  box("Case", [0, -0.43, 0], [12.55, 0.55, 8.12], dark);
  for (const sign of [-1, 1]) box("Bank " + sign, [0, 0.055, sign * 3.8], [12.36, 0.42, 0.5], "#394561");
  for (let i = -5; i <= 5; i++)
    box("Halfway " + (i + 6), [0, 0.005, i * 0.62], [0.046, 0.01, 0.32], "#A4C5E5");
}
