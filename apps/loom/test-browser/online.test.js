import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";

test("two signed-in browsers play a starter online, reconnect, swap sides and leave", async (t) => {
  const { origin, sessions, close } = await local();
  t.after(close);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-webgpu"],
  });
  t.after(() => browser.close());
  const errors = [];
  const said = [];
  let ball;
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
  // Each row ends with what the actor says. The ball calls out the score.
  guest.on("websocket", (socket) =>
    socket.on("framereceived", ({ payload }) => {
      const message = JSON.parse(payload);
      if (message.type !== "frame") return;
      ball = message.actors[0];
      for (const row of message.actors) if (row[9]) said.push(row[9]);
    }),
  );
  const hears = async (words) => {
    const heard = () => said.some((line) => words.test(line));
    for (let i = 0; i < 160 && !heard(); i++) await guest.waitForTimeout(50);
    assert.ok(heard(), words + " in " + [...new Set(said)].join(", "));
    said.length = 0;
  };
  const kicked = async () => {
    for (const away of [true, false]) {
      for (let i = 0; i < 160 && (ball[1] !== -130) !== away; i++) await guest.waitForTimeout(25);
      assert.equal(ball[1] !== -130, away);
    }
  };
  const path = "/?example=penalty-kicks";
  await host.goto(origin + path);
  await host.getByRole("button", { name: "Play solo" }).waitFor();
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
  await view(host, "You’re player 1");
  await view(guest, "You’re player 2");
  assert.deepEqual(await guest.locator(".online-person").allTextContents(), ["creator", "other (you)"]);
  await hears(/^Player 1 shoots$/);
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
  await guest.reload();
  await view(host, "Waiting for the other player");
  await click(guest, "Join room");
  await view(guest, "You’re player 2");
  await hears(/^Player 1 shoots$/);
  const third = await create("reviewer");
  await third.goto(invite);
  await click(third, "Join room");
  await view(third, "This room is full.");
  await third.close();
  await host.getByLabel("Playing project").focus();
  for (let i = 0; i < 5; i++) {
    await host.keyboard.press("Space", { delay: 100 });
    await kicked();
  }
  await hears(/^[0-5] out of 5\. Player 2 shoots next$/);
  await click(guest, "Space");
  await kicked();
  await click(guest, "Leave room");
  await view(host, "This room has ended.");
  await guest.getByRole("button", { name: "Play online" }).waitFor();
  assert.deepEqual(errors, []);
});
