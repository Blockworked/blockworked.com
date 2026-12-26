import assert from "node:assert/strict";
import test from "node:test";
import { launch } from "./studio-session.js";
import { bellProject, clockProject } from "../test/audio-fixture.js";
import { library, pack } from "../public/model-data.js";

test("Suspended Web Audio resumes at the live Preview cursor with no replay", async (t) => {
  const { origin, page } = await launch(t);
  await page.goto(origin + "/");
  const project = clockProject();
  // Opposite signs distinguish a restart or stale position from the target segment.
  const pump = Object.values(library(project)).find((s) => s.name === "Pump");
  pump.audio = pack(new Int16Array(44100).fill(-512).fill(512, 37000));
  const before = await page.evaluate(async (project) => {
    const wasm = await import("/blockloom_web.js");
    const bytes = (await fetch("/blockloom_web.bin")).body.pipeThrough(new DecompressionStream("gzip"));
    await wasm.default({ module_or_path: new Response(bytes, { headers: { "Content-Type": "application/wasm" } }) });
    const vm = new wasm.Preview(JSON.stringify(project));
    const { gameAudio } = await import("/audio.js");
    const stage = document.createElement("section");
    document.body.replaceChildren(stage);
    const mixer = gameAudio(project, stage);
    let ctx;
    const starts = [];
    const compressor = AudioContext.prototype.createDynamicsCompressor;
    AudioContext.prototype.createDynamicsCompressor = function () {
      ctx = this;
      return compressor.call(this);
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const tap = this.context.createAnalyser();
      tap.fftSize = 64;
      this.connect(tap);
      starts.push({ tap, offset: args[1] ?? 0 });
      return start.apply(this, args);
    };
    const sync = () => mixer.sync(vm.audioV2());
    function tick(keys = []) {
      vm.step(1 / 60, JSON.stringify(keys));
      sync();
    }
    async function sample() {
      const deadline = performance.now() + 2000;
      const values = new Float32Array(64);
      while (performance.now() < deadline) {
        starts.at(-1).tap.getFloatTimeDomainData(values);
        const mean = values.reduce((a, b) => a + b) / values.length;
        if (Math.abs(mean) > 0.01) return mean;
        await new Promise((r) => setTimeout(r, 5));
      }
      throw Error("Missing source samples");
    }
    tick();
    await ctx.resume();
    sync();
    const initial = await sample();
    for (let i = 0; i < 15; i++) tick();
    await ctx.suspend();
    const held = ctx.currentTime;
    for (let i = 0; i < 29; i++) tick();
    tick(["Space"]);
    for (let i = 0; i < 30; i++) tick();
    window.trial = { vm, ctx, mixer, starts, sync, sample };
    return { initial, held, now: ctx.currentTime, count: starts.length };
  }, project);
  assert.ok(before.initial < -0.01);
  assert.equal(before.held, before.now);
  assert.equal(before.count, 1);
  await page.getByRole("button", { name: "Resume audio" }).click();
  await page.waitForFunction(() => window.trial.ctx.state === "running");
  const after = await page.evaluate(async () => {
    const { vm, ctx, mixer, starts, sync, sample } = window.trial;
    sync();
    sync();
    const result = { resumed: await sample(), offsets: starts.map((s) => s.offset) };
    await ctx.suspend();
    vm.step(1 / 60, "[]");
    sync();
    const resuming = ctx.resume();
    mixer.destroy();
    await resuming.catch(() => {});
    sync();
    vm.free();
    result.finalCount = starts.length;
    return result;
  });
  assert.equal(after.finalCount, 2);
  assert.ok(Math.abs(after.offsets[1] - 1.75) < 1e-9);
  assert.ok(after.resumed > 0.01);
  assert.equal(await page.locator(".sound-controls").count(), 0);
});

