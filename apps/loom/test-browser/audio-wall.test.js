import assert from "node:assert/strict";
import test from "node:test";
import { launch } from "./studio-session.js";
import { play, space, start, strand, workshop } from "../test/audio-fixture.js";
import { library, pack } from "../public/model-data.js";

async function hookOutput(page, project, size = 64) {
  await page.evaluate(async ({ project, size }) => {
    const wasm = await import("/blockloom_web.js");
    const bytes = (await fetch("/blockloom_web.bin")).body.pipeThrough(new DecompressionStream("gzip"));
    await wasm.default({ module_or_path: new Response(bytes, { headers: { "Content-Type": "application/wasm" } }) });
    const { gameAudio } = await import("/audio.js");
    const vm = new wasm.Preview(JSON.stringify(project));
    const mixer = gameAudio(project);
    let ctx;
    const tap = [];
    const connect = AudioNode.prototype.connect;
    const compressor = AudioContext.prototype.createDynamicsCompressor;
    AudioContext.prototype.createDynamicsCompressor = function () {
      ctx = this;
      return compressor.call(this);
    };
    AudioNode.prototype.connect = function (target, ...rest) {
      if (this instanceof AudioBufferSourceNode && target instanceof GainNode) {
        const scope = this.context.createAnalyser();
        scope.fftSize = size;
        target.connect(scope);
        tap.push({ scope, target });
      }
      return connect.call(this, target, ...rest);
    };
    const tick = (...keys) => {
      vm.step(1 / 60, JSON.stringify(keys));
      mixer.sync(vm.audioV2());
    };
    tick();
    window.audioTrace = { context: () => ctx, mixer, vm, tap, tick };
  }, { project, size });
}

test("Wall changes reach all 32 running Web Audio nodes without restarting them", async (t) => {
  const { origin, page } = await launch(t);
  await page.goto(origin + "/");
  const project = workshop(32);
  for (const clip of Object.values(library(project))) clip.audio = pack(new Int16Array(2205).fill(64));
  await hookOutput(page, project);
  const trace = await page.evaluate(async () => {
    const { mixer, vm, tap, tick } = window.audioTrace;
    const ctx = window.audioTrace.context();
    async function sample() {
      const start = ctx.currentTime;
      const deadline = performance.now() + 2000;
      while (ctx.currentTime - start < 0.03) {
        if (performance.now() > deadline) throw Error("Web Audio clock is stalled");
        await new Promise((r) => setTimeout(r, 5));
      }
      return tap.map(({ scope, target }) => {
        const pcm = new Float32Array(64);
        scope.getFloatTimeDomainData(pcm);
        return [target.gain.value, pcm.reduce((a, b) => a + b) / pcm.length];
      });
    }
    await ctx.resume();
    for (let i = 0; i < 12; i++) tick();
    const clear = await sample();
    tick("Space");
    for (let i = 0; i < 7; i++) tick();
    const blocked = await sample();
    tick("Enter");
    for (let i = 0; i < 7; i++) tick();
    const open = await sample();
    mixer.destroy();
    vm.free();
    return [clear, blocked, open];
  });
  for (const stage of trace) assert.equal(stage.length, 32);
  for (let i = 0; i < 32; i++) {
    for (const channel of [0, 1]) {
      const clear = trace[0][i][channel];
      assert.ok(clear > 0);
      assert.ok(Math.abs(trace[1][i][channel] / clear - 0.25) < 0.001);
      assert.ok(Math.abs(trace[2][i][channel] / clear - 1) < 0.001);
    }
  }
});

test("A short one-shot behind a wall starts at the measured gain", async (t) => {
  const { origin, page } = await launch(t);
  await page.goto(origin + "/");
  const project = workshop();
  const source = project.actors[0];
  source.components[0].placement.position = [0, -2, 0];
  source.strands = [strand(start, play("Tool0", null)), strand(space, play("Tool0", "", false))];
  Object.values(library(project))[0].audio = pack(new Int16Array(2205).fill(512));
  await hookOutput(page, project, 32768);
  const onset = await page.evaluate(async () => {
    const { context, mixer, vm, tap, tick } = window.audioTrace;
    await context().resume();
    tick();
    tick("Space");
    const { scope, target } = tap[1];
    const initial = target.gain.value;
    const pcm = new Float32Array(scope.fftSize);
    // Keep enough history for a delayed browser frame. Measure the plateau
    // after the leading edge, independent of the display's refresh rate.
    const deadline = performance.now() + 3000;
    let sample = 0;
    do {
      await new Promise((resolve) => setTimeout(resolve, 5));
      scope.getFloatTimeDomainData(pcm);
      const first = pcm.findIndex((value) => value > 1e-4);
      if (first >= 0 && first + 128 < pcm.length) sample = pcm[first + 128];
    } while (!sample && performance.now() < deadline);
    for (let i = 0; i < 8; i++) tick();
    const voices = JSON.parse(vm.audioV2())[1];
    mixer.destroy();
    vm.free();
    return { initial, sample, starts: tap.length, live: voices.length };
  });
  const expected = (41 / 45) * 0.25;
  assert.ok(Math.abs(onset.initial - expected) < 1e-6);
  assert.ok(Math.abs(onset.sample - (512 / 32768) * expected) < 1e-5, JSON.stringify(onset));
  assert.equal(onset.starts, 2);
  assert.equal(onset.live, 1);
});
