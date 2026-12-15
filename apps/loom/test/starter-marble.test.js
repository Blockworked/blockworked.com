import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { buildExample } from "../src/examples.js";
import starter from "../src/starter.json" with { type: "json" };
import { validateProject } from "../src/validate.js";

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);

test(
  "Marble run responds to gate collisions, clears the slalom and restarts",
  { skip: !existsSync(bundle) },
  async (t) => {
    const project = buildExample("marble-run", starter);
    validateProject(project, { publish: true });
    globalThis.document = { getElementById: () => null };
    t.after(() => delete globalThis.document);
    const { default: init, Preview } = await import("../public/blockloom_web.js");
    await init({ module_or_path: gunzipSync(readFileSync(bundle)) });
    const vm = new Preview(JSON.stringify(project));
    t.after(() => vm.free());
    function step(frames, ...keys) {
      let raw;
      for (let i = 0; i < frames; i++) raw = vm.step(1 / 60, JSON.stringify(keys));
      return JSON.parse(raw)[0];
    }
    const pos = (actor) => actor.components.find((c) => c.component === "Place").placement.position;
    const launch = pos(step(1, "Space"));
    assert.match(step(100).say, /Gate 1/);
    assert.deepEqual(pos(step(1, "Space")), launch);
    step(24, "ArrowLeft");
    assert.ok(pos(step(72))[0] < -1.5);
    step(50, "ArrowRight");
    assert.ok(pos(step(36))[0] > 1.5);
    step(50, "ArrowLeft");
    const finish = step(100);
    assert.equal(finish.say, "Clear!");
    assert.ok(pos(finish)[2] < -5.25);
    const restart = step(1, "Space");
    assert.equal(restart.say, "");
    assert.deepEqual(pos(restart), launch);
  },
);
