import assert from "node:assert/strict";
import test from "node:test";
import { launch } from "./studio-session.js";
import { chirper } from "../test/audio-fixture.js";
import { library, pack } from "../public/model-data.js";

// Tap the existing graph at the wet return and the compressor output.
// The second scene plays silence, so any leaking first-room tail is measurable.
async function stage(t, buses) {
  const { origin, page } = await launch(t);
  await page.goto(origin + "/");
  const project = chirper(buses);
  library(project, true)["audio-" + "2".repeat(32)] = { name: "silence", audio: pack(new Int16Array(11025)) };
  project.scenes[1].actors[0].strands[0].instructions[1].kind.sound.value = "silence";
  await page.evaluate(() => {
    const connect = AudioNode.prototype.connect;
    const disconnect = AudioNode.prototype.disconnect;
    const start = AudioBufferSourceNode.prototype.start;
    const levels = new Map(), tails = new Map(), sends = [], starts = [];
    const audit = window.audit = { starts, sends };
    function tap(node) {
      const scope = node.context.createAnalyser();
      scope.fftSize = 4096;
      connect.call(node, scope);
      return scope;
    }
    AudioNode.prototype.connect = function (target, ...args) {
      const result = connect.call(this, target, ...args);
      if (this instanceof DynamicsCompressorNode) {
        audit.context = this.context;
        audit.output = tap(this);
      } else if (this instanceof ConvolverNode) {
        tails.set(this, { tap: tap(this), closed: false });
      } else if (target instanceof StereoPannerNode) levels.set(target, this.gain);
      else if (this instanceof StereoPannerNode && target instanceof GainNode) levels.set(target, levels.get(this));
      else if (target instanceof ConvolverNode) sends.push({ level: levels.get(this).value, wet: this.gain.value });
      return result;
    };
    AudioNode.prototype.disconnect = function (...args) {
      if (tails.has(this)) tails.get(this).closed = true;
      return disconnect.apply(this, args);
    };
    AudioBufferSourceNode.prototype.start = function (...args) {
      starts.push(args[1] ?? 0);
      return start.apply(this, args);
    };
    function rms(scope) {
      const pcm = new Float32Array(scope.fftSize);
      scope.getFloatTimeDomainData(pcm);
      return Math.sqrt(pcm.reduce((sum, sample) => sum + sample * sample, 0) / pcm.length);
    }
    audit.measure = async () => {
      const at = audit.context.currentTime;
      const deadline = performance.now() + 3000;
      while (audit.context.currentTime - at < 0.2) {
        if (performance.now() >= deadline) throw Error("Web Audio stopped while measuring a room");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const live = [...tails.values()].filter((tail) => !tail.closed);
      return {
        output: rms(audit.output), wet: live.map((tail) => rms(tail.tap)),
        starts: [...starts], sends: [...sends], rooms: tails.size,
      };
    };
  });
  return { page, project };
}

test("2D Chirper adds Cave to a running Sfx voice, recovers after suspension and turns Off", async (t) => {
  const { page, project } = await stage(t, []);
  const trace = await page.evaluate(async (project) => {
    const wasm = await import("/blockloom_web.js");
    const bytes = (await fetch("/blockloom_web.bin")).body.pipeThrough(new DecompressionStream("gzip"));
    await wasm.default({ module_or_path: new Response(bytes, { headers: { "Content-Type": "application/wasm" } }) });
    const { gameAudio } = await import("/audio.js");
    const vm = new wasm.Preview(JSON.stringify(project));
    const mixer = gameAudio(project);
    const sync = () => mixer.sync(vm.audioV2(), undefined, undefined, vm.audioRoom());
    function tick(...keys) {
      vm.step(1 / 60, JSON.stringify(keys));
      sync();
    }
    tick();
    const { context, measure } = window.audit;
    await context.resume();
    sync();
    const dry = await measure();
    for (let i = 0; i < 12; i++) tick();
    const cave = await measure();
    await context.suspend();
    tick();
    await context.resume();
    sync();
    sync();
    const resumed = await measure();
    tick("Enter");
    const off = await measure();
    mixer.destroy();
    vm.free();
    return { dry, cave, resumed, off };
  }, project);
  const { dry, cave, resumed, off } = trace;
  assert.equal(dry.rooms, 0);
  assert.deepEqual(cave.starts, [0, 0]);
  assert.deepEqual(cave.sends, [{ level: 0.5, wet: 0.5 }]);
  assert.equal(cave.wet.length, 1);
  assert.ok(cave.wet[0] > 1e-6, JSON.stringify(cave));
  assert.equal(resumed.wet.length, 1);
  assert.ok(resumed.wet[0] > 1e-6);
  assert.equal(resumed.starts.length, 4);
  assert.ok(resumed.starts.slice(2).every((offset) => Math.abs(offset - 13 / 60) < 1e-8));
  assert.deepEqual(off.starts, resumed.starts);
  assert.equal(off.wet.length, 0);
  assert.ok([dry, cave, resumed, off].every((snapshot) => snapshot.output > 1e-5));
});

test("An isolated player routes Chirper through Cave and drops its tail on the next scene", async (t) => {
  const { page, project } = await stage(t, ["Sfx"]);
  await page.evaluate(async (project) => {
    const { playShared } = await import("/player.js");
    const root = document.createElement("section");
    root.style.cssText = "position:fixed;inset:0";
    document.body.replaceChildren(root);
    window.stopGame = await playShared(root, project);
  }, project);
  await page.waitForFunction(() => window.audit.sends.length > 0);
  const cave = await page.evaluate(() => window.audit.measure());
  assert.equal(cave.starts.length, 2);
  assert.deepEqual(cave.sends, [{ level: 0.5, wet: 0.5 }]);
  assert.ok(cave.wet[0] > 1e-6);
  await page.keyboard.down("Space");
  await page.waitForFunction(() => window.audit.starts.length >= 3);
  await page.keyboard.up("Space");
  const next = await page.evaluate(async () => {
    const result = await window.audit.measure();
    window.stopGame();
    return result;
  });
  assert.equal(next.starts.length, 3);
  assert.equal(next.wet.length, 0);
  assert.ok(next.output < 1e-7, JSON.stringify(next));
});
