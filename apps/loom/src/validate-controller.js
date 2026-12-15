import { checkNumbers, controllerComponent, checkMotor, motorComponent } from "../public/controller.js";

const keys = Object.keys(controllerComponent("").controller);
const motorKeys = Object.keys(motorComponent("").motor);
export function validateController(part, actor, scene) {
  const flat = scene?.world?.mode === "TwoD";
  const c = part?.controller;
  const components = Array.isArray(actor) ? actor : actor.components;
  if (part.component === "CharacterMotor") {
    const m = part.motor;
    if (
      Object.keys(part).length !== 2 ||
      !m ||
      !motorKeys.every((key) => Object.hasOwn(m, key)) ||
      Object.keys(m).length !== motorKeys.length ||
      typeof m.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(m.id) ||
      !components.some((c) => c.component === "CharacterController")
    )
      throw Error("Unsupported motor: add a character controller.");
    return checkMotor(m, flat);
  }
  if (
    part?.component !== "CharacterController" ||
    Object.keys(part).length !== 2 ||
    !c ||
    !keys.every((key) => Object.hasOwn(c, key)) ||
    Object.keys(c).length !== keys.length ||
    typeof c.id !== "string" ||
    !/^[a-zA-Z0-9_-]{1,100}$/.test(c.id) ||
    components.some(
      (c) =>
        ["Terrain", "Body", "Joint", "Constraint"].includes(c.component) ||
        (c.component === "Look" && ["Plane", "Tilemap"].includes(c.visual?.shape)),
    )
  )
    throw Error("Unsupported controller: use a solid actor without a physics body or joint.");
  checkNumbers(c, flat);
}
