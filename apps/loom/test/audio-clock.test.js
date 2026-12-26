import assert from "node:assert/strict";
import test from "node:test";
import { gameAudio } from "../public/audio.js";
import { library, pack } from "../public/model-data.js";

function output(t, initial = "running", stage) {
  const project = {};
  library(project, true)["audio-" + "1".repeat(32)] = {
    name: "Pump",
    audio: pack(new Int16Array(44100)),
  };
  const starts = [];
  const link = () => ({ connect: (other) => other, disconnect() {} });
  let context;
  const previous = globalThis.AudioContext;
  globalThis.AudioContext = class {
    constructor() {
      this.state = initial;
      context = this;
    }
    createDynamicsCompressor = link;
    createBuffer = (_channels, count, rate) => ({
      duration: count / rate,
      getChannelData: () => new Float32Array(count),
    });
    createGain = () => ({ ...link(), gain: { value: 1 } });
    createStereoPanner = () => ({ ...link(), pan: { value: 0 } });
    createBufferSource() {
      return {
        ...link(),
        playbackRate: { value: 1 },
        start(at, offset) {
          assert.equal(at, 0);
          starts.push({ node: this, offset });
        },
        stop() {
          assert.ok(!this.stopped);
          this.stopped = true;
        },
      };
    }
    async suspend() {
      this.state = "suspended";
      this.onstatechange?.();
    }
    async resume() {
      this.state = "running";
      this.onstatechange?.();
    }
    async close() {
      this.state = "closed";
    }
  };
  const mixer = gameAudio(project, stage);
  t.after(() => {
    mixer.destroy();
    if (previous === undefined) delete globalThis.AudioContext;
    else globalThis.AudioContext = previous;
  });
  return {
    mixer,
    starts,
    frame: (...rows) => mixer.sync(JSON.stringify([2, rows])),
    change(state) {
      context.state = state;
      context.onstatechange?.();
    },
  };
}

const loop = (time, speed = 1) => [1, "Pump", 1, speed, true, 0, time];
const hit = (time) => [2, "Pump", 0.5, 1, false, -1, time];

test("A suspended clock rejoins the active loop once and never replays expired cues", (t) => {
  const { starts, frame, change } = output(t);
  frame(loop(0));
  frame(loop(0.25));
  change("suspended");
  frame(loop(0.25));
  assert.ok(!starts[0].node.stopped);
  frame(loop(0.75, 2), hit(0));
  assert.ok(starts[0].node.stopped);
  frame(loop(1.75, 2));
  assert.equal(starts.length, 1);
  change("running");
  change("running");
  assert.equal(starts.length, 1);
  frame(loop(1.75, 2));
  frame(loop(1.75, 2));
  frame(loop(1.9, 1));
  assert.deepEqual(starts.map((s) => s.offset), [0, 1.75]);
  assert.equal(starts[1].node.playbackRate.value, 1);
  change("interrupted");
  frame(loop(4.3), hit(0.5));
  change("running");
  frame(loop(4.5), hit(0.7));
  assert.deepEqual(starts.map((s) => s.offset), [0, 1.75, 0.5, 0.7]);
  frame();
  assert.ok(starts.every(({ node }) => node.stopped));
});

test("Output and simulation held together leave the original voice alone", (t) => {
  const { starts, frame, change } = output(t);
  frame(loop(0));
  frame(loop(0.25));
  change("suspended");
  frame(loop(0.25));
  change("running");
  frame(loop(0.25));
  assert.equal(starts.length, 1);
  assert.ok(!starts[0].node.stopped);
});

test("Pausing silences the game without asking to resume audio, and a step rejoins at its new time", async (t) => {
  const made = [];
  const element = () => {
    const el = { addEventListener() {}, append() {}, remove() {} };
    made.push(el);
    return el;
  };
  globalThis.document = { createElement: element };
  t.after(() => delete globalThis.document);
  const { mixer, starts, frame, change } = output(t, "running", element());
  const prompt = made.find((el) => el.textContent === "Resume audio");
  frame(loop(0));
  mixer.pause(true);
  assert.equal(prompt.hidden, true);
  frame(loop(0.5));
  assert.equal(prompt.hidden, true);
  assert.ok(starts[0].node.stopped);
  mixer.pause(false);
  assert.equal(prompt.hidden, true);
  await new Promise(setImmediate);
  frame(loop(0.6));
  assert.deepEqual(starts.map((s) => s.offset), [0, 0.6]);
  // A browser interruption still offers the prompt.
  change("interrupted");
  assert.equal(prompt.hidden, false);
});

test("Autoplay, late one-shots, stop and teardown use only fresh snapshots", (t) => {
  const { mixer, starts, frame, change } = output(t, "suspended");
  frame(loop(0), hit(0));
  frame(loop(1.9), hit(1.8));
  assert.equal(starts.length, 0);
  change("running");
  frame(loop(2.25), hit(2.25));
  frame(loop(2.3), hit(2.3));
  assert.deepEqual(starts.map((s) => s.offset), [0.25]);
  change("suspended");
  frame(loop(2.7));
  frame();
  change("running");
  frame();
  assert.equal(starts.length, 1);
  change("suspended");
  frame(loop(3.1));
  mixer.destroy();
  change("running");
  frame(loop(3.2));
  assert.equal(starts.length, 1);
});

test("Only the negotiated version accepts timed rows, with unique serials and bounded cursors", (t) => {
  const { mixer, starts, frame } = output(t);
  const legacy = loop(0).slice(0, 6);
  for (const malformed of [
    [loop(0)],
    [2, [legacy]],
    [2, [loop(-1)]],
    [2, [loop("1")]],
    [2, [loop(1e20)]],
    [2, [loop(1), loop(2)]],
    [3, [loop(1)]],
    [2, [[0x100000000, ...loop(1).slice(1)]]],
  ]) assert.throws(() => mixer.sync(JSON.stringify(malformed)), /Invalid/);
  assert.equal(starts.length, 0);
  mixer.sync(JSON.stringify([legacy]));
  mixer.sync(JSON.stringify([legacy]));
  assert.equal(starts.length, 1);
  frame([1, "unknown", 1, 1, true, 0, 0]);
  assert.ok(starts[0].node.stopped);
});

test("Recovery measures the host buffer even when a simulated clip is longer", (t) => {
  const { mixer, starts, change } = output(t, "suspended");
  const snapshot = (time, looping) => JSON.stringify([2, [[3, "", 1, 1, looping, 0, time]]]);
  // The host gets one second of test thunder at 22.05 kHz, cached across frames.
  mixer.sync(snapshot(0, false), new Int16Array(22050));
  change("running");
  mixer.sync(snapshot(1.3, false));
  assert.equal(starts.length, 0);
  mixer.sync("[2,[]]");
  change("interrupted");
  mixer.sync(snapshot(0, true));
  change("running");
  mixer.sync(snapshot(3.625, true));
  assert.deepEqual(starts.map((voice) => voice.offset), [0.625]);
});