test("Shared play keeps captions local, hides them on request and clears the overlay at stop", async (t) => {
  const { origin, page } = await launch(t);
  await page.goto(origin + "/");
  const project = bellProject();
  project.settings.sound.master_volume = 0;
  await page.evaluate(async (project) => {
    const { playShared } = await import("/player.js");
    const root = document.createElement("section");
    root.style.cssText = "position:fixed;inset:0";
    document.body.replaceChildren(root);
    window.stopBell = await playShared(root, project);
  }, project);
  const captions = page.getByRole("log", { name: "Sound captions" });
  assert.equal(await captions.textContent(), "Bell [Right]");
  await page.getByRole("button", { name: "Hide captions" }).click();
  assert.ok(await captions.isHidden());
  await page.getByRole("button", { name: "Show captions" }).click();
  assert.equal(await captions.textContent(), "Bell [Right]");
  await page.evaluate(() => window.stopBell());
  assert.equal(await page.locator(".sound-controls, .sound-captions").count(), 0);
});

test("The isolated worker sends its live cursor after a playback interruption", async (t) => {
  const { origin, page } = await launch(t);
  await page.goto(origin + "/");
  const project = clockProject();
  await page.evaluate(async (project) => {
    const { playShared } = await import("/player.js");
    const root = document.createElement("section");
    root.style.cssText = "position:fixed;inset:0";
    document.body.replaceChildren(root);
    const start = AudioBufferSourceNode.prototype.start;
    const stop = AudioBufferSourceNode.prototype.stop;
    window.offsets = [];
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.output = this.context;
      window.offsets.push(args[1] ?? 0);
      return start.apply(this, args);
    };
    AudioBufferSourceNode.prototype.stop = function (...args) {
      window.retired = true;
      return stop.apply(this, args);
    };
    window.stopPump = await playShared(root, project);
  }, project);
  await page.waitForFunction(() => window.output?.state === "running");
  await page.evaluate(() => window.output.suspend());
  await page.waitForFunction(() => window.retired);
  await page.getByRole("button", { name: "Resume audio" }).click();
  await page.waitForFunction(() => window.offsets.length >= 2);
  const offsets = await page.evaluate(() => {
    window.stopPump();
    return window.offsets;
  });
  assert.equal(offsets.length, 2);
  assert.ok(offsets[1] > 0 && offsets[1] < 2);
});

test("Caption updates are bounded text and survive a missing output device", async (t) => {
  const { origin, page } = await launch(t);
  await page.goto(origin + "/");
  const result = await page.evaluate(async (project) => {
    const { gameAudio } = await import("/audio.js");
    window.AudioContext = class {
      constructor() { throw Error("No output"); }
    };
    const root = document.createElement("section");
    document.body.replaceChildren(root);
    const mixer = gameAudio(project, root);
    const voice = JSON.stringify([2, [[1, "Tool0", 1, 1, false, 0, 0]]]);
    const line = { id: 7, text: "<img> [Right]" };
    mixer.sync(voice, undefined, JSON.stringify([line]));
    const item = root.querySelector(".sound-captions span");
    const text = item.textContent;
    const markup = !!root.querySelector("img");
    const group = { ...line, text: "Bell (3)" };
    mixer.sync(undefined, undefined, JSON.stringify([group]));
    const stable = item === root.querySelector(".sound-captions span") && item.textContent === group.text;
    let denied = 0;
    for (const update of [[line, line], [{ id: -1, text: "bad" }], [{ id: 7, text: "a".repeat(257) }],
      [line, group, line, group]]) {
      try {
        mixer.sync(undefined, undefined, JSON.stringify(update));
      } catch {
        denied++;
      }
    }
    mixer.sync(undefined, undefined, "[]");
    const empty = !root.querySelector(".sound-captions span");
    mixer.destroy();
    return { text, markup, stable, denied, empty };
  }, bellProject());
  assert.deepEqual(result, { text: "<img> [Right]", markup: false, stable: true, denied: 4, empty: true });
});
