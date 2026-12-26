import assert from "node:assert/strict";
import test from "node:test";
import { decode, encode } from "fast-png";
import { launch } from "./studio-session.js";
import { validateProject } from "../src/validate.js";

test("Asset tray saves a sprite sheet, scrubs markers and plays both cells after publication", async (t) => {
  const { origin, sessions, page, click, read, ready } = await launch(t);
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  await page.goto(origin);
  await click("Create");
  await page.getByLabel("Title").fill("Two colors");
  await click("Create project");
  await ready();
  await click("Game");
  await click("Assets");
  const sprite = encode({ width: 2, height: 1, data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]) });
  await page
    .getByLabel("Asset files")
    .setInputFiles({ name: "Flag.png", mimeType: "image/png", buffer: Buffer.from(sprite) });
  const flag = page.getByRole("button", { name: "Flag", exact: true });
  const view = page.locator(".game-stage canvas[tabindex]");
  const { width, height } = await view.boundingBox();
  await flag.dragTo(view, { targetPosition: { x: width / 2, y: height * 0.16 } });
  await page.getByRole("button", { name: "Add clip" }).waitFor();
  const handle = page.getByRole("separator", { name: "Asset tray height" });
  const tray = page.locator(".asset-tray");
  const original = (await tray.boundingBox()).height;
  await handle.press("ArrowUp");
  assert.ok((await tray.boundingBox()).height > original);
  await click("Add clip");
  const sheet = page.getByRole("group", { name: "Sprite sheet" });
  const set = async (label, value) => {
    const input = sheet.getByLabel(label, { exact: true });
    await input.fill(value);
    await input.press("Enter");
  };
  await set("Columns", "2");
  await click("Frame 1");
  await page.keyboard.press("End");
  await set("Marker", "Green");
  await set("FPS", "3");
  await click("Show collider");
  if (process.env.LOOM_ROOM_SHOTS)
    await page.screenshot({ path: process.env.LOOM_ROOM_SHOTS + "/clips.png" });
  await click("Preview clip");
  await click("Pause clip");
  const p = await read();
  validateProject(p, { publish: true });
  const clip = p.actors[0].components.find((c) => c.component === "Animation").animation.clips[0];
  assert.deepEqual(clip.markers, [{ name: "Green", frame: 1 }]);
  assert.equal(clip.fps, 3);
  assert.equal(clip.sheet.count, 2);
  await click("Undo");
  assert.equal(
    (await read()).actors[0].components.find((c) => c.component === "Animation").animation.clips[0].fps,
    8,
  );
  await click("Redo");
  await click("Save");
  await page.getByText("Saved to account").waitFor();
  await page.reload();
  await ready();
  assert.deepEqual(await read(), p);
  await page.locator("#back").click();
  await click("Publish");
  await page.getByRole("checkbox").check();
  await click("Publish now");
  const href = await page.getByRole("link", { name: "Share", exact: true }).getAttribute("href");
  await page.context().clearCookies();
  await page.goto(origin + href);
  const game = new URL(page.url()).searchParams.get("game");
  assert.ok(game);
  const cover = await page.request.get(origin + "/preview/game/" + game + ".png");
  assert.equal(cover.status(), 200);
  assert.ok(decode(await cover.body()).width === 960);
  await click("Play");
  const canvas = page.getByLabel("Playing project");
  let red = false,
    green = false;
  for (let i = 0; i < 16 && !(red && green); i++) {
    const { data, channels } = decode(await canvas.screenshot());
    for (let j = 0; j < data.length; j += channels) {
      if (data[j] > 245 && data[j + 1] < 10 && data[j + 2] < 10) red = true;
      if (data[j + 1] > 245 && data[j] < 10 && data[j + 2] < 10) green = true;
    }
    await page.waitForTimeout(70);
  }
  assert.ok(red && green, "both sprite frames should be drawn");
});

test("Asset tray imports reusable meshes and palettes, filters and removes unused entries", async (t) => {
  const { origin, page, click, read, ready } = await launch(t);
  await page.goto(origin + "/studio?view=game&mode=3d");
  await ready();
  await click("Assets");
  await page.getByLabel("Asset files").setInputFiles([
    {
      name: "Triangle.obj",
      mimeType: "text/plain",
      buffer: Buffer.from("v 0 1 0\nv -1 -1 0\nv 1 -1 0\nf 1 2 3\n"),
    },
    {
      name: "Lights.gpl",
      mimeType: "text/plain",
      buffer: Buffer.from("GIMP Palette\nName: Lights\n#\n255 0 0 Red\n"),
    },
  ]);
  await click("Lights");
  await click("Load palette");
  await page.locator(".palette-swatches button").first().click();
  await page.getByLabel("Search assets").fill("tri");
  assert.equal(await page.locator(".asset-item").count(), 1);
  await click("Apply to actor");
  const p = await read();
  validateProject(p, { publish: true });
  assert.equal(p.actors[0].components.find((c) => c.component === "Look").visual.shape, "Model");
  assert.ok(await page.getByRole("button", { name: "Remove asset" }).isDisabled());
  await click("Undo");
  await click("Remove asset");
  assert.equal((await read()).plugin_resources.length, 1);
  await click("Undo");
  await page.reload();
  await ready();
  await click("Assets");
  await click("Triangle");
  const title = page.getByLabel("Asset name");
  await title.fill("Fin");
  await title.press("Enter");
  await click("Fin");
  await click("Undo");
  await click("Triangle");
});

