import assert from "node:assert/strict";
import { decode } from "fast-png";
import test from "node:test";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";
import { validateProject } from "../src/validate.js";

test("Scenes, gradient sky, wind, post processing and fog survive GPUI edits, undo and reload", async (t) => {
  const { origin, close } = await local();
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
  const p = await browser.newPage({ viewport: { width: 1380, height: 840 }, colorScheme: "dark" });
  p.setDefaultTimeout(12000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  p.on("console", (m) => {
    if (m.type() === "error" || /validation error|shader error/i.test(m.text()))
      errors.push(m.text().slice(0, 400));
  });
  const click = (name) => p.getByRole("button", { name, exact: true }).click();
  const read = () => p.evaluate(() => JSON.parse(window.loomWorkspace.read()).project);
  const ready = () => p.frameLocator("#code-frame").locator("[data-editor=ready] canvas").waitFor();
  await p.goto(origin + "/studio?mode=3d&view=game");
  await ready();
  await click("Manage scenes");
  await click("New scene");
  await p.getByLabel("Scene name").fill("Night");
  await click("Create scene");
  const added = await read();
  assert.equal(added.scenes.length, 2);
  assert.equal(added.active_scene, added.scenes[1].id);
  await click("Undo");
  assert.equal((await read()).scenes.length, 1);
  await click("Redo");
  const input = (key) => p.locator('[name="' + key + '"]');
  const edit = async (key, value) => {
    await input(key).fill(value);
    await input(key).press("Enter");
  };
  const canvas = p.locator(".game-stage canvas[tabindex]");
  await p.getByText(process.env.LOOM_3D_WEBGPU ? "WebGPU" : "WebGL2", { exact: true }).waitFor();
  const before = await canvas.screenshot();
  await input("sky.kind").selectOption("Gradient");
  await edit("sky.gradient.horizon_offset", "-0.2");
  await edit("sky.gradient.softness", "0.08");
  const sky = await canvas.screenshot();
  if (process.env.LOOM_ROOM_SHOTS)
    await canvas.screenshot({ path: process.env.LOOM_ROOM_SHOTS + "/sky.png" });
  assert.deepEqual(errors, []);
  assert.equal(await p.locator(".game-error").innerText(), "");
  const { data, width, height, channels } = decode(sky);
  const pixel = (x, y) => Array.from(data.slice((y * width + x) * channels, (y * width + x) * channels + 3));
  const column = Math.floor(width / 4);
  const top = pixel(column, 10);
  assert.ok(
    top.every((c, i) => Math.abs(c - [47, 107, 196][i]) <= 3),
    JSON.stringify(top),
  );
  const horizon = Array.from({ length: Math.floor(height / 3) }, (_, y) => pixel(column, y));
  assert.ok(horizon.some(([r, g, b]) => r > 160 && g > 190 && b > 220));
  async function changed(previous, message) {
    for (let i = 0; i < 6; i++) {
      const shot = await canvas.screenshot();
      if (!shot.equals(previous)) return shot;
    }
    assert.fail(message);
  }
  await input("sky.lighting").uncheck();
  const unlit = await changed(sky, "Sky lighting affects visible surfaces");
  await input("sky.reflections").uncheck();
  await changed(unlit, "Sky reflections affect visible surfaces");
  await input("sky.lighting").check();
  await input("sky.reflections").check();
  await input("sky.background").uncheck();
  await changed(sky, "The sky can be hidden");
  await input("sky.background").check();
  await edit("wind.speed", "7");
  await edit("wind.direction", "123");
  await input("post.bloom_enabled").check();
  await edit("post.bloom_threshold", "0.1");
  await edit("post.vignette_strength", "0.75");
  await input("post.tonemapping").selectOption("AcesFitted");
  await input("fog.height.enabled").check();
  await edit("fog.height.distance", "7");
  await p.waitForTimeout(500);
  const after = await canvas.screenshot();
  if (process.env.LOOM_ROOM_SHOTS)
    await p.screenshot({ path: process.env.LOOM_ROOM_SHOTS + "/environment.png" });
  assert.ok(!before.equals(after));
  assert.deepEqual(errors, []);
  assert.equal(await p.locator(".game-error").innerText(), "");
  await click("Manage scenes");
  await click("Set as start scene");
  await click("Open");
  const edited = await read();
  assert.equal(edited.default_scene, edited.scenes[1].id);
  assert.equal(edited.scenes[1].world.wind.speed, 7);
  assert.equal(edited.scenes[1].world.wind.direction, 123);
  assert.equal(edited.scenes[1].world.sky.kind, "Gradient");
  assert.equal(edited.scenes[1].world.sky.gradient.horizon_offset, -0.2);
  assert.equal(edited.scenes[0].world.sky.kind, "Flat");
  assert.equal(edited.scenes[1].world.fog.height.distance, 7);
  assert.equal(edited.scenes[0].world.fog.height.enabled, false);
  validateProject(edited, { publish: true });
  await p.reload();
  await ready();
  assert.deepEqual(await read(), edited);
  await click("Manage scenes");
  await click("Duplicate");
  assert.equal((await read()).scenes.length, 3);
  await click("Manage scenes");
  p.once("dialog", (d) => d.accept());
  await click("Delete");
  await click("Open");
  assert.equal((await read()).scenes.length, 2);
  assert.deepEqual(errors, []);
});

for (const tracing of [false, true])
  test(
    "published multiplayer switches both screens " +
      (tracing ? "with tracing blocks" : "using standard lighting"),
    async (t) => {
      const { origin, sessions, close } = await local();
      t.after(close);
      const browser = await chromium.launch({
        executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
        args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-webgpu"],
      });
      t.after(() => browser.close());
      const errors = [];
      async function create(name) {
        const p = await browser.newPage({ viewport: { width: 1280, height: 820 } });
        p.setDefaultTimeout(15000);
        p.on("pageerror", (error) => errors.push(error.message));
        await p.context().addCookies([{ url: origin, name: "session", value: sessions[name] }]);
        return p;
      }
      const host = await create("creator"),
        guest = await create("other");
      await host.goto(origin);
      const id = await host.evaluate(async (tracing) => {
        const { api } = await import("/ui.js");
        const { defaults } = await import("/surface-defaults.js");
        await api("session");
        const project = await api("starter?mode=3d");
        const first = project.scenes[0];
        const next = structuredClone(first);
        next.name = "Launch";
        next.id = "opening";
        next.path = "assets/scenes/Launch.blockscene";
        next.actors.pop();
        next.actors[0].id = "launchpad";
        const stack = (id, blocks) => [
          { id, x: 2, y: 2, instructions: blocks.map((kind, i) => ({ id: id + i, kind })) },
        ];
        const text = (value) => ({ kind: "Text", value });
        next.actors[0].strands = stack("script", [
          { type: "WhenStarted" },
          { type: "SwitchScene", scene: text("Scene 1"), transition: text("Cut") },
        ]);
        first.actors[0].strands = stack("arrival", [
          { type: "WhenSceneStarts" },
          ...(tracing
            ? [
                { type: "SetRayTracing", enabled: true },
                { type: "SetGiSamples", samples: { kind: "Number", value: 5 } },
              ]
            : []),
          { type: "Say", text: text("Arrived") },
        ]);
        // The last scene opened in the editor is neither the starting scene nor its destination.
        const unused = structuredClone(next);
        unused.id = "extra";
        unused.name = "Extra";
        unused.path = "assets/scenes/Extra.blockscene";
        unused.actors[0].id = "extra_actor";
        unused.actors[0].strands = [];
        first.actors[0].components.push(defaults.Light);
        project.actors = unused.actors;
        project.world = unused.world;
        project.active_scene = unused.id;
        project.scenes.push(next, unused);
        project.default_scene = next.id;
        project.multiplayer = { enabled: true, max_guests: 1, port: 7777, announce: false };
        const draft = await api("projects", "POST", {
          project,
          title: "Scenes",
          kind: "game",
          description: "Two stages",
        });
        const shared = await api("projects/" + draft.id + "/publish", "POST", {
          revision: 1,
          shareSource: true,
        });
        return shared.id;
      }, tracing);
      const click = (p, name) => p.getByRole("button", { name, exact: true }).click();
      await host.goto(origin + "/?share=" + id);
      if (tracing) await host.getByText(/requires WebGPU/).waitFor();
      await click(host, "Play online");
      if (tracing) await host.locator('.play-stage[data-tracing="off"]').waitFor();
      await host.getByText("Waiting for the other player", { exact: true }).waitFor();
      const frames = [];
      // The guest only sees validated host state, with an actor count per scene.
      guest.on("websocket", (socket) =>
        socket.on("framereceived", (event) => {
          const message = JSON.parse(event.payload);
          if (message.type === "frame") frames.push(message);
        }),
      );
      await guest.goto(host.url());
      await click(guest, "Join room");
      await Promise.all([host, guest].map((p) => p.getByText("Arrived", { exact: true }).waitFor()));
      assert.ok(
        frames.some(
          (f) =>
            f.scene === 0 &&
            f.actors.length === 2 &&
            f.actors[0].length === 18 &&
            (tracing
              ? f.environment?.length === 6 && f.environment[3] === true && f.environment[5] === 5
              : f.environment?.length === 3),
        ),
      );
      await click(guest, "Leave room");
      assert.deepEqual(errors, []);
    },
  );
