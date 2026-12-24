import assert from "node:assert/strict";
import test from "node:test";
import { projectKeys } from "../public/project-keys.js";
import { buildExample, examples } from "../src/examples.js";
import starter from "../src/starter.json" with { type: "json" };

const text = (value) => ({ kind: "Text", value });
const op = (op, ...args) => ({ kind: "Op", op, args });
function project(...kinds) {
  const made = structuredClone(starter);
  made.scenes[0].actors = [
    { components: [], strands: [{ instructions: kinds.map((kind) => ({ kind })) }] },
  ];
  return made;
}
const shown = (project) => {
  const keys = projectKeys(project);
  return keys && [keys.stick?.up ?? null, Object.values(keys.buttons).join(" ")];
};

test("touch controls come from the keys a project reads", () => {
  assert.equal(shown(project()), null);
  const held = (condition) => ({ type: "If", condition, body: [] });
  assert.deepEqual(shown(project({ type: "WhenKeyPressed", key: "x" })), [null, "X"]);
  assert.deepEqual(shown(project(held(op("KeyDown", text("left arrow"))))), ["ArrowUp", ""]);
  const wasd = ["w", "a", "s", "d", "7"].map((k) => held(op("PlayerKeyDown", { kind: "Number" }, text(k))));
  assert.deepEqual(shown(project(...wasd)), ["KeyW", "7"]);
  assert.deepEqual(shown(project(wasd[1], wasd[3])), [null, "A D"]);
  assert.deepEqual(
    shown(project({ type: "WhenKeyPressed", key: "shift" }, { type: "WhenKeyPressed", key: "enter" })),
    [null, "Shift Enter"],
  );
  // A key worked out while playing has no name to show.
  assert.equal(shown(project(held(op("KeyDown", { kind: "Var", name: "key" })))), null);
});

test("touch controls follow input actions and their bindings", () => {
  const jump = { type: "WhenActionPressed", action: "Jump" };
  assert.deepEqual(shown(project(jump)), [null, "Space"]);
  const rebound = project(jump);
  rebound.settings.input.actions[0].bindings[0].key = "j";
  assert.deepEqual(shown(rebound), [null, "J"]);
  const left = { type: "If", condition: op("ActionDown", text("Left")), body: [] };
  const mixed = project(left, { type: "WhenKeyPressed", key: "up arrow" });
  assert.deepEqual(shown(mixed), ["ArrowUp", ""]);
  const motor = project();
  motor.scenes[0].actors[0].components.push({ component: "CharacterMotor" });
  assert.deepEqual(shown(motor), ["KeyW", "Space"]);
});

test("every starter offers the keys it uses", () => {
  const controls = {
    platformer: ["ArrowUp", "Space R"],
    "penalty-kicks": ["ArrowUp", "Space"],
    "pixel-art": ["ArrowUp", "1 2 3 4 5 6 Space C"],
    crossing: ["ArrowUp", "L R"],
    "marble-run": ["ArrowUp", "Space"],
    workshop: [null, "Space 1 2 3 L"],
    "air-hockey": ["ArrowUp", "Space"],
    cradle: ["ArrowUp", "Space"],
    henhouse: ["KeyW", "R Space"],
    "sunset-hop": ["ArrowUp", "Space R"],
    "orbit-dial": [null, "Space"],
    "bloom-keys": [null, "A S D F"],
  };
  assert.ok(examples.every(({ id }) => controls[id]));
  for (const [id, expected] of Object.entries(controls))
    assert.deepEqual(shown(buildExample(id, starter)), expected, id);
});
