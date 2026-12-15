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

test("attach a character controller, edit movement blocks and reload an account draft", async (t) => {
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
  await click(host, "Game");
  const panel = host.getByRole("group", { name: "Character controller", exact: true });
  const attach = panel.getByLabel("Character controller", { exact: true });
  await attach.check();
  const player = async () => (await read()).actors[0];
  const spec = async () =>
    (await player()).components.find((c) => c.component === "CharacterController")?.controller;
  assert.equal((await spec()).radius, 0.5);
  assert.ok(!(await player()).components.some((c) => c.component === "Body"));
  const radius = panel.getByLabel("Radius");
  await radius.fill("0.4");
  await radius.press("Enter");
  await panel.getByLabel("Detect collisions").uncheck();
  assert.equal((await spec()).detect_collisions, false);
  await click(host, "Undo");
  assert.equal((await spec()).detect_collisions, true);
  assert.equal((await spec()).radius, 0.4);
  const motorPanel = host.getByRole("group", { name: "Character motor", exact: true });
  const motor = motorPanel.getByLabel("Character motor", { exact: true });
  await motor.check();
  const jump = motorPanel.getByLabel("Jump height");
  await jump.fill("1.75");
  await jump.press("Enter");
  const setup = await read();
  assert.equal(
    setup.actors[0].components.find((c) => c.component === "CharacterMotor").motor.jump_height,
    1.75,
  );
  validateProject(setup, { publish: true });
  await click(host, "Save");
  await host.getByText("Saved to account").waitFor();
  await host.reload();
  await ready();
  assert.deepEqual(await read(), setup);
  const game = host.getByLabel("Game view", { exact: true });
  await click(host, "Play");
  const floor = await waitForBlue(game, ({ y, height }) => y > height * 0.44);
  await game.focus();
  await host.keyboard.down("Space");
  await waitForBlue(game, ({ y }) => y < floor.y - 25);
  await host.keyboard.up("Space");
  await click(host, "Stop");
  assert.deepEqual(await read(), setup);
  await motor.uncheck();
  await click(host, "Add arrow key blocks");
  const project = await read();
  assert.equal(project.actors[0].strands.at(-1).instructions[1].kind.body[0].kind.type, "ControllerMove");
  validateProject(project, { publish: true });
  await click(host, "Save");
  await host.getByText("Saved to account").waitFor();
  await host.reload();
  await ready();
  assert.deepEqual(await read(), project);
  await click(host, "Play");

  const start = await waitForBlue(game, ({ y, height }) => y > height * 0.44);
  await game.focus();
  await host.keyboard.down("ArrowRight");
  await waitForBlue(game, ({ x }) => x > start.x + 18);
  await host.keyboard.up("ArrowRight");
  await click(host, "Stop");
  assert.deepEqual(await read(), project);
  await attach.uncheck();
  assert.equal(await spec(), undefined);
  await click(host, "Undo");
  assert.deepEqual(await read(), project);
  assert.deepEqual(errors, []);
});
