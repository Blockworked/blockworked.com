import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";

test("hosted saves isolate accounts and drafts, preserve slots and reject oversized changes", async (t) => {
  const { origin, close } = await local();
  t.after(close);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || "/usr/bin/chromium" });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(origin);
  const result = await page.evaluate(async () => {
    const { gameStorage } = await import("/hosted-saves.js");
    const game = { id: "a", gameId: "a" };
    const play = gameStorage(game, false, "one");
    const slot = "blockloom-save:abc__slot";
    const plugin = "blockloom-plugin-save:abc/music";
    const surface = "blockloom:surfaces:ff";
    await Promise.all([
      play.write(slot, "score"),
      play.write(plugin, "track"),
      play.write(surface, "terrain"),
    ]);
    const before = Object.fromEntries(await play.read());
    const rejected = await Promise.allSettled([
      play.write("session", "secret"),
      play.write(slot, "ä".repeat(2 * 1024 * 1024)),
      play.write(slot, 42),
    ]);
    await play.write(plugin, null);
    const after = Object.fromEntries(await play.read());
    const separate = await Promise.all([
      gameStorage(game, false, "two").read(),
      gameStorage(game, true, "one").read(),
      gameStorage({ gameId: "b" }, false, "one").read(),
    ]);
    await play.clear();
    return {
      before,
      after,
      failures: rejected.filter((r) => r.status === "rejected").length,
      empty: separate.every((m) => !m.size) && !(await play.read()).size,
    };
  });
  assert.deepEqual(result, {
    before: {
      "blockloom-save:abc__slot": "score",
      "blockloom-plugin-save:abc/music": "track",
      "blockloom:surfaces:ff": "terrain",
    },
    after: { "blockloom-save:abc__slot": "score", "blockloom:surfaces:ff": "terrain" },
    failures: 3,
    empty: true,
  });
});
