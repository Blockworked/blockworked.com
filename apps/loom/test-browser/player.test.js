import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";

test("shared project plays in an opaque worker without access to viewer data", async (t) => {
  const site = await local();
  t.after(site.close);
  const hardware = process.env.LOOM_WEBGPU === "1";
  const headed = process.env.LOOM_HEADED === "1";
  const browser = await chromium.launch({
    headless: !headed,
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    ignoreDefaultArgs: ["--enable-unsafe-swiftshader"],
    args: hardware
      ? [
          "--enable-features=Vulkan",
          "--use-angle=vulkan",
          headed ? "--ozone-platform=wayland" : "--disable-vulkan-surface",
        ]
      : ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-webgpu"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const requests = [];
  page.on("request", (req) => requests.push(req.url()));
  const project = JSON.parse(
    readFileSync(new URL("../test/fixtures/starter.blockloom", import.meta.url)),
  );
  const text = "<b>Played safely</b>";
  project.actors[0].strands[0].instructions[1].kind = {
    type: "Say",
    text: { kind: "Text", value: text },
  };
  project.scenes[0].actors = structuredClone(project.actors);
  await page.goto(site.origin + "/");
  await page.evaluate(async (project) => {
    const { playShared } = await import("/player.js");
    document.cookie = "viewer=1";
    localStorage.setItem("sentinel", "viewer");
    const target = document.createElement("div");
    target.id = "shared-test";
    target.style.cssText = "width:640px;height:480px;position:fixed;inset:0";
    document.body.append(target);
    window.disposeShared = await playShared(target, project);
  }, project);
  const target = page.locator("#shared-test");
  const gpu = await target
    .getByLabel("Playing project", { exact: true })
    .evaluate((c) => c.getContext("webgpu")?.getConfiguration().format);
  if (hardware) {
    assert.equal(gpu, await page.evaluate(() => navigator.gpu.getPreferredCanvasFormat()));
    assert.equal(
      await page.evaluate(async () => (await navigator.gpu.requestAdapter()).info.isFallbackAdapter),
      false,
    );
  } else assert.equal(gpu, undefined);
  t.diagnostic(gpu ? "WebGPU " + gpu : "WebGL2");
  assert.equal(await target.locator("span").innerText(), text);
  assert.equal(await target.locator("b").count(), 0);
  assert.equal(await target.locator("iframe").getAttribute("sandbox"), "allow-scripts");
  const frame = page.frames().find((f) => f.url() === site.origin + "/player-frame");
  const probes = await frame.evaluate(async () => {
    function blocked(fn) {
      try {
        fn();
        return false;
      } catch {
        return true;
      }
    }
    return {
      origin: self.origin,
      parent: blocked(() => parent.document),
      cookie: blocked(() => document.cookie),
      storage: blocked(() => localStorage),
      network: await fetch("/api/session", { mode: "no-cors" }).then(
        () => false,
        () => true,
      ),
    };
  });
  assert.deepEqual(probes, { origin: "null", parent: true, cookie: true, storage: true, network: true });
  const worker = page.workers().find((w) => w.url().startsWith("blob:null/"));
  assert.ok(worker, "expected an opaque-origin dedicated worker");
  const vm = await worker.evaluate(async (url) => {
    let database;
    try {
      indexedDB.open("test");
      database = true;
    } catch {
      database = false;
    }
    return {
      origin: self.origin,
      database,
      network: await fetch(url, { mode: "no-cors" }).then(
        () => true,
        () => false,
      ),
    };
  }, site.origin + "/api/session");
  assert.deepEqual(vm, { origin: "null", database: false, network: false });
  assert.ok(requests.every((url) => !url.includes("Played")));
  const terminated = worker.waitForEvent("close", { timeout: 5000 });
  await page.evaluate(() => window.disposeShared());
  await terminated;
  assert.equal(await target.locator("canvas,iframe,.sound-controls,.sound-captions").count(), 0);
  assert.equal(await page.evaluate(() => localStorage.getItem("sentinel")), "viewer");
  const cancelled = await target.evaluate(async (el, project) => {
    const { playShared } = await import("/player.js");
    const controller = new AbortController();
    const result = playShared(el, project, controller.signal);
    controller.abort();
    return result.then(
      () => "unexpected",
      (e) => e.name,
    );
  }, project);
  assert.equal(cancelled, "AbortError");
  assert.equal(await target.locator("canvas,iframe,.sound-controls,.sound-captions").count(), 0);
  // Stop a real worker from replying. One missing frame must tear down the sandbox.
  await target.evaluate(async (el, project) => {
    const { playShared } = await import("/player.js");
    await playShared(el, project);
  }, project);
  const stalled = page.workers().find((w) => w.url().startsWith("blob:null/"));
  assert.ok(stalled);
  await stalled.evaluate(() => {
    MessagePort.prototype.postMessage = () => {};
  });
  await target.getByText(/Playback stopped/).waitFor({ timeout: 6000 });
  assert.equal(await target.locator("canvas,iframe,.sound-controls,.sound-captions").count(), 0);
  assert.deepEqual(errors, []);
});
