// Run explicitly to measure stepped Preview and the host snapshot copy in Chromium.
import test from "node:test";
import { launch } from "./studio-session.js";
import { workshop } from "../test/audio-fixture.js";

test("Measure fixed-step Preview with 32 positional loops", async (t) => {
  const { origin, page } = await launch(t);
  await page.goto(origin + "/");
  const project = workshop(32);
  project.actors[0].components[0].placement.position = [0, -2, 0];
  const timing = await page.evaluate(async (project) => {
    const wasm = await import("/blockloom_web.js");
    const bytes = (await fetch("/blockloom_web.bin")).body.pipeThrough(new DecompressionStream("gzip"));
    await wasm.default({ module_or_path: new Response(bytes, { headers: { "Content-Type": "application/wasm" } }) });
    const rows = { off: [], direct: [], paths: [] };
    for (let round = 0; round < 5; round++) {
      const order = Object.keys(rows);
      if (round % 2) order.reverse();
      for (const mode of order) {
        Object.assign(project.world.soundscape.occlusion, {
          enabled: mode !== "off", obstruction: mode === "paths" ? 0.35 : 0,
        });
        project.scenes[0].world = project.world;
        const vm = new wasm.Preview(JSON.stringify(project));
        function step() {
          vm.step(1 / 60, "[]");
          return vm.audioV2();
        }
        for (let i = 0; i < 120; i++) step();
        const [, voices] = JSON.parse(step());
        if (voices.length !== 32 || !voices.every((v) => (v[2] > 0.9) === (mode === "off")))
          throw Error("Unexpected wall gains: verify the staged Preview and the workshop fixture");
        // Average complete six-tick cycles to reduce browser clock quantization.
        for (let i = 0; i < 60; i++) {
          const then = performance.now();
          for (let j = 0; j < 24; j++) step();
          rows[mode].push((performance.now() - then) / 24);
        }
        vm.free();
      }
    }
    return Object.entries(rows).map(([mode, samples]) => {
      samples.sort((a, b) => a - b);
      const percentile = (p) => samples[Math.floor(samples.length * p)].toFixed(4);
      return { mode, batches: samples.length, median: percentile(0.5), p95: percentile(0.95) };
    });
  }, project);
  for (const { mode, batches, median, p95 } of timing)
    t.diagnostic(`${mode}, ${batches} batches of 24 steps, median ${median} ms/step, p95 ${p95} ms/step`);
});
