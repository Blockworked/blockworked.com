import assert from "node:assert/strict";
import test from "node:test";
import { decode } from "fast-png";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";
import { validateProject } from "../src/validate.js";

// Select the starter blue (#4c97ff), excluding the focused canvas outline (#1597ff).
async function playerX(canvas) {
  const { data, channels, width } = decode(await canvas.screenshot({ scale: "css" }));
  let count = 0,
    x = 0;
  for (let i = 0; i < data.length; i += channels) {
    if (data[i] < 60 || data[i] > 95 || data[i + 1] < 120 || data[i + 2] < 220) continue;
    x += (i / channels) % width;
    count++;
  }
  return count > 80 ? x / count - width / 2 : null;
}
async function movedRight(canvas) {
  for (let i = 0; i < 20; i++) {
    const x = await playerX(canvas);
    if (x > 10) return x;
    await canvas.page().waitForTimeout(70);
  }
  assert.fail("Guest did not move the starter actor");
}

for (const count of [2, 3, 8])
  test("author, test, publish and play a " + count + "-player game", async (t) => {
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
    await host.getByLabel("Allow online play").check();
    if (count > 2) {
      await host.getByLabel(/Maximum players/).selectOption(String(count));
      await host.getByLabel("Test in Game View").selectOption(String(count));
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
    await host.getByLabel("Test in Game View").selectOption(String(count));
    await click(host, "Apply");
    await click(host, "Code");
    await host.waitForTimeout(350);
    await capture("blocks");
    await click(host, "Play");
    const game = host.getByLabel("Game view", { exact: true });
    await game.focus();
    await host.keyboard.down("d");
    const previewX = await movedRight(game);
    await host.keyboard.up("d");
    t.diagnostic("Studio guest moved " + previewX.toFixed(1) + " px");
    await click(host, "Stop");
    await host.locator("#back").click();
    await click(host, "Publish");
    await host.getByRole("checkbox").check();
    await click(host, "Publish now");
    const link = await host.getByRole("link", { name: "Share", exact: true }).getAttribute("href");
    await host.goto(origin + link);
    await host.getByText("Move the blue square together.").waitFor();
    await click(host, "Play online");
    await host
      .getByText(count === 2 ? "Waiting for the other player" : "Waiting for players", { exact: true })
      .waitFor();
    // The public game follows updates. A room pins the version its host opened.
    const gameId = new URL(link, origin).searchParams.get("game");
    assert.ok(gameId);
    const release = await (await fetch(origin + "/api/games/" + gameId)).json();
    assert.ok(release.id);
    assert.ok(host.url().startsWith(origin + "/?share=" + release.id + "#room="));
    const guests = [];
    for (let player = 2; player <= count; player++) {
      await host.getByRole("button", { name: "Copy invite link" }).waitFor();
      const guest = await create(["other", "reviewer", "four", "five", "six", "seven", "eight"][player - 2]);
      await guest.goto(host.url());
      await click(guest, "Join room");
      await guest.getByText("You’re player " + player, { exact: true }).waitFor();
      guests.push(guest);
    }
    const guest = guests.at(-1);
    await host.getByText("You’re player 1", { exact: true }).waitFor();
    assert.equal(await host.locator('iframe[sandbox="allow-scripts"]').count(), 1);
    assert.equal(await guest.locator("iframe").count(), 0);
    const screen = (page) => page.getByLabel("Playing project");
    await screen(guest).focus();
    await guest.keyboard.down("ArrowRight");
    await movedRight(screen(guest));
    await guest.keyboard.up("ArrowRight");
    let hostX, positions;
    for (let i = 0; i < 12; i++) {
      await guest.waitForTimeout(120);
      positions = await Promise.all([host, ...guests].map((page) => playerX(screen(page))));
      hostX = positions[0];
      if (hostX > 10 && positions.every((x) => Math.abs(x - hostX) < 1)) break;
    }
    assert.ok(
      hostX > 10 && positions.every((x) => Math.abs(x - hostX) < 1),
      "All screens should settle on the same position: " + positions,
    );
    t.diagnostic("Published game moved " + hostX.toFixed(1) + " px on all " + count + " screens");
    await capture("online");
    await click(guest, "Leave room");
    if (count > 2) {
      await host.locator(".online-person").last().filter({ hasText: "Waiting…" }).waitFor();
      await host.getByText("You’re player 1", { exact: true }).waitFor();
      await click(host, "End room");
      await guests[0].getByText("This room has ended.", { exact: true }).waitFor();
    } else await host.getByText("This room has ended.", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  });
