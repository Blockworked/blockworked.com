import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { gpuOptions, hostedSite } from "./hosted-fixture.js";

const shell = process.env.BLOCKLOOM_SHELL;
function exportGame(dir) {
  const root = join(dir, "source");
  mkdirSync(join(root, "assets/scenes"), { recursive: true });
  const name = "Saves";
  const path = "assets/scenes/main.blockscene";
  const num = (value) => ({ kind: "Number", value });
  const strand = (id, ...blocks) => ({
    id,
    x: 0,
    y: 0,
    instructions: blocks.map((kind, i) => ({ id: id + i, kind })),
  });
  const show = { type: "GoTo", x: { kind: "Var", name: "points" }, y: num(0), z: num(0) };
  writeFileSync(
    join(root, "project.blockloom"),
    JSON.stringify({
      name,
      id: "save-test",
      globals: [{ name: "points", value: num(3) }],
      scenes: [{ id: "main", name: "Main", path, mode: "TwoD" }],
      active_scene: "main",
      default_scene: "main",
    }),
  );
  writeFileSync(
    join(root, path),
    JSON.stringify({
      id: "main",
      name: "Main",
      components: [{ component: "Dimension", mode: "TwoD" }],
      actors: [
        {
          id: "counter",
          name: "Counter",
          strands: [
            strand("start", { type: "WhenStarted" }, show),
            strand(
              "save",
              { type: "WhenKeyPressed", key: "s" },
              { type: "ChangeVariable", name: "points", value: num(20) },
              { type: "SaveVariable", name: "points" },
              show,
            ),
          ],
        },
      ],
    }),
  );
  execFileSync(shell, ["--no-state"], {
    input: [
      "open-project path=" + JSON.stringify(root),
      "build-game path=" + JSON.stringify(dir) + " target=wasm32-unknown-unknown streamScenes=true",
      "exit",
      "",
    ].join("\n"),
    env: { ...process.env, BLOCKLOOM_DATA_DIR: join(dir, "data"), XDG_CONFIG_HOME: join(dir, "config") },
  });
  return join(dir, name + " (Web)");
}

test(
  "a real saved variable survives Stop, a browser restart and a new release",
  { skip: !shell, timeout: 120000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "loom-saves-"));
    let context;
    t.after(async () => {
      await context?.close();
      rmSync(dir, { recursive: true, force: true });
    });
    const build = exportGame(dir);
    const { origin, register, sessions } = await hostedSite(t, build);
    const first = await register(build);
    const launch = async (direct = false) => {
      context = await chromium.launchPersistentContext(join(dir, "profile"), gpuOptions);
      if (direct)
        await context.addInitScript(() => {
          if (window !== parent) window.Worker = undefined;
        });
      const page = context.pages()[0];
      page.setDefaultTimeout(12000);
      return page;
    };

    let page = await launch();
    const button = (name) => page.getByRole("button", { name, exact: true });
    const position = async (frame, x) => {
      await frame.waitForFunction(
        (x) =>
          Object.values(JSON.parse(blockloom.game_actors())).some(
            (a) => a.name === "Counter" && a.position[0] === x,
          ),
        x,
      );
    };
    const play = async (url, x, direct = false) => {
      await page.goto(url);
      await button("Play").click();
      await button("Stop").waitFor();
      const frame = page.frames()[1];
      assert.equal(await frame.evaluate(() => !!window.blockloomServer), !direct);
      await position(frame, x);
      return frame;
    };
    async function save(frame, x) {
      await page.keyboard.press("s", { delay: 180 });
      await position(frame, x);
      await button("Stop").click();
      await button("Clear saves").waitFor();
    }
    await save(await play(first.url, 3), 23);
    await play(first.share, 23);
    await context.close();
    page = await launch(true);
    const second = await register(build, first);
    assert.equal(second.url, first.url);
    await save(await play(second.url, 23, true), 43);
    await context.close();
    page = await launch();
    await play(first.url, 43);
    const copy = await register(build);
    await play(copy.url, 3);
    await context.addCookies([{ url: origin, name: "session", value: sessions.creator }]);
    await play(first.url, 3);
    await save(await play(origin + "/?draft=" + first.id, 3), 23);
    const preview = page.waitForResponse(/projects\/.*\/opening-.*\.pack/);
    await button("Play").click();
    assert.equal((await preview).status(), 304);
    await button("Stop").waitFor();
    await position(page.frames()[1], 23);
    assert.equal(
      await page.evaluate(async () => {
        const cache = await caches.open("loom-games-v1");
        return (await cache.keys()).some((key) => key.url.includes("/projects/"));
      }),
      false,
    );
    await play(first.url, 3);
    await context.clearCookies();
    await context.addCookies([{ url: origin, name: "session", value: sessions.other }]);
    await play(first.url, 3);
    await context.clearCookies();
    await page.goto(first.url);
    await button("Clear saves").click();
    await page.getByRole("dialog").getByRole("button", { name: "Clear saves" }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await play(first.url, 3);
    await page.addInitScript(() => {
      Object.defineProperty(window, "caches", {
        get() {
          throw new Error("cache disabled");
        },
      });
      Object.defineProperty(window, "indexedDB", {
        get() {
          throw new Error("storage disabled");
        },
      });
    });
    const frame = await play(first.url, 3);
    await page.getByText(/Progress is temporary/).waitFor();
    await page.keyboard.press("s", { delay: 180 });
    await position(frame, 23);
    await button("Stop").click();
    assert.equal(await button("Clear saves").isVisible(), false);
    await play(first.url, 3);
  },
);
