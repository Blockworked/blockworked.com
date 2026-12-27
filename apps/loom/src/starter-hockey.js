import parts from "./starter-objects/hockey.json" with { type: "json" };
import { objects } from "./starter-objects.js";

// Strike near an end of the paddle to bank the puck off a side rail.
export function hockey(
  project,
  { box, sphere, script, key, say, num, text, op, block, when, everyFrame, vec, surface },
) {
  const model = objects(project, box, parts);
  const { world } = project;
  world.camera = { position: [0, 12.8, 9.8], look_at: [0, 0, 1.05], zoom: 1.01 };
  world.background = "#38383D";
  Object.assign(world.lighting, { light_direction: [-2, 6, 9], illuminance: 6400, ambient_brightness: 70 });
  Object.assign(world.lighting.ray_tracing, { enabled: true, bounces: 1, samples: 1 });
  Object.assign(world.post, { bloom_enabled: true, bloom_intensity: 0.35, vignette_strength: 0.18 });
  const blue = "#6794D9",
    orange = "#FF7E44",
    white = "#FFFFFF";
  const light = (actor, emissive, emissive_energy) =>
    surface(actor, { emissive, emissive_energy, roughness: 0.25 });
  const variable = (name) => ({ kind: "Var", name });
  const set = (name, value) => block("SetVariable", { name, value });
  const move = (axis, by) => block("ChangePosition", { axis, by });
  const pos = (axis) => op("MyPosition", text(axis));
  const z = (name) => op("ActorPosition", text(name), text("Z"));
  const equals = (name, n) => op("Eq", variable(name), num(n));
  const ready = () => op("And", equals("speed", 0), equals("drift", 0));
  const serve = [0, 0.11, 0];
  const puck = model("puck", "Puck", serve, [0.64, 0.22, 0.64]);
  light(puck, white, 1.2);
  const ice = model("ice", "Ice", [0, 0, 0], [11.2, 0.1, 7]);
  surface(ice, { metallic: 0.53, roughness: 0.17 });
  model("front", "Front rail", [0, 0, 4.061], [14, 0.8, 1.678]);
  model("back", "Back rail", [0, 0, -4.061], [14, 0.8, 1.678]);
  model("left", "Blue end", [-6.161, 0, 0.205], [1.678, 0.8, 9.39]);
  model("right", "Orange end", [6.161, 0, 0], [1.678, 0.8, 9.8]);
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
    const bat = model("mallet", name, [sign * 5, 0.33, 0], [0.42, 0.66, 2.06], color);
    light(bat, color, 0.58);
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
      const x = sign * (1.1 + n * 0.92);
      model("puck", name + " socket " + n, [x, 0.47, -4.2], [0.76, 0.14, 0.76], color);
      // Both players can change the glow of a light dome at runtime.
      const lamp = sphere(name + " score " + n, [x, 0.54, -4.2], 0.295, color);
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
  }
}
