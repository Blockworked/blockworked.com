import { starterModels } from "./starter-models.js";
import art from "./henhouse.json" with { type: "json" };
import { controllerComponent, motorComponent } from "../public/controller.js";
import { colliderComponent } from "../public/body-data.js";

export function henhouse(project, { box, script, key, say, num, text, op, block, when, everyFrame, vec }) {
  const { world } = project;
  world.camera = { position: [4.8, 18.9, 19.9], look_at: [0, 0.25, 1.1], zoom: 1 };
  world.background = "#ACDDE6";
  Object.assign(world.lighting, { light_direction: [-5, 10, 5], illuminance: 9400, ambient_brightness: 84 });
  const model = starterModels(project, box, art, { cliff_block_rock: -2, campfire_logs: -1 });
  const home = [0, 0.82, 5.5];
  const hen = model("Hen", "animal-chick", home, [2.1, 1.59, 1.34], [0, 15, 0]);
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
  model("Chicken run", "cliff_block_rock", [0, -2, 0], [16, 4, 16], undefined, "Static");
  for (const x of [-6.5, 5.5]) {
    const tree = model("Oak " + x, "tree_oak", [x, 2.4, x < 0 ? 4.5 : -5.5], [3, 4.8, 3]);
    // Match the old trunk footprint while leaving room to walk under the branches.
    const trunk = colliderComponent({ size: [1, 2.4, 1] }, true, "Box");
    trunk.collider.center = [0, -1.2, 0];
    const crown = colliderComponent({ size: [3, 2.4, 3] }, true, "Box");
    crown.collider.center = [0, 1.2, 0];
    tree.components.push(trunk, crown);
  }
  for (const [i, [x, z]] of [
    [-4.5, -0.5],
    [0.5, -4.5],
    [5.5, 2.5],
  ].entries()) {
    model("Nest " + (i + 1), "cliff_block_rock", [x, 0.4, z], [3, 0.8, 3], undefined, "Static");
    model("Twigs " + (i + 1), "campfire_logs", [x, 0.91, z], [1.8, 0.22, 1.8]);
    const egg = model("Egg " + (i + 1), "egg", [x, 1.49, z], [0.91, 1.3, 1.02]);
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
  }
  model("Coop", "wall-wood-block", [-4.65, 1.52, -5.68], [4.4, 3.04, 3.1], undefined, "Static");
  model("Door", "wall-wood-door", [-4.65, 1.52, -4.01], [0.28, 3.04, 4.4], [0, -90, 0]);
  model("Roof", "roof-gable", [-4.65, 3.99, -5.6], [3.92, 1.92, 4.8], [0, -90, 0]);
}