test("A sprite can switch clips, retarget named transitions, reorder and undo states", async (t) => {
  const { origin, page, click, read, ready } = await launch(t);
  await page.goto(origin + "/studio?view=game");
  await ready();
  await click("Assets");
  const data = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]);
  await page.getByLabel("Asset files").setInputFiles({
    name: "Lights.png",
    mimeType: "image/png",
    buffer: Buffer.from(encode({ width: 2, height: 1, data })),
  });
  await click("Apply to actor");
  const input = (name) => page.getByLabel(name, { exact: true });
  const select = (name) => page.getByRole("combobox", { name, exact: true });
  const set = async (name, value) => {
    await input(name).fill(value);
    await input(name).press("Enter");
  };
  const animation = async () =>
    (await read()).actors[0].components.find((c) => c.component === "Animation").animation;
  await click("Add clip");
  await set("Columns", "2");
  await set("Clip name", "Start");
  await set("Marker", "Go");
  await click("Duplicate clip");
  await set("Clip name", "start");
  await page.getByText(/unique clip name/).waitFor();
  await set("Clip name", "Finish");
  await set("First cell", "2");
  await select("Repeat").selectOption("Once");
  await select("Clip").selectOption("Start");
  await click("States");
  await click("Add state");
  await click("Add state");
  await select("After clip ends").selectOption("Start");
  await select("State").selectOption("Start");
  await click("Add transition");
  await select("When").selectOption("Marker");
  await click("Add transition");
  await select("When").selectOption("Variable");
  await set("Variable name", "score");
  await select("Compare").selectOption("GreaterOrEqual");
  await set("Value", "5");
  await set("Blend (s)", "0.25");
  await click("Move transition up");
  await select("State").selectOption("Finish");
  await set("State name", "Done");
  await click("Add transition");
  assert.equal(await select("When").inputValue(), "Ended");
  await select("When").selectOption("Trigger");
  await set("Trigger name", "Restart");
  await input("Root motion").check();
  await set("Motion X", "10");
  await set("Speed", "2");
  await select("State").selectOption("Start");
  await click("Clips");
  await set("Clip name", "Begin");
  await set("Marker", "Ready");
  await click("Remove clip");
  await page.getByText(/Clip in use/).waitFor();
  const spec = await animation();
  assert.equal(spec.initial, "Start");
  assert.equal(spec.states[0].clip, "Begin");
  assert.equal(spec.states[1].speed, 2);
  assert.deepEqual(spec.states[1].transitions[0].when, { kind: "Trigger", name: "Restart" });
  assert.equal(spec.states[1].root_motion, true);
  assert.deepEqual(spec.clips[1].motion, [10, 0]);
  assert.deepEqual(spec.states[0].transitions, [
    {
      to: "Done",
      when: { kind: "Variable", name: "score", compare: "GreaterOrEqual", value: "5" },
      blend: 0.25,
    },
    { to: "Done", when: { kind: "Marker", name: "Ready" }, blend: -1 },
  ]);
  validateProject(await read(), { publish: true });
  await click("States");
  await select("State").selectOption("Done");
  await click("Remove state");
  assert.equal((await animation()).states[0].transitions.length, 0);
  await click("Undo");
  assert.deepEqual(await animation(), spec);
  await page.reload();
  await ready();
  assert.deepEqual(await animation(), spec);
  await click("States");
  assert.ok(await input("Clip name").isHidden());
  assert.ok(await select("Transition").isVisible());
  assert.ok(await page.locator(".game-properties").evaluate((el) => el.scrollWidth <= el.clientWidth));
  if (process.env.LOOM_ROOM_SHOTS) {
    await input("Value").scrollIntoViewIfNeeded();
    await page.screenshot({ path: process.env.LOOM_ROOM_SHOTS + "/states.png" });
  }
});

test("The game renderer samples the initial state and crossfades into clip zero", async (t) => {
  const { origin, page } = await launch(t);
  await page.goto(origin);
  const backend = await page.evaluate(async () => {
    const { createRenderer } = await import("/gpu.js");
    const { library } = await import("/model-data.js");
    const canvas = document.createElement("canvas");
    canvas.id = "fade";
    canvas.style.cssText = "position:fixed;inset:0;width:96px;height:96px;z-index:9999";
    document.body.append(canvas);
    const renderer = await createRenderer(canvas);
    const actor = {
      components: [
        { component: "Place", placement: { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 } },
        { component: "Look", visual: { shape: "Image", path: "sheet", size: [96, 96] } },
        {
          component: "Animation",
          animation: {
            initial: "Go",
            states: [{ name: "Go", clip: "Green" }],
            clips: ["Red", "Green"].map((name, first) => ({
              name,
              sheet: { columns: 2, rows: 1, count: 1, first },
            })),
          },
        },
      ],
    };
    const scene = { world: { background: "#000000" }, actors: [actor] };
    library(scene, true).sheet = { width: 2, height: 1, pixels: ["ff0000ff00ff00ff"] };
    window.paintPose = (pose) => {
      Object.assign(actor, pose);
      renderer.draw(scene);
    };
    window.paintPose({});
    return renderer.backend;
  });
  assert.equal(backend, process.env.LOOM_3D_WEBGPU ? "WebGPU" : "WebGL2");
  async function color(pose, expected) {
    await page.evaluate((p) => window.paintPose(p), pose);
    const { data, channels, width, height } = decode(await page.locator("#fade").screenshot());
    const offset = (Math.floor(height / 2) * width + Math.floor(width / 2)) * channels;
    const actual = Array.from(data.slice(offset, offset + 3));
    assert.ok(
      actual.every((v, i) => Math.abs(v - expected[i]) <= 2),
      actual.join(","),
    );
  }
  await color({}, [0, 255, 0]);
  await color({ sprite: 0, spriteClip: 0, spriteFade: [1, 0, 0.5] }, [128, 128, 0]);
  await color({ spriteFade: null }, [255, 0, 0]);
});
