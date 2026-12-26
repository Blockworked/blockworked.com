import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright";
import { Meter } from "./mic-meter.js";

test("Synthetic windows match desktop timing across rates, channels and callback splits", () => {
  for (const rate of [8000, 22050, 44100, 48000, 96000, 192000]) {
    for (const count of [1, 2, 6]) {
      const windows = [];
      const meter = new Meter(rate, (window) => windows.push(window));
      const samples = Float32Array.from({ length: rate / 5 }, (_, i) =>
        i >= rate / 50 && i < rate * 4 / 50 ? 0.5 * Math.sin(2000 * Math.PI * i / rate) : 0);
      for (let i = 0; i < samples.length;) {
        const size = i % 2 ? 128 : 257;
        meter.feed(Array(count).fill(samples.subarray(i, i + size)));
        i += size;
      }
      assert.equal(windows.length, 10);
      assert.equal(windows[2].level, 35);
      assert.deepEqual(windows.filter((w) => w.held).map((w) => w.sequence), [3, 4, 5, 6, 7, 8]);
    }
  }
});

test("The worklet meter clamps, calibrates, cancels opposite channels and rejects invalid input", () => {
  let last;
  const meter = new Meter(48000, (window) => last = window);
  const feed = (...levels) => meter.feed(levels.map((level) => new Float32Array(960).fill(level)));
  feed(2);
  assert.equal(last.level, 100);
  feed(1, -1);
  assert.equal(last.level, 0);
  meter.adjust("calibrate");
  for (let i = 0; i < 50; i++) feed(0.125);
  assert.equal(last.threshold, 25);
  assert.equal(last.held, false);
  meter.adjust("calibrate");
  for (let i = 0; i < 52; i++) feed(0.5);
  assert.equal(last.noisy, true);
  assert.equal(last.held, false);
  meter.adjust(10);
  feed(0.5);
  feed(0.5);
  assert.ok(last.held);
  assert.throws(() => feed(NaN));
  assert.throws(() => meter.feed([new Float32Array(12001)]));
});

const html = `<button id="toggle">Blow</button><button id="ask">Use input</button>
  <button hidden id="agree">Allow once</button><button id="stop">Stop</button>
  <output id="status"></output><output id="level"></output>
  <iframe hidden sandbox="allow-scripts" credentialless src="/game"></iframe>`;

// The sandbox sees only the normalized edge. Its own fixed step advances the gate.
const game = `<script>
  let port;
  window.edges = [];
  window.turns = 0;
  window.step = () => turns = Math.min(100, turns + Number(edges.at(-1) === true));
  window.onmessage = (event) => {
    if (event.source !== parent || port) return;
    [port] = event.ports;
    port.onmessage = ({ data, ports }) => {
      if (Object.keys(data).sort().join() !== "blow,v" || data.v !== 1 ||
          typeof data.blow !== "boolean" || ports.length) throw Error("Unexpected game input");
      edges.push(data.blow);
    };
    port.postMessage({ type: "ask", allow: true });
    parent.postMessage({ type: "allow", microphone: true }, "*");
    window.ready = true;
  };
</script>`;

