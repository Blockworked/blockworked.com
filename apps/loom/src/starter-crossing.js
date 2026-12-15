import { defaults } from "../public/surface-defaults.js";

// The crosswalk takes one key press per tile. All car parts follow their
// chassis using ordinary actor position reporters, including after a wrap.
export function crossing(
  p,
  { box, sphere, script, key, num, text, op, block, when, everyFrame, vec, say, surface },
) {
  p.world.camera = { position: [4.4, 12, 11.5], look_at: [0, 0.1, 0.35], zoom: 1 };
  p.world.background = "#A7D4E8";
  Object.assign(p.world.lighting, {
    light_direction: [-5, 12, 4],
    illuminance: 9500,
    ambient_brightness: 95,
  });
  const pos = (axis) => op("MyPosition", text(axis));
  const step = (axis, amount) => block("ChangePosition", { axis, by: num(amount) });
  const reset = () => block("GoTo", vec(0, 0.4, 4));
  const runner = sphere("Player", [0, 0.4, 4], 0.39, "#9C552A");
  surface(runner, { roughness: 0.35 });
  runner.components[0].placement.stretch = [1, 0.78, 1.04];
  function follow(name, dx, y, dz, size, color) {
    const part = box(name, [dx, y, 4 + dz], size, color);
    const track = (axis, d) => op("Add", op("ActorPosition", text("Player"), text(axis)), num(d));
    script(part, 36, ...everyFrame(block("GoTo", { x: track("X", dx), y: num(y), z: track("Z", dz) })));
  }
  follow("Shell rim", 0, 0.24, 0, [0.76, 0.12, 0.78], "#FFE0A1");
  follow("Head", 0, 0.38, -0.46, [0.48, 0.39, 0.37], "#50B567");
  for (const side of [-1, 1]) {
    follow("Eye " + side, side * 0.135, 0.59, -0.53, [0.084, 0.06, 0.09], "#182838");
    for (const end of [-1, 1])
      follow("Foot " + side + " " + end, side * 0.32, 0.11, end * 0.28, [0.24, 0.19, 0.27], "#298447");
  }
  runner.variables.push({ name: "night", value: num(0) });
  function time(dark) {
    return [
      block("SetVariable", { name: "night", value: num(dark ? 1 : 0) }),
      block("SetExposure", { ev: num(dark ? 12.45 : 9.7) }),
      block("Broadcast", { name: dark ? "Lights on" : "Lights off" }),
    ];
  }
  script(
    runner,
    3410,
    key("l"),
    block("IfElse", {
      condition: op("Eq", { kind: "Var", name: "night" }, num(0)),
      then_body: time(true),
      else_body: time(false),
    }),
  );
  const directions = [
    ["up arrow", "Z", -1],
    ["down arrow", "Z", 1],
    ["left arrow", "X", -1],
    ["right arrow", "X", 1],
  ];
  directions.forEach(([k, axis, by], i) =>
    script(
      runner,
      35 + 220 * i,
      key(k),
      when(op(by < 0 ? "Gt" : "Lt", pos(axis), num(4 * by)), step(axis, by)),
    ),
  );
  script(runner, 925, key("r"), reset(), say(""));
  script(
    runner,
    1140,
    ...everyFrame(
      when(
        op("Lt", pos("Z"), num(-3.5)),
        say("Made it!"),
        block("Wait", { duration: num(1.1) }),
        reset(),
        say(""),
      ),
    ),
  );
  // Two one-way streets with a safe median.
  box("Verge", [0, -0.48, 0], [13, 0.66, 10], "#378D62");
  for (const z of [-4, 0, 4]) {
    box("Crosswalk " + z, [0, -0.085, z], [13, 0.18, 1.36], "#92CE68");
    for (const x of [-5.7, 5.7]) {
      box("Trunk " + x + " " + z, [x, 0.48, z], [0.28, 1, 0.28], "#80513A");
      box("Leaves " + x + " " + z, [x, 1.32, z], [1.03, 1.3, 1.03], z ? "#26805B" : "#307953");
      box("Crown " + x + " " + z, [x, 2, z], [0.65, 0.55, 0.65], "#53A550");
    }
  }
  for (const z of [-2, 2]) {
    box("Asphalt " + z, [0, -0.1, z], [13, 0.16, 2.7], "#40495A");
    for (let x = -6; x <= 6; x += 1.5)
      box("Stripe " + x + " " + z, [x, 0.002, z], [0.72, 0.022, 0.065], "#FFF7D9");
    for (const side of [-1, 1])
      box("Curb " + side + " " + z, [0, 0.045, z + side * 1.36], [13, 0.1, 0.12], "#E7DDC6");
  }
  for (const x of [-4.6, 4.6]) {
    box("Post " + x, [x, 0.8, -4], [0.1, 1.6, 0.1], "#F6F4DE");
    box("Flag " + x, [x + 0.34, 1.42, -4], [0.65, 0.43, 0.08], "#F75836");
  }
  for (const [i, x, z, speed, color] of [
    [1, -3.8, 2.5, 0.04, "#FF573B"],
    [2, 1.8, 1.5, -0.053, "#F5BE2C"],
    [3, -1, -1.5, -0.065, "#469BED"],
    [4, 3.6, -2.5, 0.048, "#FE7753"],
  ]) {
    const id = "Car " + i;
    const car = box(id, [x, 0.34, z], [1.76, 0.45, 0.84], color);
    const dir = Math.sign(speed);
    script(
      car,
      40,
      ...everyFrame(
        step("X", speed),
        when(op(dir > 0 ? "Gt" : "Lt", pos("X"), num(dir * 7.3)), block("GoTo", vec(-dir * 7.3, 0.34, z))),
      ),
    );
    function trim(label, dx, y, dz, size, tint) {
      const part = box(id + " " + label, [x + dx, y, z + dz], size, tint);
      script(
        part,
        40,
        ...everyFrame(
          block("GoTo", {
            x: op("Add", op("ActorPosition", text(id), text("X")), num(dx)),
            y: num(y),
            z: num(z + dz),
          }),
        ),
      );
      return part;
    }
    trim("windows", -0.1 * dir, 0.68, 0, [0.96, 0.32, 0.72], "#202F45");
    trim("roof", -0.1 * dir, 0.88, 0, [0.95, 0.1, 0.74], color);
    for (const side of [-1, 1]) {
      const headlight = trim("lights " + side, 0.9 * dir, 0.38, side * 0.25, [0.18, 0.12, 0.06], "#FFF3A5");
      headlight.components[0].placement.rotation = [-90, -72 * dir, 0];
      const lamp = structuredClone(defaults.Light);
      Object.assign(lamp.light, {
        kind: "Spot",
        range: 4,
        intensity: 0,
        inner_angle: 14,
        outer_angle: 29,
        color: "#FFF3A5",
      });
      headlight.components.push(lamp);
      surface(headlight, { emissive: "#FFF3A5" });
      for (const [i, name] of ["Lights off", "Lights on"].entries())
        script(
          headlight,
          280 + 205 * i,
          block("WhenMessage", { name }),
          block("SetLightIntensity", { intensity: num(190 * i) }),
          block("SetEmissiveStrength", { strength: num(8 * i) }),
        );
      for (const axle of [-0.54, 0.54])
        trim("wheel " + side + " " + axle, axle, 0.18, side * 0.412, [0.33, 0.34, 0.1], "#20262E");
    }
    script(
      runner,
      1660 + i * 325,
      ...everyFrame(when(op("Lt", op("DistanceTo", text(id)), num(0.99)), reset())),
    );
  }
}
