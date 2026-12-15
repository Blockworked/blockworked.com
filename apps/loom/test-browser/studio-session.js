import assert from "node:assert/strict";
import { chromium } from "playwright";
import { local } from "../scripts/local.js";

export async function launch(t) {
  const { origin, close, sessions } = await local();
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on("pageerror", (e) => {
    console.error(e.message);
    errors.push(e.message);
  });
  page.on("console", (m) => {
    if (m.type() === "error" || m.text().includes("valid CSS color")) errors.push(m.text().slice(0, 200));
  });
  t.after(() => assert.deepEqual(errors, []));
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const read = () => page.evaluate(() => JSON.parse(window.loomWorkspace.read()).project);
  const ready = () => page.frameLocator("#code-frame").locator("[data-editor=ready] canvas").waitFor();
  return { origin, sessions, page, click, read, ready };
}
