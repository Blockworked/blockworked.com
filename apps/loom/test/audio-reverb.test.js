import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { readRoom, roomImpulse, roomOutput } from "../public/audio-room.js";
import { validateProject } from "../src/validate.js";
import { chirper, workshop } from "./audio-fixture.js";

const cave = [0.5, 0.8, 3.5, 0.3, 0.35];
const packet = (epoch = 0, spec = cave, sends = [[1, 0.5], [2, 0]]) => JSON.stringify([1, epoch, spec, sends]);

test("Room updates are versioned, bounded and carry only live serials and wet amounts", () => {
  const room = readRoom(packet());
  assert.deepEqual(room.spec, cave);
  assert.deepEqual([...room.sends], [[1, 0.5], [2, 0]]);
  assert.equal(readRoom(packet(1, null, [])), null);
  for (const bad of [
    undefined, "[1]", "[2,0,null,[]]", packet(-1), packet(1, null), packet(1, [1]),
    packet(0, [1, 0.5, 20.1, 1, 0.2]), packet(0, [0, 1, 1, 1, 1]),
    ...[[[1, 0], [1, 0.5]], [[0x100000000, 0]], [[1, -0.2]], [[2, "0.5"]], [[1, 1]],
      Array.from({ length: 33 }, (_, i) => [i, 0])].map((rows) => packet(0, cave, rows)),
  ]) assert.throws(() => readRoom(bad));
});

test("A stereo room has bounded, repeatable reflections and the specified decay", () => {
  const energy = (samples) => samples.reduce((sum, x) => sum + x * x, 0);
  const { length, channels } = roomImpulse(8000, [0.5, 0, 2, 0, 0]);
  assert.equal(length, 40000);
  assert.notDeepEqual(channels[0], channels[1]);
  assert.deepEqual(channels, roomImpulse(8000, [1, 0, 2, 0, 0]).channels);
  for (const channel of channels) {
    const ratio = energy(channel.subarray(20000, 24000)) / energy(channel.subarray(0, 4000));
    assert.ok(ratio > 0.0009 && ratio < 0.0011);
  }
  const long = roomImpulse(8000, [0.5, 1, 20, 0.5, 0.5]);
  assert.equal(long.length, 8000 * 6 + 240);
  assert.ok(long.channels.every((c) => c.every(Number.isFinite) && energy(c.subarray(0, 240)) === 0));
  assert.throws(() => roomImpulse(Infinity, cave));
});

test("A bus edit changes sends on one convolver and a new scene flushes the old tail", () => {
  const node = () => ({
    connect(other) { return other; },
    disconnect() { this.closed = true; },
  });
  const output = node();
  const convolvers = [];
  let builds = 0;
  const ctx = {
    sampleRate: 8000,
    createGain: () => ({ ...node(), gain: { value: 1 } }),
    createBuffer() {
      builds++;
      return { copyToChannel() {} };
    },
    createConvolver() {
      const convolver = node();
      convolvers.push(convolver);
      return convolver;
    },
  };
  const voices = new Map([[1, { pan: node() }], [2, { pan: node() }]]);
  const room = roomOutput();
  function sync(update) {
    room.update(update, voices);
    for (const [id, voice] of voices) room.route(ctx, output, voice, id);
  }
  sync();
  assert.equal(convolvers.length, 0);
  sync(packet());
  const send = voices.get(1).send;
  assert.equal(send.gain.value, 0.5);
  assert.ok(!voices.get(2).send);
  sync(packet(0, cave, [[1, 0], [2, 0.5]]));
  assert.ok(send.closed);
  assert.equal(voices.get(2).send.gain.value, 0.5);
  assert.equal(convolvers.length, 1);
  sync(packet(1));
  assert.ok(convolvers[0].closed);
  assert.equal(convolvers.length, 2);
  assert.equal(builds, 1);
  sync(packet(1, null, []));
  assert.ok(convolvers[1].closed);
  assert.ok(!voices.get(1).send);
  ctx.createConvolver = () => { throw Error("Unavailable"); };
  sync(packet(2));
  sync(packet(2));
  assert.ok(!voices.get(1).send);
  assert.equal(builds, 2);
  room.close(voices);
});