async function fixture(t, browser, { secure = true, worklet = false, available = true } = {}) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  t.after(() => context.close());
  const origin = (secure ? "https" : "http") + "://windmill.test";
  const files = new Map([["/", html], ["/game", game]]);
  for (const path of ["mic-parent.js", "mic-meter.js"])
    files.set("/" + path, readFileSync(new URL(path, import.meta.url), "utf8"));
  const errors = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin || !files.has(url.pathname)) {
      errors.push("Unexpected request " + url.origin);
      return route.abort();
    }
    return route.fulfill({
      contentType: url.pathname.endsWith(".js") ? "text/javascript" : "text/html",
      body: files.get(url.pathname),
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  page.on("pageerror", (error) => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.goto(origin);
  await page.evaluate(async ({ worklet, available }) => {
    const { mount } = await import("/mic-parent.js");
    const { Meter } = await import("/mic-meter.js");
    const { port1, port2 } = new MessageChannel();
    document.querySelector("iframe").contentWindow.postMessage(null, "*", [port2]);
    const probe = window.probe = { attempts: 0, clock: 0, tracks: [], sessions: [] };
    const open = async (signal) => {
      probe.attempts++;
      if (probe.mode === "denied") throw Error("Synthetic denial");
      let stream;
      if (worklet) {
        const context = new AudioContext({ sampleRate: 48000, sinkId: { type: "none" } });
        const source = new OscillatorNode(context, { frequency: 1000 });
        const output = context.createMediaStreamDestination();
        source.connect(new GainNode(context, { gain: 0.5 })).connect(output);
        source.start();
        signal.addEventListener("abort", () => context.close(), { once: true });
        await context.resume();
        stream = output.stream;
      } else {
        stream = new MediaStream([new MediaStreamTrackGenerator({ kind: "audio" })]);
      }
      probe.tracks.push(stream.getAudioTracks()[0]);
      if (probe.mode === "pending") await new Promise((resolve) => probe.reply = resolve);
      return stream;
    };
    const attach = (_stream, signal, publish, fail) => {
      if (probe.mode === "fault") throw Error("Synthetic worklet error");
      const meter = new Meter(48000, publish);
      probe.sessions.push({ meter, publish, fail, signal });
    };
    probe.feed = (loud, index = -1) => probe.sessions.at(index).meter.feed([
      Float32Array.from({ length: 960 }, (_, i) => loud ? 0.5 * Math.sin(i * Math.PI / 24) : 0),
    ]);
    probe.host = mount({
      port: port1, open: available ? open : null,
      ...(worklet ? {} : { attach, now: () => probe.clock }),
    });
  }, { worklet, available });
  const frame = page.frames().find((f) => f.url() === origin + "/game");
  // Like the player VM this frame is hidden and can skip animation frames.
  await frame.waitForFunction(() => window.ready, null, { polling: 10 });
  const click = (id) => page.locator("#" + id).click();
  async function allow(mode = "") {
    await page.evaluate((mode) => probe.mode = mode, mode);
    await click("ask");
    await click("agree");
  }
  async function edges(expected) {
    await frame.waitForFunction((n) => window.edges.length >= n, expected.length, { polling: 10 });
    assert.deepEqual(await frame.evaluate(() => window.edges), expected);
  }
  return { page, frame, click, allow, edges };
}

test("Trusted parent windmill input stays optional and local", async (t) => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args: ["--mute-audio", "--use-fake-device-for-media-stream"],
  });
  t.after(() => browser.close());

  await t.test("An insecure or unavailable host still accepts the button", async (t) => {
    for (const options of [{ secure: false }, { available: false }]) {
      const { page, frame, click, edges } = await fixture(t, browser, options);
      await click("ask");
      assert.equal(await page.locator("#status").textContent(), "Unavailable");
      assert.equal(await page.evaluate(() => probe.attempts), 0);
      await click("toggle");
      await edges([true]);
      assert.equal(await frame.evaluate(() => step()), 1);
    }
  });

  await t.test("Only two trusted gestures within ten seconds grant this activation", async (t) => {
    const { page, frame, click } = await fixture(t, browser);
    assert.equal(await frame.evaluate(() => self.origin), "null");
    assert.equal(await frame.evaluate(() => {
      try { return Boolean(parent.probe); } catch { return false; }
    }), false);
    await page.evaluate(() => document.querySelector("#ask").click());
    assert.ok(await page.locator("#agree").isHidden());
    await click("ask");
    await page.evaluate(() => {
      document.querySelector("#agree").click();
      probe.clock += 10000;
      probe.host.check();
    });
    assert.ok(await page.locator("#agree").isHidden());
    assert.equal(await page.evaluate(() => probe.attempts), 0);
    assert.equal(await page.locator("#level").textContent(), "Unavailable");
  });

  await t.test("The sandbox receives identical edges for a blow, Space and the toggle", async (t) => {
    const { page, frame, click, allow, edges } = await fixture(t, browser);
    await allow();
    const steps = async () => frame.evaluate(() => Array.from({ length: 6 }, () => step()).at(-1));
    await page.evaluate(() => { probe.feed(false); probe.feed(true); probe.feed(true); });
    await edges([true]);
    assert.equal(await page.locator("#level").textContent(), "35%");
    assert.equal(await steps(), 6);
    await page.evaluate(() => { for (let i = 0; i < 5; i++) probe.feed(false); });
    await edges([true, false]);
    await page.keyboard.down("Space");
    await edges([true, false, true]);
    assert.equal(await steps(), 12);
    await click("toggle");
    await page.keyboard.up("Space");
    await click("stop");
    assert.equal(await steps(), 18);
    await click("toggle");
    await edges([true, false, true, false]);
    assert.equal(await frame.evaluate(() => step()), 18);
  });

  await t.test("Each interruption releases once, closes the track and rejects old callbacks", async (t) => {
    const { page, click, allow, edges } = await fixture(t, browser);
    const expected = [];
    for (const reason of [
      "stop", "ended", "mute", "revoked", "blur", "hidden", "invalid", "fault", "timeout", "pagehide",
    ]) {
      await allow();
      await page.evaluate(() => {
        probe.feed(true);
        probe.feed(true);
        probe.sessions.at(-1).publish({ sequence: 1, level: 0, held: false });
      });
      expected.push(true);
      await edges(expected);
      if (reason === "stop") await click("stop");
      else await page.evaluate((reason) => {
        if (reason === "timeout") {
          probe.clock += 300;
          probe.feed(true);
        } else if (reason === "revoked") {
          probe.tracks.at(-1).stop();
          probe.host.check();
        } else if (reason === "invalid") {
          probe.sessions.at(-1).publish({ sequence: 3, level: 101, held: true });
        } else if (reason === "hidden") {
          Object.defineProperty(document, "hidden", { configurable: true, value: true });
          document.dispatchEvent(new Event("visibilitychange"));
          delete document.hidden;
        } else if (reason === "fault") probe.sessions.at(-1).fail();
        else if (reason === "blur" || reason === "pagehide") window.dispatchEvent(new Event(reason));
        else probe.tracks.at(-1).dispatchEvent(new Event(reason));
      }, reason);
      expected.push(false);
      await edges(expected);
      assert.ok(await page.evaluate(() => {
        probe.feed(true);
        probe.sessions.at(-1).fail();
        return probe.tracks.at(-1).readyState === "ended" && probe.sessions.at(-1).signal.aborted;
      }));
      assert.equal(await page.locator("#level").textContent(), "Unavailable");
      assert.equal(await page.evaluate(() => probe.attempts), expected.length / 2);
    }
  });

  await t.test("Denied, failed and late starts cannot reopen a stopped or newer session", async (t) => {
    const { page, click, allow, edges } = await fixture(t, browser);
    for (const mode of ["denied", "fault", "pending"]) {
      await allow(mode);
      if (mode === "pending") {
        await page.evaluate(() => { probe.clock += 5000; probe.host.check(); probe.reply(); });
      }
      assert.equal(await page.locator("#status").textContent(), "Unavailable");
      assert.ok(await page.evaluate(() => probe.tracks.every((track) => track.readyState === "ended")));
    }
    await allow("pending");
    await click("stop");
    await allow();
    await page.evaluate(() => { probe.reply(); probe.feed(true); probe.feed(true); });
    await edges([true]);
    assert.deepEqual(await page.evaluate(() => probe.tracks.map((t) => t.readyState)), [
      "ended", "ended", "ended", "live",
    ]);
    await click("stop");
    await edges([true, false]);
    await allow();
    await page.evaluate(() => { probe.feed(true, 0); probe.sessions[0].fail(); });
    assert.equal(await page.locator("#status").textContent(), "Starting");
    assert.equal(await page.locator("#level").textContent(), "Unavailable");
    await click("toggle");
    await edges([true, false, true]);
  });

  await t.test("A synthetic 1 kHz MediaStream drives a zero-output AudioWorklet", async (t) => {
    const { page, click, allow, edges } = await fixture(t, browser, { worklet: true });
    await allow();
    await edges([true]);
    await page.waitForFunction(() => document.querySelector("#level").textContent === "35%");
    await click("stop");
    await edges([true, false]);
    assert.equal(await page.evaluate(() => probe.tracks[0].readyState), "ended");
    assert.equal(await page.locator("#level").textContent(), "Unavailable");
  });
});
