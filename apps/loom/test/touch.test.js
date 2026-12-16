import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { touchProject } from "./touch-fixture.js";
import { validateProject } from "../src/validate.js";

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test(
  "touch reporters and hats use press order, fixed ticks and per-preview state",
  { skip: !existsSync(bundle) },
  async (t) => {
    const project = touchProject();
    validateProject(project, { publish: true });
    const wasm = await import("../public/blockloom_web.js");
    globalThis.document = { getElementById: () => null };
    try {
      await wasm.default({ module_or_path: gunzipSync(readFileSync(bundle)) });
    } finally {
      delete globalThis.document;
    }
    function open() {
      const vm = new wasm.Preview(JSON.stringify(project));
      t.after(() => vm.free());
      return vm;
    }
    const vm = open(),
      other = open();
    const x = (actor) => actor.components.find((c) => c.component === "Place").placement.position[0];
    const check = (actor, expected, presses) => {
      assert.equal(actor[0].say, expected);
      assert.equal(x(actor[1]), x(project.actors[1]) + presses);
    };
    const step = (seconds = 1 / 60, runtime = vm) => JSON.parse(runtime.step(seconds, "[]"));
    const press = (points, started) => vm.setTouches(JSON.stringify([points, started]));
    const a = { id: 12, position: [4, -5] },
      b = { id: 3, position: [2, 7] };
    assert.throws(() => press(Array(17).fill(a), true), /Invalid touch/);
    assert.throws(() => vm.setTouches('[[{"id":1,"position":[1e99,2]}],true]'), /Invalid touch/);
    step();
    press([a, b], true);
    step(0);
    press([a, b], false);
    check(step(3 / 60), "2/4/-5/2", 1);
    check(step(1 / 60, other), "0/0/0/0", 0);
    press([b], false);
    check(step(), "1/2/7/0", 1);
    press([b, a], true);
    check(step(), "2/2/7/4", 2);
    press([b], true);
    press([], null);
    check(step(), "0/0/0/0", 2);
    press([], true);
    check(step(), "0/0/0/0", 3);
  },
);
