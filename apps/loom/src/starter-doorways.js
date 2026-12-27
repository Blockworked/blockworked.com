import { starterModels } from "./starter-models.js";
import art from "./doorways.json" with { type: "json" };
import { colliderComponent, rigidbodyComponent } from "../public/body-data.js";

// The desktop Doorways relay, in metres. One crate travels along both tracks.
export function doorways(project, { box, script, key, block, vec, num }) {
  const { world } = project;
  const model = starterModels(project, box, art, {
    conveyor: -2,
    "conveyor-bars-stripe": -1,
    arrow: 0,
    "box-small": 1,
    "button-floor-square": 1,
  });
  world.gravity = [0, 0, 0];
  world.background = "#101725";
  world.camera = { position: [-0.35, 0, 6.2], look_at: [-0.8, 0, -0.1], zoom: 0.58 };
  Object.assign(world.lighting, { light_direction: [-4, 3, 8], illuminance: 7350, ambient_brightness: 178 });

  const overview = [0, 4.0194244, 0];
  const camera = box("Camera", world.camera.position.slice(), [0.1, 0.1, 0.1], "#FFFFFF", null, overview);
  camera.components.find((part) => part.component === "Render").visible = false;
  camera.components.push({
    component: "Camera",
    camera: { view: "FirstPerson", offset: [0, 0, 0], distance: 6, pitch: 0, fov: 75 },
  });
  for (const [code, position, rotation] of [
    ["1", world.camera.position, overview],
    ["2", [-1.88, 0, 0.58], [0, -69, 0]],
    ["3", [3, -1.62, 0.58], [-69, 0, 0]],
  ]) {
    script(
      camera,
      32 + (Number(code) - 1) * 340,
      key(code),
      block("GoTo", vec(...position)),
      ...["X", "Y", "Z"].map((axis, i) => block("SetRotation", { axis, degrees: num(rotation[i]) })),
    );
  }

  const room = (size) => ({ size, depth: 4, camera: false, blend: 0.4, stream: false });
  const shaft = model("Shaft", "conveyor", [3, 0, -0.8], [2.3, 6.24, 0.24]);
  shaft.components.push({ component: "Room", room: room([3, 6]) });
  const hall = model("Hall", "conveyor", [-3.5, 0, -0.8], [6.24, 2.3, 0.24]);
  hall.components.push({
    component: "Room",
    room: {
      ...room([6, 3]),
      doorway_3d: {
        to: shaft.id,
        face: "Right",
        to_face: "Bottom",
        offset: [0.8, 0],
        to_offset: [0, 0.8],
        size: [1.5, 1.5],
      },
    },
  });

  function solid(actor, type) {
    const visual = actor.components.find((part) => part.component === "Look").visual;
    if (type) actor.components.push(rigidbodyComponent(type));
    actor.components.push(colliderComponent(visual, true, "Box"));
    return actor;
  }
  for (const [vertical, back, push] of [
    [false, "a", "d"],
    [true, "w", "s"],
  ]) {
    const at = (distance, side, z) => (vertical ? [3 + side, -3 + distance, z] : [-0.5 - distance, side, z]);
    const track = vertical ? "Shaft" : "Hall";
    const rotate = vertical ? [90, 90, 0] : [90, 0, 0];
    for (let i = 0; i < 4; i++)
      model(
        track + " rollers " + i,
        "conveyor-bars-stripe",
        at(0.75 + i * 1.5, 0, -0.56),
        [1.5, 0.24, 1.5],
        rotate,
      );
    model(
      track + " arrow",
      "arrow",
      at(0.57, 0, -0.435),
      [0.74, 0.01, 0.82],
      vertical ? [90, -90, 0] : [90, 180, 0],
    );
    for (const side of [-1, 1]) {
      const edge = vertical ? (side < 0 ? "Left" : "Right") : side < 0 ? "Lower" : "Upper";
      solid(
        model(
          edge + " rail",
          "conveyor-long-part-middle",
          at(3, 0.83 * side, -0.15),
          [6, 0.16, 1.06],
          vertical ? [0, 0, 90] : undefined,
        ),
      );
      model(
        edge + " gate",
        "structure-yellow-short",
        at(0.11, 0.93 * side, 0),
        [0.26, 0.36, 1.64],
        vertical ? [0, 0, 90] : [0, 0, 0],
      );
    }
    solid(
      model(
        track + " stop",
        "conveyor",
        at(5.9, 0, -0.15),
        [0.2, 1.5, 1.06],
        vertical ? [0, 0, 90] : undefined,
      ),
    );
    const paddle = solid(
      model(
        vertical ? "Return" : "Player",
        "button-floor-square",
        at(5.45, 0, 0),
        [1.36, 0.3, 1.06],
        [0, 0, vertical ? 180 : -90],
      ),
      "Kinematic",
    );
    const glide = (distance) =>
      block("Glide", { seconds: num(1.25), ...vec(...at(distance, 0, 0)), easing: "Linear" });
    script(paddle, 32, key(back), glide(5.45));
    script(paddle, 220, key(push), glide(0.24));
  }
  const crate = solid(model("Crate", "box-small", [-2.4, 0, 0], [0.86, 0.86, 0.86]), "Dynamic");
  const body = crate.components.find((part) => part.component === "Rigidbody").rigidbody;
  body.interpolation = "Interpolate";
  body.constraints.freeze_rotation = [true, true, true];
}
