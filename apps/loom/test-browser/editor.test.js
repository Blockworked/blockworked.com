import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { chromium } from "playwright";

const port = Number(process.env.LOOM_TEST_PORT ?? 8796);
assert.ok(Number.isInteger(port) && port > 0 && port < 65536);
const url = `http://127.0.0.1:${port}/code?standalone=1`;
const hardware = process.env.LOOM_WEBGPU === "1";
const headed = process.env.LOOM_HEADED === "1";
const key = "blockloom.draft.v1";

async function launch(t) {
  const browser = await chromium.launch({
    headless: !headed,
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    ignoreDefaultArgs: ["--enable-unsafe-swiftshader"],
    args: hardware
      ? [
          "--enable-features=Vulkan",
          "--use-angle=vulkan",
          headed ? "--ozone-platform=wayland" : "--disable-vulkan-surface",
        ]
      : ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--disable-webgpu"],
  });
  t.after(() => browser.close());
  return browser;
}

async function editor(t, height) {
  const browser = await launch(t);
  const page = await browser.newPage({ viewport: { width: 1120, height }, colorScheme: "dark" });
  const errors = new Set();
  page.on("pageerror", (error) => errors.add(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.add(message.text().slice(0, 300));
  });
  const draft = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
  async function ready() {
    await page.locator('[data-editor="ready"] canvas').waitFor();
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
  }
  async function drag(x, y, toX, toY) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(toX, toY, { steps: 12 });
    await page.mouse.up();
  }
  async function changed(action) {
    const before = await page.evaluate((k) => localStorage.getItem(k), key);
    await action();
    await page.waitForFunction(([k, old]) => localStorage.getItem(k) !== old, [key, before], {
      timeout: 5000,
    });
    await ready();
    return draft();
  }
  const player = (d) => d.project.actors[0].strands;
  const click = (x) => changed(() => page.mouse.click(x, 23));

  await page.goto(url);
  await ready();
  return { page, ready, errors, draft, player, click, drag, changed };
}

test("edit the GPUI canvas, save, reload and export", async (t) => {
  const { page, ready, errors, draft, player, click, drag, changed } = await editor(t, 760);
  const backend = await page.locator("canvas").evaluate(async (canvas) => {
    const gpu = canvas.getContext("webgpu");
    if (!gpu) return { renderer: "WebGL2" };
    const adapter = await navigator.gpu.requestAdapter();
    const { vendor, architecture, isFallbackAdapter } = adapter.info;
    return {
      renderer: "WebGPU",
      vendor,
      architecture,
      isFallbackAdapter,
      format: gpu.getConfiguration().format,
      preferred: navigator.gpu.getPreferredCanvasFormat(),
    };
  });
  t.diagnostic(JSON.stringify(backend));
  assert.equal(backend.renderer, hardware ? "WebGPU" : "WebGL2");
  if (hardware) {
    assert.equal(backend.isFallbackAdapter, false);
    assert.equal(backend.format, backend.preferred);
  }
  await page.bringToFront();
  await page.mouse.click(730, 340);
  await ready();
  const first = await changed(() => drag(112, 183, 531, 179));
  assert.equal(player(first)[0].instructions[0].kind.type, "WhenStarted");
  await page.mouse.click(35, 225);
  await ready();
  const second = await changed(() => drag(112, 155, 531, 230));
  assert.equal(player(second)[0].instructions[1].kind.type, "Move");
  await page.mouse.dblclick(618, 230);
  await page.keyboard.press("Control+a");
  await page.keyboard.type("42");
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    (k) =>
      JSON.parse(localStorage.getItem(k)).project.actors[0].strands[0].instructions[1].kind.steps.value ===
      42,
    key,
  );
  await ready();
  const edited = await draft();
  if (process.env.LOOM_SCREENSHOT) await page.screenshot({ path: process.env.LOOM_SCREENSHOT });
  const undone = await click(850);
  assert.notDeepEqual(player(undone), player(edited));
  assert.deepEqual(player(await click(850)), player(edited));
  const ground = await click(200);
  assert.equal(ground.selected_actor, ground.project.actors[1].id);
  assert.deepEqual(ground.project.actors[1].strands, []);
  await page.reload();
  await ready();
  assert.deepEqual(await draft(), ground);
  const restored = await click(125);
  assert.deepEqual(restored, edited);

  const [file] = await Promise.all([page.waitForEvent("download"), page.mouse.click(937, 23)]);
  assert.equal(file.suggestedFilename(), "Untitled.blockloom");
  assert.deepEqual(JSON.parse(await readFile(await file.path(), "utf8")), edited.project);
  if (process.env.LOOM_EXPORT) await file.saveAs(process.env.LOOM_EXPORT);
  assert.deepEqual([...errors], []);

  // A second writer or an unreadable save must never silently lose the draft.
  await page.evaluate((k) => localStorage.setItem(k, "broken"), key);
  await page.mouse.click(200, 23);
  await ready();
  assert.equal(await page.evaluate((k) => localStorage.getItem(k), key), "broken");
  await page.reload();
  await page.locator("#status.error").waitFor();
  assert.match(await page.locator("#status").innerText(), /Unreadable draft/);
  assert.equal(await page.evaluate((k) => localStorage.getItem(k), key), "broken");
});

