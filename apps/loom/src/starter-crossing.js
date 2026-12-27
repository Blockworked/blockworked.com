import { starterModels } from "./starter-models.js";
import art from "./crossing.json" with { type: "json" };
import { defaults } from "../public/surface-defaults.js";

// Each key press moves the player one tile.
export function crossing(p, { box, script, key, num, text, op, block, when, everyFrame, vec, say, surface }) {
  p.world.camera = { position: [2.7, 12.5, 11.9], look_at: [0, 0.1, 0.35], zoom: 1 };
  p.world.background = "#A7D4E8";
  Object.assign(p.world.lighting, {
    light_direction: [-5, 12, 4],
    illuminance: 9500,
    ambient_brightness: 95,
  });
  const pos = (axis) => op("MyPosition", text(axis));
  const step = (axis, amount) => block("ChangePosition", { axis, by: num(amount) });
  const reset = () => block("GoTo", vec(0, 0.4, 4));
  const model = starterModels(p, box, art, {
    cliff_block_rock: -2,
    "road-straight": -1,
    "road-crossing": -1,
  });
  const runner = model("Player", "animal-bunny", [0, 0.4, 4], [0.61, 0.8, 0.76], [0, -120, 0]);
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
  model("Verge", "cliff_block_rock", [0, -0.43, 0], [16.5, 0.7, 9.8]);
  for (const z of [-4, 0, 4]) {
    model("Crosswalk " + z, "cliff_block_rock", [0, -0.04, z * 1.0375], [16.5, 0.08, z ? 1.5 : 1.2]);
    for (const x of [-6.75, 6.75]) model("Oak " + x + " " + z, "tree_oak", [x, 1.16, z], [1.32, 2.32, 1.48]);
  }
  for (const z of [-2, 2])
    for (let tile = -2; tile <= 2; tile++)
      model(
        "Road " + tile + " " + z,
        tile ? "road-straight" : "road-crossing",
        [tile * 3.3, 0, z],
        [3.3, 0.08, 2.8],
      );
  for (const x of [-4.55, 4.55]) model("Flag " + x, "flagRed", [x, 0.88, -4], [0.5, 1.76, 0.07]);
  for (const [i, x, z, speed, asset, height, lampY] of [
    [1, -3.8, 2.5, 0.04, "sedan", 0.8, 0.4],
    [2, 1.8, 1.5, -0.053, "taxi", 0.92, 0.46],
    [3, -1, -1.5, -0.065, "van", 0.85, 0.42],
    [4, 3.6, -2.5, 0.048, "suv", 0.81, 0.4],
  ]) {
    const id = "Car " + i;
    const dir = Math.sign(speed);
    const car = model(id, asset, [x, height / 2, z], [0.84, height, 1.76], [0, 90 * dir, 0]);
    script(
      car,
      40,
      ...everyFrame(
        step("X", speed),
        when(
          op(dir > 0 ? "Gt" : "Lt", pos("X"), num(dir * 7.3)),
          block("GoTo", vec(-dir * 7.3, height / 2, z)),
        ),
      ),
    );
    for (const side of [-1, 1]) {
      const dx = 0.85 * dir;
      const lane = z + side * 0.24;
      const headlight = model(
        id + " lights " + side,
        "lens",
        [x + dx, lampY, lane],
        [0.14, 0.1, 0.04],
        [-90, -72 * dir, 0],
      );
      script(
        headlight,
        40,
        ...everyFrame(
          block("GoTo", {
            x: op("Add", op("ActorPosition", text(id), text("X")), num(dx)),
            y: num(lampY),
            z: num(lane),
          }),
        ),
      );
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
    }
    script(
      runner,
      1660 + i * 325,
      ...everyFrame(when(op("Lt", op("DistanceTo", text(id)), num(0.99)), reset())),
    );
  }
}
