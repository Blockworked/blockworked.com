import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";

test("two signed-in browsers play, reconnect, swap sides and leave a private match", async (t) => {
  const { origin, sessions, close } = await local();
  t.after(close);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-webgpu"],
  });
  t.after(() => browser.close());
  const errors = [];
  const create = async (who) => {
    const page = await browser.newPage({ viewport: { width: 1100, height: 760 }, colorScheme: "dark" });
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") t.diagnostic(msg.text().replace(/rooms\/[a-z0-9-]+/g, "rooms/…"));
    });
    if (who) await page.context().addCookies([{ url: origin, name: "session", value: sessions[who] }]);
    return page;
  };
  const click = (p, name) => p.getByRole("button", { name, exact: true }).click();
  const view = (p, text) => p.getByText(text, { exact: true }).waitFor();
  let host = await create("creator");
  const guest = await create("other");
  const path = "/?example=penalty-kicks";
  await host.goto(origin + path);
  await click(host, "Play solo");
  await host.getByRole("button", { name: "Stop", exact: true }).waitFor();
  assert.ok(await host.getByRole("button", { name: "Play online" }).isDisabled());
  await click(host, "Stop");
  await click(host, "Play online");
  await view(host, "Waiting for the other player");
  assert.match(host.url(), /#room=[a-f0-9-]{36}$/);
  await host.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await click(host, "Copy invite link");
  const invite = await host.evaluate(() => navigator.clipboard.readText());
  assert.equal(invite, host.url());

  const anon = await create();
  await anon.goto(invite);
  await click(anon, "Join room");
  await anon.locator("dialog").getByRole("link", { name: "Sign in" }).waitFor();
  assert.equal(await anon.locator(".online").count(), 0);
  await anon.close();

  const first = host;
  host = await create("creator");
  await host.goto(invite);
  await click(host, "Join room");
  await view(first, "You opened this room in another tab.");
  await first.close();
  await guest.goto(invite);
  await click(guest, "Join room");
  await view(host, "You’re shooting");
  await view(guest, "You’re in goal");
  assert.deepEqual(await guest.locator(".online-person").allTextContents(), ["creator", "other (you)"]);
  assert.equal(await guest.getByRole("button", { name: "Kick" }).isVisible(), false);
  await guest.setViewportSize({ width: 360, height: 755 });
  assert.ok(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const left = guest.getByRole("button", { name: "Move left" });
  await left.hover();
  await guest.mouse.down();
  await guest.waitForTimeout(900);
  await guest.mouse.up();
  await click(host, "Fullscreen");
  await host.waitForFunction(() => document.fullscreenElement?.classList.contains("play-stage"));
  await click(host, "Exit fullscreen");
  await host.waitForFunction(
    () => !document.fullscreenElement && document.activeElement === document.querySelector(".online canvas"),
  );
  await host.keyboard.press("Space");
  for (const p of [host, guest]) await view(p, "0 goals · 1 of 5 shots");
  await guest.reload();
  await view(host, "Waiting for the other player");
  await click(guest, "Join room");
  await view(guest, "You’re in goal");
  await view(guest, "0 goals · 1 of 5 shots");
  const third = await create("reviewer");
  await third.goto(invite);
  await click(third, "Join room");
  await view(third, "This room is full.");
  await third.close();
  await host.locator("canvas").focus();
  await host.keyboard.down("ArrowRight");
  await host.waitForTimeout(1150);
  await host.keyboard.up("ArrowRight");
  for (let i = 2; i <= 5; i++) {
    await click(host, "Kick");
    for (const p of [host, guest])
      await view(p, i - 1 + (i === 2 ? " goal" : " goals") + " · " + i + " of 5 shots");
  }
  await view(guest, "Round over");
  await click(host, "Play again");
  await view(guest, "Rematch requested");
  await click(guest, "Play again");
  await view(host, "You’re in goal");
  await view(guest, "You’re shooting");
  await view(host, "0 goals · 0 of 5 shots");
  await click(guest, "Leave room");
  await view(host, "This room has ended.");
  await guest.getByRole("button", { name: "Play online" }).waitFor();
  assert.deepEqual(errors, []);
});
