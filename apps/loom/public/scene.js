// Keep the web starter and inspector in the native scene format. Units are metres.
export const solids = ["Cuboid", "Sphere", "Capsule", "Plane"];

export function primitive(shape, color) {
  switch (shape) {
    case "Cuboid":
      return { shape, color, size: [1, 1, 1] };
    case "Sphere":
      return { shape, color, radius: 0.5 };
    case "Capsule":
      return { shape, color, radius: 0.4, height: 1 };
    case "Plane":
      return { shape, color, size: [4, 4] };
    default:
      throw new Error("Unknown 3D shape");
  }
}

export function bodyComponent(body) {
  return {
    component: "Body",
    physics: {
      body,
      gravity_scale: 1,
      lock_rotation: body === "Dynamic",
      restitution: 0,
      friction: 0.5,
      density: 1,
      mass: null,
      trigger: false,
      one_way: false,
      character_controller: false,
      collision_layer: 1,
      collision_mask: 255,
    },
  };
}

export function start3D(project) {
  const { world, actors, scenes } = project;
  world.mode = "ThreeD";
  world.gravity = [0, -9.81, 0];
  for (const [i, actor] of actors.entries()) {
    actor.components.find((c) => c.component === "Place").placement.position = [0, i ? 0 : 3, 0];
    const look = actor.components.find((c) => c.component === "Look");
    look.visual = primitive(i ? "Plane" : "Sphere", look.visual.color);
    if (i) look.visual.size = [20, 20];
  }
  scenes[0].world = world;
  return project;
}
