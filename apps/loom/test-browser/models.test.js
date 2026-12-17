import assert from "node:assert/strict";
import test from "node:test";
import { decode, encode } from "fast-png";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";
import { triangleGLB } from "../test/model-fixture.js";
import { validateProject } from "../src/validate.js";

async function redPosition(canvas) {
  const { width, data, channels } = decode(await canvas.screenshot({ scale: "css" }));
  let x = 0,
    count = 0;
  for (let i = 0; i < data.length; i += channels)
    if (data[i] > 100 && data[i + 1] < 60 && data[i + 2] < 60) {
      x += (i / channels) % width;
      count++;
    }
  return count > 50 ? x / count : null;
}

test("import and persist a textured rigged GLB through GPUI, then play the published model", async (t) => {
  const { page, read, click, ready, origin, errors } = await setup(t);
  const texture = encode({
    width: 1,
    height: 1,
    channels: 4,
    depth: 8,
    data: new Uint8Array([255, 0, 0, 255]),
  });
  await page.locator('input[aria-label="Model file"]').setInputFiles({
    name: "rig.glb",
    mimeType: "model/gltf-binary",
    buffer: Buffer.from(triangleGLB(undefined, texture)),
  });
  await page.getByRole("button", { name: "Replace model" }).waitFor();
  const project = await read();
  validateProject(project, { publish: true });
  const look = project.actors[0].components.find((c) => c.component === "Look").visual;
  assert.equal(look.shape, "Model");
  const asset = project.plugin_resources[0].payload[look.path];
  assert.deepEqual(asset.texture.pixels, ["ff0000ff"]);
  assert.equal(asset.clips[0].name, "Slide");
  await click("Undo");
  assert.equal((await read()).plugin_resources, undefined);
  await click("Redo");
  await click("Save");
  await page.getByText("Saved to account").waitFor();
  await page.reload();
  await ready();
  assert.deepEqual(await read(), project);
  await page.locator("#back").click();
  await click("Publish");
  await page.getByRole("checkbox").check();
  await click("Publish now");
  const href = await page.getByRole("link", { name: "Share", exact: true }).getAttribute("href");
  await page.context().clearCookies();
  await page.goto(origin + href);
  await click("Play");
  const canvas = page.getByLabel("Playing project");
  const positions = [];
  for (let i = 0; i < 18; i++) {
    const x = await redPosition(canvas);
    if (x !== null) positions.push(x);
    if (Math.max(...positions) - Math.min(...positions) > 7) break;
    await page.waitForTimeout(80);
  }
  assert.deepEqual(errors, []);
  assert.ok(
    Math.max(...positions) - Math.min(...positions) > 7,
    "A textured mesh should move across the shared player's screen",
  );
});

async function setup(t) {
  const { origin, sessions, close } = await local();
  t.after(close);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args: [
      "--enable-unsafe-swiftshader",
      "--use-angle=swiftshader",
      ...(process.env.LOOM_3D_WEBGPU
        ? ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-vulkan=swiftshader"]
        : ["--disable-webgpu"]),
    ],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (e) => {
    if (e.type() === "error") errors.push(e.text().slice(0, 200));
  });
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const read = () => page.evaluate(() => JSON.parse(window.loomWorkspace.read()).project);
  const ready = () => page.frameLocator("#code-frame").locator("[data-editor=ready] canvas").waitFor();
  await page.goto(origin);
  await click("Create");
  await page.getByLabel("Title").fill("Rig import");
  await page.getByRole("combobox", { name: "Scene" }).selectOption("3d");
  await click("Create project");
  await ready();
  await click("Game");

  return { page, read, click, ready, origin, errors };
}

test("custom GLB can add ragdoll controls, save, recover and retain the rig", async (t) => {
  const { page, read, click, ready, errors } = await setup(t);
  const buffer = Buffer.from(
    triangleGLB((doc) => {
      doc.nodes[1].children = [2];
      doc.nodes.push({ name: "Tip", translation: [0, 0.8, 0] });
      doc.skins[0].joints.push(2);
    }),
  );
  await page
    .getByLabel("Model file")
    .setInputFiles({ name: "joint.glb", mimeType: "model/gltf-binary", buffer });
  await click("Animate from model");
  await page.getByLabel("Ragdoll physics").check();
  await click("Add R to fall and T to get up");
  const project = await read();
  validateProject(project, { publish: true });
  const actor = project.actors[0];
  assert.deepEqual(actor.components.find((c) => c.component === "Animation").animation.ragdoll.bones, [
    "Joint",
    "Tip",
  ]);
  assert.deepEqual(
    actor.strands.slice(-2).map((s) => s.instructions[1].kind.verb),
    ["go_limp", "get_up"],
  );
  await click("Save");
  await page.getByText("Saved to account").waitFor();
  await page.reload();
  await ready();
  assert.deepEqual(await read(), project);
  const result = await page.evaluate(async (project) => {
    const { default: init, Preview } = await import("/blockloom_web.js");
    const bytes = await fetch("/blockloom_web.bin");
    await init({
      module_or_path: await new Response(
        bytes.body.pipeThrough(new DecompressionStream("gzip")),
      ).arrayBuffer(),
    });
    const vm = new Preview(JSON.stringify(project));
    const step = (keys = []) => JSON.parse(vm.step(1 / 60, JSON.stringify(keys)))[0];
    step();
    step(["KeyR"]);
    const fall = step();
    for (let i = 0; i < 30; i++) step();
    step(["KeyT"]);
    const blend = step();
    for (let i = 0; i < 40; i++) step();
    const up = step();
    vm.free();
    return [fall.doll?.transforms.length, blend.doll?.blend, !!up.doll];
  }, project);
  assert.equal(result[0], 2);
  assert.ok(result[1] > 0 && result[1] < 1);
  assert.equal(result[2], false);
  assert.deepEqual(errors, []);
});
