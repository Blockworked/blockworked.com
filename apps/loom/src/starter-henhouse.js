import { controllerComponent, motorComponent } from "../public/controller.js";
import { applyModel } from "../public/models.js";
import yard from "./henhouse.json" with { type: "json" };

// The raised nests and trees belong to one editable, collidable voxel world.
export function henhouse(
  project,
  { box, sphere, script, key, say, num, text, op, block, when, everyFrame, vec },
) {
  const { world } = project;
  world.camera = { position: [4.8, 18, 19], look_at: [0, 0.4, 0.7], zoom: 1 };
  world.background = "#ACDDE6";
  Object.assign(world.lighting, { light_direction: [-5, 10, 5], illuminance: 9400, ambient_brightness: 84 });
  const cream = "#FFEDC7",
    red = "#D73929",
    yellow = "#FFAE28",
    brown = "#824930",
    slate = "#244A5C";
  const home = [0, 0.82, 5.5];
  const hen = box("Hen", home, [1.25, 1.2, 1.27], cream);
  const capsule = controllerComponent(),
    drive = motorComponent();
  Object.assign(capsule.controller, { height: 1.5, radius: 0.6, skin_width: 0.05 });
  Object.assign(drive.motor, {
    space: "World",
    jump_height: 1.4,
    gravity_scale: 2,
    air_acceleration: 45,
    crouch_height: 1.2,
  });
  hen.components.push(capsule, drive);
  project.globals.push({ name: "eggs", value: num(0) });
  const restart = () => block("Broadcast", { name: "Restart" });
  const onReset = () => block("WhenMessage", { name: "Restart" });
  const reset = () => block("GoTo", vec(...home));
  script(
    hen,
    36,
    ...everyFrame(
      when(op("Lt", op("MyPosition", text("Y")), num(-1)), reset()),
      when(
        op("Eq", { kind: "Var", name: "eggs" }, num(3)),
        say("Got all three!"),
        block("Wait", { duration: num(1.6) }),
        restart(),
      ),
    ),
  );
  script(hen, 680, key("r"), restart());
  script(hen, 840, onReset(), reset(), block("SetVariable", { name: "eggs", value: num(0) }), say(""));
  function feather(name, offset, size, color) {
    const part = box(
      name,
      home.map((v, i) => v + offset[i]),
      size,
      color,
    );
    const follow = (axis, i) => op("Add", op("ActorPosition", text("Hen"), text(axis)), num(offset[i]));
    script(
      part,
      36,
      ...everyFrame(block("GoTo", { x: follow("X", 0), y: follow("Y", 1), z: follow("Z", 2) })),
    );
  }
  feather("Comb", [0, 0.77, 0], [0.3, 0.38, 0.88], red);
  feather("Beak", [0, -0.06, 0.8], [0.51, 0.22, 0.38], yellow);
  feather("Wattle", [0, -0.33, 0.7], [0.26, 0.34, 0.21], red);
  for (const side of [-1, 1]) {
    feather("Eye " + side, [0.37 * side, 0.21, 0.64], [0.15, 0.2, 0.04], "#261926");
    feather("Wing " + side, [0.66 * side, -0.16, -0.12], [0.26, 0.58, 0.88], "#EAC488");
    feather("Foot " + side, [0.32 * side, -0.69, 0.26], [0.32, 0.2, 0.58], yellow);
  }
  const field = box("Chicken run", [0, 2.4, 0], [16, 12.8, 16], "#FFFFFF", "Static");
  applyModel({ project, selected_actor: field.id }, { model: structuredClone(yard), scale: [16, 12.8, 16] });
  for (const [i, [x, z]] of [
    [-4.5, -0.5],
    [0.5, -4.5],
    [5.5, 2.5],
  ].entries()) {
    const egg = sphere("Egg " + (i + 1), [x, 1.49, z], 0.48, "#FFFFF4");
    egg.components[0].placement.stretch = [1, 1.35, 1];
    egg.variables.push({ name: "found", value: num(0) });
    const found = (n) => block("SetVariable", { name: "found", value: num(n) });
    script(
      egg,
      36,
      ...everyFrame(
        when(
          op(
            "And",
            op("Eq", { kind: "Var", name: "found" }, num(0)),
            op("Lt", op("DistanceTo", text("Hen")), num(1.15)),
          ),
          found(1),
          block("SetVisible", { visible: false }),
          block("ChangeVariable", { name: "eggs", value: num(1) }),
        ),
      ),
    );
    script(egg, 510, onReset(), found(0), block("SetVisible", { visible: true }));
    for (const side of [-1, 1]) {
      box("Straw " + i + " " + side, [x + side * 0.67, 0.91, z], [0.19, 0.22, 1.5], yellow);
      box("Nest " + i + " " + side, [x, 0.91, z + side * 0.67], [1.15, 0.22, 0.19], "#E48A22");
    }
  }
  box("Coop", [-4.65, 1.52, -5.68], [4.4, 3.04, 3.1], red, "Static");
  box("Door frame", [-4.65, 1.16, -4.07], [2.06, 2.32, 0.15], cream);
  box("Door", [-4.65, 1.04, -3.98], [1.61, 2.08, 0.1], brown);
  for (const side of [-1, 1]) {
    box("Door brace " + side, [-4.65, 1.04, -3.9], [0.16, 2.39, 0.071], cream, undefined, [0, 0, side * 37]);
    box("Trim " + side, [-4.65 + side * 2.05, 1.48, -4.09], [0.27, 2.96, 0.2], cream);
    box("Roof " + side, [-4.65 + side * 1.23, 3.53, -5.64], [2.88, 0.31, 3.94], slate, undefined, [
      0,
      0,
      -side * 26,
    ]);
  }
  box("Gable", [-4.65, 3.27, -5.63], [2.56, 0.66, 3], red);
  box("Ridge", [-4.65, 3.68, -5.63], [1.18, 0.44, 3], red);
  box("Lintel", [-4.65, 2.91, -4.04], [4.5, 0.24, 0.21], cream);
}
