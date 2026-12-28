import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { local } from "../scripts/local.js";
import { engineFiles } from "../scripts/stage-engine.mjs";

// Set LOOM_SOFTWARE_GPU where headless Chromium leaves a WebGPU canvas blank.
export const gpuOptions = {
  executablePath: process.env.CHROMIUM || "/usr/bin/chromium",
  ignoreDefaultArgs: ["--enable-unsafe-swiftshader"],
  args: process.env.LOOM_SOFTWARE_GPU
    ? [
        "--enable-unsafe-webgpu",
        "--enable-features=Vulkan",
        "--use-vulkan=swiftshader",
        "--use-webgpu-adapter=swiftshader",
        "--use-angle=swiftshader",
      ]
    : ["--enable-gpu", "--enable-features=Vulkan", "--use-angle=vulkan"],
};

export const shell = process.env.BLOCKLOOM_SHELL;

// Has the matching desktop shell build a one-scene 2D game for the web.
// `project` and `components` add to its files, and `files` are more by path.
export function exportGame(dir, { name, project, components = [], actors, files = {} }) {
  const root = join(dir, "source");
  const path = "assets/scenes/main.blockscene";
  mkdirSync(join(root, "assets/scenes"), { recursive: true });
  const saved = {
    name,
    id: name.toLowerCase() + "-test",
    ...project,
    scenes: [{ id: "main", name: "Main", path, mode: "TwoD" }],
    active_scene: "main",
    default_scene: "main",
  };
  const scene = {
    id: "main",
    name: "Main",
    components: [{ component: "Dimension", mode: "TwoD" }, ...components],
    actors,
  };
  writeFileSync(join(root, "project.blockloom"), JSON.stringify(saved));
  writeFileSync(join(root, path), JSON.stringify(scene));
  for (const [file, data] of Object.entries(files)) writeFileSync(join(root, file), data);
  execFileSync(shell, ["--no-state"], {
    input: [
      "open-project path=" + JSON.stringify(root),
      "build-game path=" + JSON.stringify(dir) + " target=wasm32-unknown-unknown streamScenes=true",
      "exit",
      "",
    ].join("\n"),
    env: { ...process.env, BLOCKLOOM_DATA_DIR: join(dir, "data"), XDG_CONFIG_HOME: join(dir, "config") },
  });
  return join(dir, name + " (Web)");
}

export async function stageEngine(mf, build) {
  const bucket = await mf.getR2Bucket("PROJECTS", "loom");
  for (const [key, data] of engineFiles(build)) await bucket.put(key, data);
  const { player } = JSON.parse(readFileSync(join(build, "scenes.json")));
  await bucket.put("engines/current.json", JSON.stringify(player));
  return bucket;
}

export async function hostedSite(t, build) {
  const { origin, sessions, mf, close } = await local();
  t.after(close);
  const bucket = await stageEngine(mf, build);
  const cookie = "session=" + sessions.creator;
  const { csrf } = await (await fetch(origin + "/api/session", { headers: { cookie } })).json();
  async function upload(path, body, method = "POST") {
    const binary = Buffer.isBuffer(body);
    const res = await fetch(origin + "/api/" + path, {
      method: binary ? "PUT" : method,
      headers: {
        cookie,
        origin,
        "x-loom-csrf": csrf,
        "content-type": binary ? "application/octet-stream" : "application/json",
      },
      body: binary ? body : JSON.stringify(body),
    });
    const result = await res.json();
    assert.ok(res.ok, result.error);
    return result;
  }
  async function register(dir, previous) {
    const manifest = JSON.parse(readFileSync(join(dir, "scenes.json")));
    const { upload: id } = await upload("builds", manifest);
    for (const { file } of [manifest.opening, ...Object.values(manifest.scenes).map((s) => s.part)]) {
      await upload("builds/" + id + "/" + file, readFileSync(join(dir, file)));
    }
    const saved = await upload(
      previous ? "projects/" + previous.id : "projects",
      {
        title: "Test",
        kind: "game",
        ...(previous ? { revision: previous.revision } : { requestId: randomUUID() }),
        upload: id,
        build: manifest,
      },
      previous ? "PUT" : "POST",
    );
    const release = await upload("projects/" + saved.id + "/publish", {
      revision: saved.revision,
      shareBuild: true,
    });
    return { ...saved, url: origin + "/?game=" + saved.id, share: origin + "/?share=" + release.id };
  }
  return { register, origin, sessions, bucket };
}
