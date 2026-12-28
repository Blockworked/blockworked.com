import assert from "node:assert/strict";
import { join } from "node:path";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";

import { gpuOptions, stageEngine } from "./hosted-fixture.js";

export async function launch(t, options) {
  const { origin, close, sessions, db, mf } = await local(0, options);
  let browser;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      await close();
    }
  });
  const build = process.env.LOOM_TEST_BUILD;
  if (build) await stageEngine(mf, build);
  browser = await chromium.launch(build ? gpuOptions : {
    executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
    args: [
      "--enable-unsafe-swiftshader",
      "--use-angle=swiftshader",
      ...(process.env.LOOM_3D_WEBGPU
        ? ["--enable-unsafe-webgpu", "--enable-features=Vulkan", "--use-vulkan=swiftshader"]
        : ["--disable-webgpu"]),
    ],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  const page = await context.newPage();
  // Allow a separately staged bundle without replacing the developer's public assets.
  if (process.env.LOOM_TEST_WEB_DIR) {
    for (const file of ["blockloom_web.js", "blockloom_web.bin"]) {
      await context.route(origin + "/" + file, (route) =>
        route.fulfill({
          path: join(process.env.LOOM_TEST_WEB_DIR, file),
          contentType: file.endsWith(".js") ? "text/javascript" : "application/octet-stream",
        }),
      );
    }
  }
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on("pageerror", (e) => {
    console.error(e.message);
    errors.push(e.message);
  });
  page.on("console", (m) => {
    if (options?.expectedConsoleError?.(m)) return;
    if (m.type() === "error" || m.text().includes("valid CSS color")) errors.push(m.text().slice(0, 200));
  });
  t.after(() => assert.deepEqual(errors, []));
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const read = () => page.evaluate(() => JSON.parse(window.loomWorkspace.read()).project);
  const ready = () => page.frameLocator("#code-frame").locator("[data-editor=ready] canvas").waitFor();
  return { origin, sessions, db, page, click, read, ready };
}
