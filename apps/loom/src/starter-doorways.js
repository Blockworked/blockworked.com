import { colliderComponent, rigidbodyComponent } from "../public/body-data.js";

// The desktop Doorways relay, in metres. One crate travels along both tracks.
export function doorways(project, { box, script, key, block, vec, num }) {
  const { world } = project;
  world.gravity = [0, 0, 0];
  world.background = "#101725";
  world.camera = { position: [-0.35, 1.15, 6.2], look_at: [-0.8, 0, -0.1], zoom: 0.72 };
  Object.assign(world.lighting, { light_direction: [1, 3, 8], illuminance: 7350, ambient_brightness: 380 });

  const overview = [-10.344857, 4.0194244, 0.7330627];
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
  const shaft = box("Shaft", [3, 0, -0.8], [2.3, 6.24, 0.24], "#332D55");
  shaft.components.push({ component: "Room", room: room([3, 6]) });
  const hall = box("Hall", [-3.5, 0, -0.8], [6.24, 2.3, 0.24], "#194550");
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
    actor.components.push(colliderComponent(visual, true));
    return actor;
  }
  for (const [vertical, color, back, push] of [
    [false, "#54E4C5", "a", "d"],
    [true, "#B9A0FF", "w", "s"],
  ]) {
    const at = (distance, side, z) => (vertical ? [3 + side, -3 + distance, z] : [-0.5 - distance, side, z]);
    const size = (length, width, depth) => (vertical ? [width, length, depth] : [length, width, depth]);
    box(vertical ? "Shaft track" : "Hall track", at(3, 0, -0.61), size(6, 1.5, 0.14), "#0B1425");
    for (const side of [-1, 1]) {
      const edge = vertical ? (side < 0 ? "Left" : "Right") : side < 0 ? "Lower" : "Upper";
      for (let i = 1; i <= 9; i++) {
        box(edge + " mark " + i, at(i * 0.6, side * 0.46, -0.53), size(0.035, 0.16, 0.02), "#7591AB");
      }
      for (const [i, distance] of [0.44, 0.78].entries()) {
        const angle = vertical ? 90 + side * 45 : -side * 45;
        box(
          edge + " arrow " + (i + 1),
          at(distance, side * 0.095, -0.53),
          [0.31, 0.085, 0.025],
          color,
          null,
          [0, 0, angle],
        );
      }
      solid(box(edge + " rail", at(3, 0.83 * side, -0.15), size(6, 0.16, 1.06), "#526783"));
      box(edge + " gate", at(0.11, 0.93 * side, 0), size(0.22, 0.36, 1.64), color);
      box(edge + " rim", at(0.05, 0, 0.785 * side), size(0.1, 1.5, 0.07), color);
      box(edge + " stripe", at(3, 0.745 * side, 0.255), size(5.6, 0.018, 0.06), color);
    }
    solid(box(vertical ? "Shaft stop" : "Hall stop", at(5.9, 0, -0.15), size(0.2, 1.5, 1.06), "#526783"));
    const paddle = solid(
      box(vertical ? "Return" : "Player", at(5.45, 0, 0), size(0.3, 1.36, 1.06), color),
      "Kinematic",
    );
    const glide = (distance) =>
      block("Glide", { seconds: num(1.25), ...vec(...at(distance, 0, 0)), easing: "Linear" });
    script(paddle, 32, key(back), glide(5.45));
    script(paddle, 220, key(push), glide(0.24));
  }
  const crate = solid(box("Crate", [-2.4, 0, 0], [0.86, 0.86, 0.86], "#FFB844"), "Dynamic");
  const body = crate.components.find((part) => part.component === "Rigidbody").rigidbody;
  body.interpolation = "Interpolate";
  body.constraints.freeze_rotation = [true, true, true];
}