test("Room validation accepts old starters and presets but refuses recorded impulses and malformed settings", () => {
  const check = (p) => validateProject(p, { publish: true });
  for (const buses of [[], ["Sfx"], ["Music"], ["Master"], ["Music", "Sfx"]]) check(chirper(buses));
  const p = workshop();
  assert.deepEqual(p.world.soundscape.reverb_buses, ["Sfx"]);
  p.world.soundscape.reverb.mix = 0.45;
  check(p);
  for (const change of [
    (s) => (s.reverb_buses = ["Music", "Music"]),
    (s) => (s.reverb_buses = ["unknown"]),
    (s) => (s.reverb_impulse = "recording"),
    (s) => (s.reverb.damping = 2),
    (s) => (s.reverb.size = -1),
    (s) => (s.reverb.decay = 0),
    (s) => (s.reverb.excursion = 1.1),
    (s) => (s.reverb.extra = true),
    (s) => (s.reverb.mix = null),
  ]) {
    const invalid = chirper();
    change(invalid.world.soundscape);
    assert.throws(() => check(invalid));
  }
  const invalid = chirper();
  const preset = invalid.actors[0].strands[0].instructions.at(-1).kind;
  preset.preset = "Moon base";
  assert.throws(() => check(invalid), /Unknown reverb/);
  preset.preset = "  CAVE  ";
  check(invalid);
});

const bundle = new URL("../public/blockloom_web.bin", import.meta.url);
test("Chirper changes the room in 2D and clears the override at the next scene", { skip: !existsSync(bundle) }, async (t) => {
  const wasm = await import("../public/blockloom_web.js");
  globalThis.document = { getElementById: () => null };
  t.after(() => delete globalThis.document);
  await wasm.default({ module_or_path: gunzipSync(readFileSync(bundle)) });
  const three = workshop();
  three.world.soundscape.reverb.mix = 0.4;
  const preview = new wasm.Preview(JSON.stringify(three));
  t.after(() => preview.free());
  preview.step(1 / 60, "[]");
  const configured = readRoom(preview.audioRoom());
  assert.deepEqual(configured.spec, [0.4, 0.5, 1.5, 0.5, 0.2]);
  assert.deepEqual([...configured.sends], [[1, 0.4]]);
  assert.equal(preview.audioRoom(), undefined);

  for (const [buses, wet] of [[[], [0.5, 0]], [["Sfx"], [0.5, 0]], [["Music"], [0, 0.5]], [["Master"], [0.5, 0.5]]]) {
    const vm = new wasm.Preview(JSON.stringify(chirper(buses)));
    t.after(() => vm.free());
    const tick = (...keys) => vm.step(1 / 60, JSON.stringify(keys));
    tick();
    assert.equal(vm.audioRoom(), undefined);
    const initial = JSON.parse(vm.audio());
    assert.deepEqual(initial.map((v) => [v[1], v[2], v.length]), [["chirp", 0.5, 6], ["chirp", 1, 6]]);
    for (let i = 0; i < 12; i++) tick();
    const snap = readRoom(vm.audioRoom());
    assert.deepEqual(snap.spec, cave);
    assert.deepEqual([...snap.sends], initial.map(([id], i) => [id, wet[i]]));
    assert.equal(vm.audioRoom(), undefined);
    const [, timed] = JSON.parse(vm.audioV2());
    assert.deepEqual(timed.map((v) => v.slice(0, 6)), initial);
    assert.ok(timed.every((v) => v.length === 7 && v[6] > 0.19));
    tick("Space");
    for (let i = 0; i < 8; i++) tick();
    assert.equal(vm.sceneIndex(), 1);
    assert.deepEqual(JSON.parse(vm.audioRoom()), [1, 1, null, []]);
    assert.equal(vm.audioRoom(), undefined);
    assert.equal(JSON.parse(vm.audio()).length, 1);
  }
});
