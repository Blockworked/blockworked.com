import assert from "node:assert/strict";
import test from "node:test";
import { launch } from "./studio-session.js";

test("Large animated meshes survive multipart saves, GPUI history and source sharing", async (t) => {
  const { origin, sessions, page, ready, click } = await launch(t);
  const large = process.env.LOOM_LARGE_PROJECT === "1";
  page.setDefaultTimeout(60000);
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  await page.goto(origin);
  const { id, bytes } = await page.evaluate(async (large) => {
    const { api } = await import("/ui.js");
    const { applyModel } = await import("/models.js");
    const { pack } = await import("/model-data.js");
    const { measure } = await import("/media.js");
    await api("session");
    const project = await api("starter?mode=3d");
    const points = new Int16Array(16000 * 3);
    points.set([-1024, -1024, 0, 1024, -1024, 0, 0, 1024, 0]);
    const positions = pack(points);
    const model = {
      positions,
      colors: pack(new Uint8Array(16000 * 3).fill(255)),
      indices: pack(Uint16Array.of(0, 1, 2)),
      texture: null,
      roughness: 128,
      metalness: 0,
      normals: null,
      clips: Array.from({ length: large ? 6 : 1 }, (_, i) => ({
        name: "Take" + i,
        duration: 4,
        frames: Array.from({ length: large ? 115 : 48 }, (_, j) => {
          const frame = positions.slice();
          frame[0] = frame[0].slice(0, -4) + (100 * i + j).toString(16).padStart(4, "0");
          return frame;
        }),
      })),
    };
    applyModel({ project, selected_actor: project.actors[0].id }, { model, scale: [1, 1, 1] });
    const { bytes } = measure(project);
    const { id } = await api("projects", "POST", { project, title: "Motion", kind: "game" });
    return { id, bytes };
  }, large);
  t.diagnostic("Project size " + bytes + " bytes");
  assert.ok(bytes > (large ? 125 : 8) * 1024 * 1024);
  await page.goto(origin + "/studio?id=" + id + "&view=game");
  await ready();
  const x = page.locator(".game-view:not([inert]) input[name=x]");
  await x.fill("3");
  await x.press("Enter");
  await click("Undo");
  await click("Redo");
  assert.equal(await x.inputValue(), "3");
  assert.ok(await page.evaluate(() => window.loomWorkspace.readEditor().length < 128 * 1024));
  const uploads = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/uploads")) uploads.push(r.url());
  });
  await click("Save");
  await page.getByText("Saved to account").waitFor();
  assert.deepEqual(uploads, []);
  const share = await page.evaluate(async (id) => {
    const { api } = await import("/ui.js");
    return (await api("projects/" + id + "/publish", "POST", { revision: 2, shareSource: true })).id;
  }, id);
  await page.context().clearCookies();
  await page.goto(origin);
  const roundtrip = await page.evaluate(async (share) => {
    const { api } = await import("/ui.js");
    const { project } = await api("shared/" + share);
    const asset = Object.values(project.plugin_resources[0].payload)[0];
    return [
      asset.clips.at(-1).frames.at(-1)[0].slice(-4),
      project.actors[0].components.find((c) => c.placement).placement.position[0],
    ];
  }, share);
  assert.deepEqual(roundtrip, [(large ? 614 : 47).toString(16).padStart(4, "0"), 3]);
});
