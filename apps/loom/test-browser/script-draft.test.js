import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { launch } from "./studio-session.js";

test("Rust draft stays local through find, replace, undo, jumping, export and discard", async (t) => {
  const { origin, page, click, read, ready } = await launch(t);
  await page.goto(origin + "/studio?view=game");
  await ready();
  const before = await read();
  await click("Assets");
  await click("Rust script");
  const dialog = page.getByRole("dialog", { name: "Rust script" });
  const editor = dialog.getByLabel("Rust source");
  const original = '// 🌱.φ\r\nlet two = ".φ";\r\n';
  const sent = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") sent.push(r.url());
  });
  await dialog
    .getByLabel("Rust file")
    .setInputFiles({ name: "steps.rs", mimeType: "text/plain", buffer: Buffer.from(original) });
  await page.waitForFunction(() => document.querySelector("#script-draft textarea").value.startsWith("//"));
  await editor.press("Control+f");
  const query = dialog.getByLabel("Find text");
  await query.fill(".φ");
  const range = () => editor.evaluate((s) => [s.selectionStart, s.selectionEnd]);
  assert.deepEqual(await range(), [5, 7]);
  await query.press("Shift+Enter");
  assert.deepEqual(await range(), [19, 21]);
  await query.press("Enter");
  assert.deepEqual(await range(), [5, 7]);
  await dialog.getByLabel("Replace with").fill("$&");
  await click("Replace all");
  assert.equal(
    await editor.inputValue(),
    original.replaceAll("\r", "").replaceAll(".φ", () => "$&"),
  );
  await editor.press("Control+z");
  assert.equal(await editor.inputValue(), original.replaceAll("\r", ""));
  await editor.press("Control+g");
  const go = dialog.getByLabel("Line and column");
  await go.fill("1:5");
  await go.press("Enter");
  assert.deepEqual(await range(), [5, 5]);
  await editor.press("Control+f");
  await query.fill(".φ");
  await click("Replace");
  await click("Close");
  await click("Keep editing");
  const [download] = await Promise.all([page.waitForEvent("download"), editor.press("Control+s")]);
  assert.equal(download.suggestedFilename(), "steps.rs");
  assert.equal(
    await readFile(await download.path(), "utf8"),
    original.replace(".φ", () => "$&"),
  );
  await editor.fill("not exported");
  await click("Close");
  await click("Discard");
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await read(), before);
  assert.deepEqual(sent, []);
});
