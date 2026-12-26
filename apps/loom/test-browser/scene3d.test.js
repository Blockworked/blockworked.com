import assert from "node:assert/strict";
import test from "node:test";
import { decode } from "fast-png";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";
import { validateProject } from "../src/validate.js";

async function blue(canvas) {
  const { width, height, data, channels } = decode(await canvas.screenshot({ scale: "css" }));
  let count = 0,
    x = 0,
    y = 0;
  for (let i = 0; i < data.length; i += channels) {
    const col = (i / channels) % width,
      row = Math.floor(i / channels / width);
    if (col < 5 || col >= width - 5 || row < 5 || row >= height - 5) continue;
    if (data[i + 2] < 170 || data[i + 2] - data[i] < 95 || data[i + 1] < 75) continue;
    x += (i / channels) % width;
    y += Math.floor(i / channels / width);
    count++;
  }
  return count > 80 ? { x: x / count, y: y / count, width, height } : null;
}
async function waitForBlue(canvas, check) {
  for (let i = 0; i < 30; i++) {
    const result = await blue(canvas);
    if (result && check(result)) return result;
    await canvas.page().waitForTimeout(100);
  }
  assert.fail("Expected the 3D player to move on screen");
}

test("create, edit, publish, and join a 3D project", async (t) => {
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
  const errors = [];
  async function page(who) {
    const p = await browser.newPage({ viewport: { width: 1350, height: 830 }, colorScheme: "dark" });
    p.setDefaultTimeout(20000);
    p.on("pageerror", (err) => errors.push(err.message));
    if (who) await p.context().addCookies([{ url: origin, name: "session", value: sessions[who] }]);
    return p;
  }
  const host = await page("creator");
  const click = (p, name) => p.getByRole("button", { name, exact: true }).click();
  const ready = () => host.frameLocator("#code-frame").locator("[data-editor=ready] canvas").waitFor();
  const read = () => host.evaluate(() => JSON.parse(window.loomWorkspace.read()).project);
  await host.goto(origin);
  await click(host, "Create");
  await host.getByLabel("Title").fill("Gravity lab");
  await host.getByRole("combobox", { name: "Scene" }).selectOption("3d");
  await click(host, "Create project");
  await ready();
  assert.equal((await read()).world.mode, "ThreeD");
  // The Add picker lives in the shared, canvas-rendered GPUI actor tree.
  const frame = host.frameLocator("#code-frame").locator("[data-editor=ready] canvas");
  await frame.click({ position: { x: 158, y: 24 } });
  await host.waitForTimeout(230);
  await frame.click({ position: { x: 161, y: 56 } });
  await host.waitForFunction(() => JSON.parse(window.loomWorkspace.read()).project.actors.length === 3);
  const extra = await read();
  assert.equal(extra.actors[2].components[1].visual.shape, "Cuboid");
  validateProject(extra, { publish: true });
  await click(host, "Undo");
  await click(host, "Game");
  const game = host.getByLabel("Game view", { exact: true });
  const field = (name) =>
    host.locator('.game-properties [aria-label="Actor and world"] [name="' + name + '"]');
  await host.getByText(process.env.LOOM_3D_WEBGPU ? "WebGPU" : "WebGL2", { exact: true }).waitFor();
  const start = await waitForBlue(game, () => true);
  const box = await game.boundingBox();
  // A free move from the center and a drag on the X arrow should both move right.
  for (const offset of [0, 48]) {
    const x = box.x + start.x + offset;
    await host.mouse.move(x, box.y + start.y);
    await host.mouse.down();
    await host.mouse.move(x + 55, box.y + start.y + 10, { steps: 4 });
    await host.mouse.up();
    assert.ok(Number(await field("x").inputValue()) > 0.3);
    assert.equal(Number(await field("z").inputValue()) === 0, offset !== 0);
    await click(host, "Undo");
    assert.equal(await field("x").inputValue(), "0");
  }
  await field("shape").selectOption("Capsule");
  await field("height").fill("1.25");
  await field("height").press("Enter");
  await field("shape").selectOption("Cuboid");
  for (const [key, value] of [
    ["z", "1"],
    ["ry", "30"],
    ["depth", "1.5"],
    ["illuminance", "9000"],
  ]) {
    await field(key).fill(value);
    await field(key).press("Enter");
  }
  await host.mouse.move(box.x + 85, box.y + 20);
  await host.mouse.down();
  await host.mouse.move(box.x + 113, box.y + 34, { steps: 3 });
  await host.mouse.up();
  await click(host, "Set camera");
  const edited = await read();
  assert.notEqual(edited.world.camera.position[0], 0);
  assert.deepEqual(edited.actors[0].components[0].placement.rotation, [0, 30, 0]);
  assert.equal(edited.actors[0].components[1].visual.size[2], 1.5);
  validateProject(edited, { publish: true });
  await click(host, "Play");
  await waitForBlue(game, ({ y, height }) => y > height * 0.4);
  await click(host, "Stop");
  await click(host, "Devices");
  await waitForBlue(host.getByLabel("Device preview", { exact: true }), () => true);
  await click(host, "Game");
  await click(host, "Multiplayer");
  await host.getByLabel("Allow online play").check();
  await host.getByLabel(/Add movement blocks/).selectOption("2");
  await click(host, "Apply");
  const authored = await read();
  const body = authored.actors[0].strands[0].instructions[1].kind.body;
  assert.equal(body[2].kind.body[0].kind.axis, "Z");
  await click(host, "Save");
  await host.getByText("Saved to account").waitFor();
  await host.reload();
  await ready();
  assert.deepEqual(await read(), authored);
  await host.locator("#back").click();
  await host.locator("article polygon").first().waitFor();
  await click(host, "Publish");
  await host.getByRole("checkbox").check();
  await click(host, "Publish now");
  const link = await host.getByRole("link", { name: "Share", exact: true }).getAttribute("href");
  const visitor = await page();
  await visitor.goto(origin + link);
  await click(visitor, "Play solo");
  assert.equal(await visitor.locator(".device-requirement").count(), 0);
  const playing = (p) => p.getByLabel("Playing project");
  await waitForBlue(playing(visitor), ({ y, height }) => y > height * 0.4);
  assert.equal(await visitor.locator('iframe[sandbox="allow-scripts"]').count(), 1);
  await visitor.close();
  await host.goto(origin + link);
  await click(host, "Play online");
  await host.getByText("Waiting for the other player", { exact: true }).waitFor();
  const guest = await page("other");
  await guest.goto(host.url());
  await click(guest, "Join room");
  await guest.getByText("You’re player 2", { exact: true }).waitFor();
  const initial = await waitForBlue(playing(guest), ({ y, height }) => y > height * 0.4);
  await playing(guest).focus();
  await guest.keyboard.down("ArrowRight");
  await waitForBlue(playing(guest), ({ x }) => x > initial.x + 20);
  await guest.keyboard.up("ArrowRight");
  await waitForBlue(playing(host), ({ x }) => x > initial.x + 20);
  await click(guest, "Leave room");
  await host.goto(origin + "/?tab=mine");
  await click(host, "Upload");
  const copy = structuredClone(authored);
  copy.name = "Picking";
  copy.actors[0].strands = [
    {
      id: "pick",
      x: 0,
      y: 0,
      instructions: [
        { id: "hit", kind: { type: "WhenClicked" } },
        { id: "response", kind: { type: "Say", text: { kind: "Text", value: "Picked" } } },
      ],
    },
  ];
  copy.scenes[0].actors = copy.actors;
  await host.locator("input[type=file]").setInputFiles({
    name: "picking.blockloom",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(copy)),
  });
  await host.waitForFunction(
    () => document.querySelector("dialog input:not([type=file])")?.value === "Picking",
  );
  await click(host.locator("dialog"), "Upload");
  await ready();
  await click(host, "Game");
  await click(host, "Play");
  const target = await waitForBlue(game, ({ y, height }) => y > height * 0.48);
  await game.click({ position: { x: target.x, y: target.y } });
  await host.getByText("Picked", { exact: true }).waitFor();
  await click(host, "Stop");
  assert.deepEqual(errors, []);
});
