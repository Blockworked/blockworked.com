import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { decode } from "fast-png";
import { local } from "../scripts/local.js";
import { start3D, primitive } from "../public/scene.js";
import { defaults } from "../public/surface-defaults.js";
import starter from "../src/starter.json" with { type: "json" };
import { validateProject } from "../src/validate.js";

function mirror() {
  const project = start3D(structuredClone(starter));
  project.name = "Mirror";
  project.scenes[0].actors = project.actors;
  const [cube, plane] = project.actors;
  const part = (a, key) => a.components.find((c) => c.component === key);
  for (const actor of project.actors) {
    actor.components = actor.components.filter((c) => c.component !== "Body");
    actor.strands = [];
    actor.components.push(structuredClone(defaults.Material));
  }
  project.world.camera = { position: [0, 4, 6], look_at: [0, 0, 0], zoom: 1 };
  part(cube, "Place").placement.position = [0, 4, -6];
  part(cube, "Look").visual = primitive("Cuboid", "#FF0000");
  part(cube, "Look").visual.size = [2, 2, 2];
  Object.assign(part(cube, "Material").material, { emissive: "#FF0000", emissive_energy: 1 });
  part(plane, "Look").visual.color = "#EEEEEE";
  Object.assign(part(plane, "Material").material, { metallic: 1, roughness: 0.04 });
  validateProject(project, { publish: true });
  return project;
}

async function reflected(canvas) {
  const { data, width, height, channels } = decode(await canvas.screenshot());
  const offset = (Math.floor(height / 2) * width + Math.floor(width / 2)) * channels;
  return data[offset] > 170 && data[offset + 1] < 64;
}

test("WebGPU reflects a cube outside the view and reports requirements on the published page", async (t) => {
  const { origin, sessions, close } = await local();
  t.after(close);
  const gpu = !!process.env.LOOM_3D_WEBGPU;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args: [
      "--enable-unsafe-swiftshader",
      "--use-angle=swiftshader",
      ...(gpu
        ? ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-vulkan=swiftshader"]
        : ["--disable-webgpu"]),
    ],
  });
  t.after(() => browser.close());
  const errors = [];
  async function open() {
    const page = await browser.newPage({ viewport: { width: 1160, height: 760 } });
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text().slice(0, 300));
    });
    return page;
  }
  const p = await open();
  await p.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  const click = (name, page = p) => page.getByRole("button", { name, exact: true }).click();
  await p.goto(origin + "/?tab=mine");
  await click("Upload");
  await p
    .locator("input[type=file]")
    .setInputFiles({
      name: "mirror.blockloom",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(mirror())),
    });
  await p.waitForFunction(() => document.querySelector("dialog input:not([type=file])")?.value === "Mirror");
  await click("Upload", p.locator("dialog"));
  await p.frameLocator("#code-frame").locator("[data-editor=ready] canvas").waitFor();
  await click("Game");
  const field = p.locator('[name="lighting.ray_tracing.enabled"]');
  await field.check();
  await p.locator('[name="lighting.ray_tracing.samples"]').fill("2");
  await p.locator('[name="lighting.ray_tracing.samples"]').press("Enter");
  await click("Save");
  await p.getByText("Saved to account").waitFor();
  await p.locator("#back").click();
  await click("Publish");
  await p.getByRole("checkbox").check();
  await click("Publish now");
  const url = await p.getByRole("link", { name: "Share", exact: true }).getAttribute("href");
  const guest = await open();
  await guest.goto(origin + url);
  const tracing = guest.getByRole("checkbox", { name: "Ray tracing" });
  await guest
    .locator(".device-requirement span")
    .filter({ hasText: gpu ? /detected|available/ : /requires WebGPU/ })
    .waitFor();
  if (gpu) await tracing.check();
  else assert.ok(await tracing.isDisabled());
  const game = guest.getByLabel("Playing project");
  await click("Play", guest);
  await guest.getByRole("button", { name: "Stop" }).waitFor();
  assert.equal(await reflected(game), gpu);
  await click("Stop", guest);
  if (gpu) {
    await tracing.uncheck();
    await click("Play", guest);
    await guest.getByRole("button", { name: "Stop" }).waitFor();
    assert.equal(await reflected(game), false);
  }
  assert.deepEqual(errors, []);
});
