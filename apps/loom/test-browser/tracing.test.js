import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { decode, encode } from "fast-png";
import { triangleGLB } from "../test/model-fixture.js";
import { library } from "../public/model-data.js";
import { applyModel } from "../public/models.js";
import { local } from "../scripts/local.js";
import { start3D, primitive } from "../public/scene.js";
import { defaults } from "../public/surface-defaults.js";
import starter from "../src/starter.json" with { type: "json" };
import { validateProject } from "../src/validate.js";

const part = (a, key) => a.components.find((c) => c.component === key);

function mirror() {
  const project = start3D(structuredClone(starter));
  project.name = "Mirror";
  project.scenes[0].actors = project.actors;
  const [cube, plane] = project.actors;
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
  await p.locator('[name="lighting.ray_tracing.denoiser"]').selectOption("Filter");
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
  if (gpu) {
    await click("Stop", guest);
    await checkLighting(guest);
  }
  assert.deepEqual(errors, []);
});

// Exercise the shipped renderer directly so both passes see the same geometry,
// camera and pixel grid, independent of the size of the project player.
async function checkLighting(page) {
  await page.evaluate(async () => {
    const { createScene } = await import("/renderer3d.js");
    const canvas = document.createElement("canvas");
    document.body.replaceChildren(canvas);
    canvas.style.cssText = "width:288px;height:162px;display:block";
    const scene = await createScene(canvas);
    const copy = document.createElement("canvas");
    copy.width = 288;
    copy.height = 162;
    const ctx = copy.getContext("2d");
    window.measureLight = (project) => {
      scene.draw(project, {});
      ctx.drawImage(canvas, 0, 0, copy.width, copy.height);
      const { data, width } = ctx.getImageData(0, 0, copy.width, copy.height);
      function read(x, y) {
        const offset = (y * width + x) * 4;
        return [...data.slice(offset, offset + 3)];
      }
      let energy = 0,
        variation = 0;
      // The floor below the floating emitter receives only bounced light.
      for (let y = 85; y < 140; y++) {
        for (let x = 65; x < 223; x++) {
          const i = (y * width + x) * 4;
          energy += (data[i] / 255) ** 2.2;
          variation += Math.abs(data[i] - data[i + 4]);
        }
      }
      return { energy, variation, pixel: read(144, 81), left: read(137, 76), right: read(150, 76) };
    };
    window.destroyLightingScene = () => scene.destroy();
  });
  const project = mirror();
  const { world, actors } = project;
  const [cube, plane] = actors;
  const rt = world.lighting.ray_tracing;
  world.background = "#000000";
  Object.assign(world.lighting, { illuminance: 0, ambient_brightness: 0 });
  Object.assign(rt, { enabled: true, bounces: 1, samples: 2, denoiser: "None" });
  part(cube, "Place").placement.position = [0, 2, 0];
  Object.assign(part(plane, "Material").material, { metallic: 0, roughness: 1 });
  const measure = () => page.evaluate((p) => window.measureLight(p), project);
  const raw = await measure();
  rt.denoiser = "Auto";
  const filtered = await measure();
  assert.ok(raw.energy > 50 && Math.abs(filtered.energy / raw.energy - 1) < 0.15);
  assert.ok(filtered.variation < raw.variation * 0.6);

  part(cube, "Place").placement.position = [0, 4, -6];
  part(cube, "Material").material.emissive_energy = 0;
  part(cube, "Look").visual.color = "#FFFFFF";
  Object.assign(part(plane, "Material").material, { metallic: 1, roughness: 0.04 });
  const lamp = structuredClone(cube);
  lamp.id = "lamp";
  part(lamp, "Render").visible = false;
  part(lamp, "Place").placement.position = [0, 3, -3];
  lamp.components.push(structuredClone(defaults.Light));
  const light = part(lamp, "Light").light;
  light.color = "#00FF00";
  actors.push(lamp);
  for (const kind of ["Point", "Spot"]) {
    light.kind = kind;
    const { pixel } = await measure();
    assert.ok(pixel[0] < 20 && pixel[1] > 150 && pixel[2] < 20);
  }
  part(lamp, "Place").placement.rotation = [0, 90, 0];
  assert.ok((await measure()).pixel[1] < 20);
  // A blocker between the point light and the reflected cube should only
  // occlude the lamp when its shadow switch is enabled.
  light.kind = "Point";
  part(lamp, "Place").placement.position = [2, 3, -3];
  const blocker = structuredClone(cube);
  blocker.id = "blocker";
  part(blocker, "Look").visual.size = [0.5, 0.5, 0.5];
  part(blocker, "Place").placement.position = [1, 3, -4];
  actors.push(blocker);
  assert.ok((await measure()).pixel[1] > 120);
  light.shadows = true;
  assert.ok((await measure()).pixel[1] < 20);
  actors.pop();

  // The reflected triangle is outside the camera view. Only its imported
  // texture distinguishes the red side from the blue side.
  actors.pop();
  world.lighting.ambient_brightness = 175;
  const png = encode({
    width: 2,
    height: 1,
    channels: 4,
    depth: 8,
    data: Uint8Array.of(255, 0, 0, 255, 0, 0, 255, 255),
  });
  const glb = triangleGLB((doc) => {
    doc.animations = [];
    doc.materials[0].pbrMetallicRoughness.baseColorFactor = [1, 1, 1, 1];
  }, png);
  const asset = await page.evaluate(async (bytes) => {
    const { importGeometry } = await import("/renderer3d.js");
    return importGeometry("sign.glb", Uint8Array.from(bytes).buffer);
  }, [...new Uint8Array(glb)]);
  applyModel({ project, selected_actor: cube.id }, asset);
  const { left, right } = await measure();
  assert.ok(left[0] > 150 && left[2] < 85, left.join());
  assert.ok(right[2] > 150 && right[0] < 85, right.join());
  world.post.bloom_enabled = true;
  Object.assign(world.fog.height, { enabled: true, day_color: "#000000", distance: 0.1 });
  assert.ok((await measure()).left[0] < 20);
  world.fog.height.enabled = false;
  rt.samples = 1;
  assert.ok((await measure()).left[0] > 150);
  rt.enabled = false;
  assert.ok((await measure()).left[0] < 20);
  // The off-screen wall changes its reflected color with the animation and
  // lets the ray through the transparent cell on the last frame.
  const tileset = "image-" + "9".repeat(32);
  library(project, true)[tileset] = {
    name: "Lights",
    width: 3,
    height: 1,
    pixels: ["00ff00ff0000ffffff000000"],
  };
  part(cube, "Look").visual = {
    shape: "Tilemap",
    tilemap: {
      tileset,
      width: 1,
      height: 1,
      tile_size: [4, 4],
      sheet_columns: 3,
      sheet_rows: 1,
      tiles: [0],
      solid: false,
      passable: [],
      autotiles: [],
      regions: [],
      animations: [{ tile: 0, frames: [0, 1, 2], fps: 1 }],
    },
  };
  validateProject(project, { publish: true });
  rt.enabled = true;
  const green = (await measure()).pixel;
  assert.ok(green[1] > 150 && green[2] < 20, green.join());
  cube.tileTime = 1;
  const blue = (await measure()).pixel;
  assert.ok(blue[2] > 150 && blue[1] < 20, blue.join());
  cube.tileTime = 2;
  const background = (await measure()).pixel;
  assert.ok(
    background.every((n) => n < 20),
    background.join(),
  );
  await page.evaluate(() => window.destroyLightingScene());
}