test("create, use, reopen and edit a custom block", async (t) => {
  const { page, ready, errors, draft, player, click, drag, changed } = await editor(t, 900);
  async function press(x, y, button = "left") {
    await page.mouse.click(x, y, { button });
    await ready();
  }
  await press(32, 748); // Custom
  await press(186, 123); // Make a Block
  await page.keyboard.type("Glide");
  await press(401, 632); // Input
  await page.keyboard.type("speed");
  const created = await changed(() => press(879, 789));
  const [definition] = created.project.actors[0].block_defs;
  assert.equal(definition.pieces[0].text, "Glide");
  assert.equal(definition.pieces[1].name, "speed");
  assert.deepEqual(player(created)[0].instructions[0].kind, { type: "BlockHeader", block_id: definition.id });
  const used = await changed(() => drag(114, 170, 491, 312));
  const call = player(used)[1].instructions[0].kind;
  assert.equal(call.type, "CallBlock");
  assert.equal(call.block_id, definition.id);
  assert.equal(call.args.length, 1);
  await page.reload();
  await ready();
  assert.deepEqual(await draft(), used);
  await press(639, 102, "right");
  await press(702, 124); // Edit block
  await page.keyboard.type("Slide");
  const renamed = await changed(() => press(879, 789));
  const [updated] = renamed.project.actors[0].block_defs;
  assert.equal(updated.id, definition.id);
  assert.equal(updated.pieces[0].text, "Slide");
  assert.deepEqual(player(renamed)[1].instructions[0].kind, call);
  assert.deepEqual(await click(850), used);
  assert.deepEqual(await click(850), renamed);

  // Adding a branch converts existing calls and preserves their inputs.
  await press(639, 102, "right");
  await press(702, 124);
  await press(621, 630);
  await page.keyboard.type("body");
  const branched = await changed(() => press(879, 789));
  const converted = player(branched)[1].instructions[0].kind;
  assert.equal(converted.type, "BranchCallBlock");
  assert.equal(converted.block_id, definition.id);
  assert.deepEqual(converted.args, call.args);
  assert.equal(converted.branches.length, 1);

  // Pan until the next header would be outside the viewport. The editor
  // should bring it into view so its context menu works at the center.
  await drag(405, 545, 1025, 545);
  await press(32, 748);
  await press(186, 123);
  await page.keyboard.type("Spin");
  const added = await changed(() => press(879, 789));
  assert.equal(added.project.actors[0].block_defs.length, 2);
  await page.waitForTimeout(550);
  await press(711, 474, "right");
  await press(780, 496);
  await page.keyboard.type("Turn");
  const visible = await changed(() => press(879, 789));
  assert.equal(visible.project.actors[0].block_defs[1].pieces[0].text, "Turn");
  assert.deepEqual([...errors], []);
});

