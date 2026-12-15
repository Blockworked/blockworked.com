import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import starter from "../src/starter.json" with { type: "json" };
import { buildExample } from "../src/examples.js";
import { validateProject } from "../src/validate.js";
import { cover3D } from "../src/cover3d.js";

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);

test(
  "Desk fan uses editable meshes, speed controls and a working lamp",
  { skip: !existsSync(bundle) },
  async (t) => {
    const project = buildExample("workshop", starter);
    validateProject(project, { publish: true });
    assert.ok(JSON.parse(cover3D(project)).polygons.length > 60);
    assert.equal(project.actors[0].components[1].visual.shape, "Model");
    const { default: init, Preview } = await import("../public/blockloom_web.js");
    globalThis.document = { getElementById: () => null };
    t.after(() => delete globalThis.document);
    await init({ module_or_path: gunzipSync(readFileSync(bundle)) });
    const vm = new Preview(JSON.stringify(project));
    t.after(() => vm.free());
    function tick(code) {
      const actors = JSON.parse(vm.step(1 / 60, JSON.stringify(code ? [code] : [])));
      const bulb = actors.find((a) => a.name === "Bulb");
      return {
        angle: actors[0].components[0].placement.rotation[2],
        power: bulb.components.find((c) => c.component === "Light").light.intensity,
        glow: bulb.components.find((c) => c.component === "Material").material.emissive_energy,
      };
    }
    const click = (name) => vm.click(project.actors.find((a) => a.name === name).id);
    // The real axle takes time to spin up and coast down.
    const speed = () => {
      for (let n = 0; n < 60; n++) tick();
      const a = tick().angle;
      return Math.round((tick().angle - a + 360) % 360);
    };
    const start = tick();
    assert.ok(tick().angle - start.angle < 1);
    assert.equal(speed(), 2);
    tick("Space");
    assert.equal(speed(), 0);
    tick("Digit3");
    assert.equal(speed(), 12);
    click("Speed 2");
    assert.equal(speed(), 6);
    tick("KeyL");
    assert.equal(tick().power, 0);
    assert.equal(tick().glow, 0);
    click("Shade");
    tick();
    assert.equal(tick().power, start.power);
    assert.equal(tick().glow, start.glow);
  },
);
