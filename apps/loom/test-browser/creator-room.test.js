import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";
import { validateProject } from "../src/validate.js";

for (const count of [2, 3, 8])
  test("author, save and reload a " + count + "-player game", async (t) => {
    const { origin, sessions, close } = await local();
    t.after(close);
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
      args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-webgpu"],
    });
    t.after(() => browser.close());
    const errors = [];
    async function create(who) {
      const page = await browser.newPage({ viewport: { width: 1320, height: 820 }, colorScheme: "dark" });
      page.setDefaultTimeout(15000);
      page.on("pageerror", (e) => errors.push(e.message));
      await page.context().addCookies([{ url: origin, name: "session", value: sessions[who] }]);
      return page;
    }
    const host = await create("creator");
    const click = (page, name) => page.getByRole("button", { name, exact: true }).click();
    const read = () => host.evaluate(() => JSON.parse(window.loomWorkspace.read()).project);
    const ready = () => host.frameLocator("#code-frame").locator('[data-editor="ready"] canvas').waitFor();
    const capture = async (name) => {
      if (process.env.LOOM_ROOM_SHOTS)
        await host.screenshot({ path: process.env.LOOM_ROOM_SHOTS + "/" + name + ".png" });
    };
    await host.goto(origin);
    await click(host, "Create");
    await host.getByLabel("Title").fill("Square game");
    await host.getByLabel("Description").fill("Move the blue square together.");
    await click(host, "Create project");
    await ready();
    await click(host, "Multiplayer");
    await host.getByLabel("Enable multiplayer blocks").check();
    if (count > 2) {
      await host.getByLabel(/Maximum players/).selectOption(String(count));
    }
    await host.getByLabel(/Add movement blocks/).selectOption(String(count));
    await capture("settings");
    await click(host, "Apply");
    await host.locator("#multiplayer-settings").waitFor({ state: "hidden" });
    const authored = await read();
    assert.equal(authored.multiplayer.enabled, true);
    assert.equal(authored.multiplayer.max_guests, count - 1);
    validateProject(authored, { publish: true });
    const body = authored.actors[0].strands[0].instructions[1].kind.body;
    assert.equal(body.length, 4);
    for (const { kind } of body) {
      assert.equal(kind.condition.op, "PlayerKeyDown");
      assert.equal(kind.condition.args[0].value, count);
    }
    await click(host, "Undo");
    assert.equal((await read()).multiplayer, undefined);
    assert.equal((await read()).actors[0].strands.length, 0);
    await click(host, "Redo");
    assert.deepEqual(await read(), authored);
    await click(host, "Save");
    await host.getByText("Saved to account").waitFor();
    await host.reload();
    await ready();
    assert.deepEqual(await read(), authored);
    await click(host, "Multiplayer");
    assert.equal(await host.locator("#player-limit").inputValue(), String(count));
    await click(host, "Cancel");
    assert.deepEqual(errors, []);
  });
