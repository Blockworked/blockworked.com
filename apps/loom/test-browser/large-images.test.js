import test from "node:test";
import assert from "node:assert/strict";
import { decode, encode } from "fast-png";
import { library, unpack } from "../public/model-data.js";
import { validateProject } from "../src/validate.js";
import { launch } from "./studio-session.js";

function png(name, width, height, color, noise = false) {
  const data = new Uint8Array(width * height * 4);
  let seed = 31;
  for (let i = 0; i < data.length; i += 4) {
    if (noise && i > data.length / 10) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = seed >> 24;
      data[i + 1] = seed >> 16;
      data[i + 2] = seed >> 8;
      data[i + 3] = 255;
    } else data.set(color, i);
  }
  return { name, mimeType: "image/png", buffer: Buffer.from(encode({ data, width, height })) };
}
const green = [0, 255, 0, 255],
  red = [255, 0, 0, 255];
const visible = async (canvas, channel) => {
  const { data, channels } = decode(await canvas.screenshot());
  for (let i = 0; i < data.length; i += channels)
    if (data[i + channel] > 245 && data[i + 1 - channel] < 10 && data[i + 2] < 10) return true;
  return false;
};

test("4K sprite import and selective file review retain full resolution, scene links and undo", async (t) => {
  const { origin, page, read, ready, click } = await launch(t);
  page.setDefaultTimeout(30000);
  await page.goto(origin + "/studio?view=game");
  await ready();
  await click("Assets");
  const files = page.getByLabel("Asset files");
  const original = png("Grass.png", 4096, 4096, green);
  await files.setInputFiles([png("Token.png", 2, 2, red), original]);
  const tray = page.locator(".asset-tray");
  await tray.getByRole("button", { name: "Grass", exact: true }).click();
  await click("Apply to actor");
  const canvas = page.locator(".game-stage canvas[tabindex]");
  const saved = await read();
  const grass = (p) => library(p)[p.actors[0].components.find((c) => c.visual).visual.path];
  assert.equal(grass(saved).width, 4096);
  assert.equal(grass(saved).height, 4096);
  assert.equal(grass(saved).pixels[0], "rgba1");
  assert.ok(await visible(canvas, 1));
  const [picker] = await Promise.all([page.waitForEvent("filechooser"), click("Review imports")]);
  await picker.setFiles([
    png("Grass.png", 2048, 1024, red),
    png("Token.png", 2, 2, red),
    png("Other.png", 1, 1, red),
  ]);
  const review = page.getByRole("dialog");
  await review.getByText("Up to date").waitFor();
  await review.getByText("No match in this folder").waitFor();
  assert.equal(await review.locator("input:checked").count(), 1);
  await click("Update selected");
  await review.waitFor({ state: "hidden" });
  assert.equal(grass(await read()).width, 2048);
  assert.ok(await visible(canvas, 0));
  await click("Undo");
  assert.deepEqual(await read(), saved);
  await page.reload();
  await ready();
  await click("Play");
  assert.ok(await visible(canvas, 1));
  await click("Stop");
  assert.deepEqual(await read(), saved);
});

test("high-detail texture over 16 MiB saves and publishes with full-size pixels", async (t) => {
  const { origin, sessions, page, read, ready, click } = await launch(t);
  page.setDefaultTimeout(30000);
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.creator }]);
  await page.goto(origin);
  await click("Create");
  await page.getByLabel("Title").fill("Large artwork");
  await click("Create project");
  await ready();
  await click("Game");
  await click("Assets");
  const file = png("Copper.png", 2048, 2048, red, true);
  await page.getByLabel("Asset files").setInputFiles(file);
  await page.locator(".asset-tray").getByRole("button", { name: "Copper", exact: true }).click();
  await click("Apply to actor");
  const project = await read();
  assert.ok(JSON.stringify(project).length > 16 * 1024 * 1024);
  const image = Object.values(library(project))[0];
  assert.deepEqual(unpack(image.pixels, Uint8Array), new Uint8Array(decode(file.buffer).data));
  validateProject(project, { publish: true });
  await click("Save");
  await page.getByText("Saved to account").waitFor();
  await page.reload();
  await ready();
  assert.deepEqual(await read(), project);
  await page.locator("#back").click();
  await click("Publish");
  await page.getByRole("checkbox").check();
  await click("Publish now");
  const href = await page.getByRole("link", { name: "Share", exact: true }).getAttribute("href");
  await page.context().clearCookies();
  await page.goto(origin + href);
  const [source] = await Promise.all([page.waitForEvent("download"), click("Download source")]);
  await click("Play");
  const canvas = page.getByLabel("Playing project");
  await canvas.waitFor();
  for (let i = 0; i < 16; i++) {
    if (await visible(canvas, 0)) break;
    await page.waitForTimeout(150);
  }
  assert.ok(await visible(canvas, 0), "The isolated player should render the original sprite.");
  await page.context().addCookies([{ url: origin, name: "session", value: sessions.other }]);
  await page.goto(origin + "/?tab=mine");
  await click("Upload");
  await page.locator("dialog input[type=file]").setInputFiles(await source.path());
  await page.waitForFunction(
    () => document.querySelector("dialog input:not([type=file])")?.value === "Large artwork",
  );
  await page.getByRole("dialog").getByRole("button", { name: "Upload", exact: true }).click();
  await ready();
  assert.deepEqual(await read(), project);
});

test("Oversized strips offer a resized copy and cancel without editing the project", async (t) => {
  const { origin, page, read, ready, click } = await launch(t);
  await page.goto(origin + "/studio?view=game");
  await ready();
  await click("Assets");
  const before = await read();
  const strip = png("Strip.png", 10240, 80, green);
  const files = page.getByLabel("Asset files");
  for (const accept of [false, true]) {
    const prompt = page.waitForEvent("dialog");
    const loading = files.setInputFiles(strip);
    const dialog = await prompt;
    const message = dialog.message();
    if (accept) await dialog.accept();
    else await dialog.dismiss();
    await loading;
    assert.match(message, /10240 × 80.*8192 × 64/);
    if (!accept) {
      await page.getByText("Image import canceled.", { exact: true }).waitFor();
      assert.deepEqual(await read(), before);
    }
  }
  await page.locator(".asset-tray").getByRole("button", { name: "Strip", exact: true }).waitFor();
  const image = Object.values(library(await read())).find((item) => item.name === "Strip");
  assert.deepEqual([image.width, image.height], [8192, 64]);
});
