// Operator tool. Use a trusted release build, never a creator upload.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

export function engineFiles(
  dir,
  core = fileURLToPath(new URL("../../../../Blockloom/blockloom-core/src/", import.meta.url)),
) {
  const { player } = JSON.parse(readFileSync(join(dir, "scenes.json")));
  if (!/^player-[a-f0-9]{64}\.pack$/.test(player.file)) throw Error("Invalid engine filename");
  const bytes = readFileSync(join(dir, player.file));
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (player.file !== "player-" + hash + ".pack" || player.bytes !== bytes.length)
    throw Error("Invalid engine digest");
  const template = readFileSync(join(core, "web_build.rs"), "utf8")
    .split('const TEMPLATE: &str = r##"')[1]
    .split('"##;')[0];
  const [page, script] = template.split('<script type="module">');
  const loader = readFileSync(join(core, "web_build/stream.js"), "utf8");
  const bridge = readFileSync(new URL("engine-bridge.js", import.meta.url), "utf8");
  if (!script.includes("// HOSTED_LOADER") || !script.includes("window.blockloomReady"))
    throw Error("Incompatible Web template");
  const html =
    page
      .replaceAll("{{TITLE}}", "Loom")
      .replace(/<link rel="icon".*?>/, "")
      .replace("{{DATA}}", "scenes.json") +
    '<script nonce="LOOM_NONCE">\n' +
    bridge +
    "\nasync function launch(fetch) {\n" +
    script.split("</script>")[0].replace("// HOSTED_LOADER", () => loader) +
    "\n}\n</script></body></html>";
  return new Map([
    ["engines/" + player.file, bytes],
    ["engines/" + player.file + ".html", html],
  ]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , build, out, core] = process.argv;
  if (!build || !out) throw Error("Supply a trusted Web export and staging directory");
  mkdirSync(join(out, "engines"), { recursive: true });
  for (const [key, data] of engineFiles(build, core)) writeFileSync(join(out, key), data);
}