// Opt in to timing on a real adapter. Instrument only the isolated test page.
// Callback time includes GPUI work through submission, not display latency.
test("profile WebGPU canvas gestures", { skip: process.env.LOOM_PROFILE !== "1" }, async (t) => {
  assert.ok(hardware, "Set LOOM_WEBGPU=1 to profile the hardware renderer");
  const browser = await launch(t);
  const page = await browser.newPage({ viewport: { width: 1906, height: 926 }, colorScheme: "dark" });
  await page.addInitScript(() => {
    const queue = GPUQueue.prototype;
    const { writeBuffer, submit } = queue;
    const raf = window.requestAnimationFrame.bind(window);
    let bytes = 0;
    let submitted = false;
    window.framesDrawn = [];
    queue.writeBuffer = function (buffer, offset, data, start = 0, size) {
      const stride = data.BYTES_PER_ELEMENT ?? 1;
      bytes += size === undefined ? data.byteLength - start * stride : size * stride;
      return writeBuffer.apply(this, arguments);
    };
    queue.submit = function () {
      submitted = true;
      return submit.apply(this, arguments);
    };
    window.requestAnimationFrame = (callback) =>
      raf((timestamp) => {
        const start = performance.now();
        callback(timestamp);
        if (submitted) {
          window.framesDrawn.push({ ms: performance.now() - start, bytes });
          submitted = false;
          bytes = 0;
        }
      });
  });
  async function settled() {
    await page.locator('[data-editor="ready"] canvas').waitFor();
    await page.waitForTimeout(500);
  }
  async function measure(label, x, y) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 18, y + 18, { steps: 5 });
    await page.evaluate(() => {
      window.framesDrawn.length = 0;
    });
    await page.mouse.move(x + 360, y + 160, { steps: 60 });
    await page.mouse.up();
    const samples = await page.evaluate(() => window.framesDrawn.slice(2));
    assert.ok(samples.length >= 20, label + " did not produce enough frames");
    const quantile = (field, q) =>
      samples.map((v) => v[field]).sort((a, b) => a - b)[Math.floor(samples.length * q)];
    t.diagnostic(
      JSON.stringify({
        label,
        frames: samples.length,
        medianMs: +quantile("ms", 0.5).toFixed(2),
        p95Ms: +quantile("ms", 0.95).toFixed(2),
        medianBufferBytes: quantile("bytes", 0.5),
      }),
    );
  }
  await page.goto(url);
  await settled();
  const gpu = await page
    .locator("canvas")
    .evaluate((canvas) => canvas.getContext("webgpu")?.getConfiguration().format);
  assert.ok(gpu);
  t.diagnostic("Canvas format " + gpu);
  await measure("empty pan", 980, 510);
  await measure("palette drag", 112, 183);
  await page.mouse.click(1868, 839);
  await settled();
  await measure("zoomed out pan", 980, 510);

  // Use an actual dropped stack as the template in both project views.
  await page.evaluate((k) => {
    const draft = JSON.parse(localStorage.getItem(k));
    const actor = draft.project.actors[0];
    const [stack] = actor.strands;
    const id = () => crypto.randomUUID().replaceAll("-", "");
    actor.strands = Array.from({ length: 112 }, (_, i) => ({
      ...stack,
      id: id(),
      x: (i % 8) * 202,
      y: Math.floor(i / 8) * 72,
      instructions: [{ ...stack.instructions[0], id: id() }],
    }));
    draft.project.scenes[0].actors[0].strands = actor.strands;
    localStorage.setItem(k, JSON.stringify(draft));
  }, key);
  await page.reload();
  await settled();
  await measure("112 stacks pan", 320, 60);
  await measure("112 stacks drag", 744, 265);
  const moved = await page.evaluate(
    (k) => JSON.parse(localStorage.getItem(k)).project.actors[0].strands[0],
    key,
  );
  assert.ok(moved.x !== 0 || moved.y !== 0, "expected the first stack to move");

  await page.evaluate((k) => {
    const draft = JSON.parse(localStorage.getItem(k));
    const actor = draft.project.actors[0];
    const [header] = actor.strands[0].instructions;
    const steps = Array.from({ length: 500 }, () => ({
      id: crypto.randomUUID().replaceAll("-", ""),
      kind: { type: "Move", steps: { kind: "Number", value: 10 } },
    }));
    actor.strands = [{ ...actor.strands[0], x: 0, y: 0, instructions: [header, ...steps] }];
    draft.project.scenes[0].actors[0].strands = actor.strands;
    localStorage.setItem(k, JSON.stringify(draft));
  }, key);
  await page.reload();
  await settled();
  await measure("500 steps pan", 980, 510);
});

test("drag a multiplayer reporter from Events, change the key and the player and reload", async (t) => {
  const { page, ready, errors, draft, drag, changed } = await editor(t, 920);
  const reporter = (state) => state.project.actors[0].floating_values[0].value;
  await page.mouse.click(135, 72);
  await page.keyboard.type("player", { delay: 40 });
  await ready();
  const initial = reporter(await changed(() => drag(112, 322, 512, 193)));
  assert.equal(initial.op, "PlayerKeyDown");
  assert.deepEqual(
    initial.args.map((a) => a.value),
    [2, "right arrow"],
  );
  await page.mouse.click(624, 193);
  await ready();
  const withSpace = reporter(await changed(() => page.mouse.click(607, 365)));
  assert.equal(withSpace.args[1].value, "space");
  await page.mouse.dblclick(539, 194);
  await page.keyboard.press("Control+a");
  await page.keyboard.press("1");
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    (k) => JSON.parse(localStorage.getItem(k)).project.actors[0].floating_values[0].value.args[0].value === 1,
    key,
  );
  await page.reload();
  await ready();
  assert.deepEqual(
    reporter(await draft()).args.map((a) => a.value),
    [1, "space"],
  );
  assert.deepEqual([...errors], []);
});
