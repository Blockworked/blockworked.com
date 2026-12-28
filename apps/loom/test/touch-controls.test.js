import assert from "node:assert/strict";
import test from "node:test";
import { validateProject } from "../src/validate.js";
import { touchControlsProject } from "./touch-controls-fixture.js";

test("uploads keep touch settings and refuse malformed ones", () => {
  const good = () => touchControlsProject({ own: true });
  const project = good();
  project.settings.input.touch_controls = false;
  validateProject(project, { publish: true });
  const node = (p) => p.world.interface.nodes[0];
  for (const break_ of [
    (p) => (p.settings.input.touch_controls = "no"),
    (p) => (p.settings.input.actions[0].touch_image = "assets/jump.png"),
    (p) => (p.settings.input.actions[0].touch_label = "x".repeat(65)),
    (p) => (node(p).touch.control = "Tap"),
    (p) => (node(p).touch.action = 4),
    (p) => (node(p).touch.speed = 4),
    (p) => (node(p).touch.touch_only = 1),
  ]) {
    const bad = good();
    break_(bad);
    assert.throws(() => validateProject(bad, { publish: true }));
  }
});
