import assert from "node:assert/strict";
import test from "node:test";
import { launch } from "./studio-session.js";
import { validateProject } from "../src/validate.js";
import { library } from "../public/model-data.js";

function tone(frequency) {
  const rate = 8000,
    seconds = 2;
  const samples = Buffer.alloc(rate * seconds * 4);
  for (let i = 0; i < samples.length / 4; i++) {
    const wave = Math.round(Math.sin((i * 2 * Math.PI * frequency) / rate) * 6000);
    samples.writeInt16LE(wave, i * 4);
    samples.writeInt16LE(wave, i * 4 + 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF");
  header.writeUInt32LE(samples.length + 36, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples.length, 40);
  return { name: "Chord.wav", mimeType: "audio/wav", buffer: Buffer.concat([header, samples]) };
}

test("Import, preview, rename, replace and play a sound in Studio and the isolated player", async (t) => {
  const { origin, page, read, ready, click } = await launch(t);
  page.setDefaultTimeout(18000);
  await page.goto(origin + "/studio?view=game");
  await ready();
  await page.evaluate(() => {
    window.voices = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      const data = this.buffer.getChannelData(0);
      window.voices.push({ source: this, peak: data.reduce((x, n) => Math.max(x, n), 0) });
      return start.apply(this, args);
    };
  });
  const played = async (n) => {
    await page.waitForFunction((n) => window.voices.length >= n, n);
    await page.waitForFunction(() => window.voices.at(-1).source.context.state === "running");
    assert.ok(await page.evaluate(() => window.voices.at(-1).peak > 0.08));
  };
  const stopped = () => page.waitForFunction(() => window.voices.at(-1).source.context.state === "closed");
  await click("Assets");
  const tray = page.locator(".asset-tray");
  const button = (name) => tray.getByRole("button", { name, exact: true });
  await page.getByLabel("Asset files").setInputFiles(tone(220));
  await button("Chord").waitFor();
  await tray.getByText("Audio  /  2.00 s").waitFor();
  await button("Play sound").click();
  await played(1);
  await button("Stop sound").click();
  await stopped();
  await button("Add sound blocks").click();
  assert.ok(await button("Remove asset").isDisabled());
  const name = tray.getByLabel("Asset name");
  await name.fill("Bell");
  await name.press("Enter");
  const before = await read();
  assert.equal(before.actors[0].strands.at(-1).instructions[1].kind.sound.value, "Bell");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button("Reimport").click()]);
  await chooser.setFiles(tone(440));
  const old = Object.keys(library(before))[0];
  await page.waitForFunction(
    (id) =>
      !JSON.parse(window.loomWorkspace.read()).project.plugin_resources.some((r) =>
        Object.hasOwn(r.payload, id),
      ),
    old,
  );
  const project = await read();
  validateProject(project, { publish: true });
  assert.equal(Object.values(library(project))[0].name, "Bell");
  await click("Undo");
  assert.deepEqual(await read(), before);
  await click("Redo");
  await click("Assets");
  await click("Play");
  await played(2);
  await click("Pause");
  await page.waitForFunction(() => window.voices.at(-1).source.context.state === "suspended");
  await click("Resume");
  await played(2);
  await click("Stop");
  await stopped();
  await page.evaluate(async (project) => {
    const { playShared } = await import("/player.js");
    const root = document.createElement("div");
    root.style.cssText = "position:fixed;inset:0";
    document.body.append(root);
    window.stopTest = await playShared(root, project);
  }, project);
  await played(3);
  await page.evaluate(() => window.stopTest());
  await stopped();
  await page.reload();
  await ready();
  assert.deepEqual(await read(), project);
});
