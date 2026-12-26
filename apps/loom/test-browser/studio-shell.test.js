import assert from "node:assert/strict";
import test from "node:test";
import { addGpuiDefaults } from "../test/gpui-defaults.js";
import { launch } from "./studio-session.js";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const palette = (page) => page.getByRole("dialog", { name: "Search commands" });

async function find(page, query, command) {
  await page.keyboard.press("Control+k");
  const search = palette(page).getByRole("combobox");
  await search.fill(query);
  const selected = palette(page).getByRole("option", { selected: true });
  assert.equal(await selected.getAttribute("aria-label"), command);
  await search.press("Enter");
  await palette(page).waitFor({ state: "hidden" });
}

test("Add start block starts a script on the active actor and supports undo", async (t) => {
  const { page, origin, click, read, ready } = await launch(t);
  await page.goto(origin + "/studio");
  await ready();
  await click("Create menu");
  await click("Add ball");
  const before = await read();
  const actor = before.actors.at(-1);
  assert.deepEqual(actor.strands, []);
  // The empty canvas prompt is painted by GPUI between these two dividers.
  const left = await page.locator("#palette-divider").boundingBox();
  const right = await page.locator("#split-divider").boundingBox();
  const x = (left.x + left.width + right.x) / 2;
  await page.mouse.click(x, left.y + left.height * 0.3 + 98);
  await page.waitForFunction(() => JSON.parse(window.loomWorkspace.read()).project.actors.at(-1).strands.length);
  const after = await read();
  assert.equal(after.actors.at(-1).strands[0].instructions[0].kind.type, "WhenStarted");
  assert.deepEqual(after.actors.slice(0, -1), before.actors.slice(0, -1));
  await click("Undo");
  assert.deepEqual((await read()).actors, before.actors);
});

test("Create and Search commands edit the actual project and find hidden tools", async (t) => {
  const { page, origin, click, read, ready } = await launch(t);
  page.setDefaultTimeout(20000);
  await page.goto(origin + "/studio");
  await ready();
  const original = await read();
  for (const { world } of [original, ...original.scenes]) addGpuiDefaults(world);
  await click("Create menu");
  await click("Add ball");
  const edited = await read();
  assert.equal(edited.actors.length, original.actors.length + 1);
  assert.equal(edited.actors.at(-1).components.find((c) => c.component === "Look").visual.shape, "Circle");
  await click("Undo");
  assert.deepEqual(await read(), original);

  // Shortcuts must also work while GPUI owns the keyboard.
  const code = page.frameLocator("#code-frame").locator("[data-editor=ready] canvas").first();
  await code.click({ position: { x: 563, y: 380 } });
  await find(page, "vector", "New drawing");
  const drawing = page.getByRole("dialog", { name: "Drawing", exact: true });
  await drawing.waitFor();
  await page.keyboard.press("Control+k");
  assert.ok(await palette(page).isHidden());
  await button(drawing, "Close").click();
  await find(page, "mesh", "New model");
  const model = page.getByRole("dialog", { name: "Model builder" });
  await button(model, "Close").click();
  await click("Close assets");
  assert.deepEqual(await read(), original);
  await find(page, "edit physics", "Edit Physics");
  await page.waitForFunction(() => document.querySelector(".game-properties").scrollTop > 0);
  await find(page, "rotate actor", "Rotate actor");
  assert.equal(await page.locator("[data-mode-tool=rotate]").getAttribute("aria-pressed"), "true");

  await click("Create menu");
  await click("New 3D scene");
  assert.equal(await page.locator("#scenes").getByLabel("Scene type").inputValue(), "3d");
  await click("Create scene");
  await page.locator("#stage .game-status").getByText("WebGL2", { exact: true }).waitFor();
  assert.equal((await read()).world.mode, "ThreeD");
  await click("Create menu");
  await click("Add sphere");
  assert.equal(
    (await read()).actors.at(-1).components.find((c) => c.component === "Look").visual.shape,
    "Sphere",
  );
  await click("Undo");
  await click("Undo");
  assert.deepEqual(await read(), original);
});

test("Studio keeps panel sizes, restores the layout and shows playback messages", async (t) => {
  const { page, origin, click, read, ready } = await launch(t);
  page.setDefaultTimeout(20000);
  await page.goto(origin + "/studio");
  await ready();
  const original = await read();
  const handle = page.locator("#actor-divider");
  const start = (await handle.boundingBox()).x;
  await handle.press("ArrowRight");
  await click("Inspector");
  await click("Blocks");
  await page.reload();
  await ready();
  assert.equal((await handle.boundingBox()).x, start + 16);
  for (const label of ["Inspector", "Blocks"])
    assert.equal(await button(page, label).getAttribute("aria-pressed"), "false");
  await click("Reset layout");
  assert.equal((await handle.boundingBox()).x, start);
  for (const label of ["Inspector", "Blocks"])
    assert.equal(await button(page, label).getAttribute("aria-pressed"), "true");
  await click("Assets");
  await click("Run log");
  assert.ok(await page.locator(".asset-tray").isHidden());
  await click("Play");
  const log = page.getByRole("log");
  await log.getByText(/^Playing /).waitFor();
  assert.ok(await button(page, "Draw").isDisabled());
  await click("Pause");
  await click("Step");
  await click("Resume");
  await click("Stop");
  for (const message of ["Paused", "Resumed", "Stopped"]) await log.getByText(message).waitFor();
  await click("Clear");
  assert.equal(await log.textContent(), "");
  await click("Assets");
  assert.ok(await log.isHidden());
  await click("Close assets");
  assert.deepEqual(await read(), original);
});

test("On small screens every workspace stays reachable without panning the header", async (t) => {
  const { page, origin, click, ready, sessions } = await launch(t, { connectedAgents: true });
  page.setDefaultTimeout(20000);
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  await page.goto(origin + "/studio");
  await ready();
  await click("Create menu");
  await page.setViewportSize({ width: 390, height: 844 });
  const box = await page.locator("#commands").boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390);
  await page.keyboard.press("Escape");
  for (const width of [320, 390, 599, 600, 760, 821, 938, 1100, 1241, 1440]) {
    await page.setViewportSize({ width, height: 820 });
    assert.ok(await button(page, "Save to account").isVisible(), "Save must be visible at " + width);
    assert.ok((await page.locator("#title").boundingBox()).width >= 60, "Project title at " + width);
    assert.ok(
      await page.evaluate(() =>
        ["studio-header", "workspace-tabs", "tray-tabs"].every((id) => {
          const row = document.getElementById(id);
          return row.scrollWidth <= row.clientWidth;
        }),
      ),
      "Toolbar overflow at " + width,
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  for (const label of ["Actors", "Inspector", "Blocks"]) {
    await click(label);
    assert.equal(await button(page, label).getAttribute("aria-pressed"), "true");
  }
  await click("Appearance");
  await page.locator(".game-properties").waitFor();
  await click("Manage scenes");
  await page.locator("#scenes").getByText("Cancel").click();
  await page.keyboard.press("Alt+3");
  await page.locator('#interface-tab[aria-pressed="true"]').waitFor();
  await page.keyboard.press("Alt+2");
  await page.locator('#game-tab[aria-pressed="true"]').waitFor();
  await find(page, "multiplayer", "Multiplayer");
  await click("Cancel");
  await click("Search commands");
  const search = palette(page).getByRole("combobox");
  await search.fill("new");
  await search.press("ArrowDown");
  assert.equal(
    await palette(page).getByRole("option", { selected: true }).getAttribute("aria-label"),
    "New model",
  );
  await search.press("Escape");
});
