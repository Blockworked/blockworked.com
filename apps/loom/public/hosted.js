import { hostedInput } from "./hosted-input.js";
import { touchKeys } from "./hosted-controls.js";

async function openCache(name) {
  try {
    return await globalThis.caches?.open(name);
  } catch {
    return null;
  }
}

// Large Wasm bundles can exceed the HTTP cache entry limit.
async function cachedEngine(path, options) {
  const cache = await openCache("loom-engines-v1");
  if (cache && options.cache !== "reload") {
    const hit = await cache.match(path).catch(() => null);
    if (hit) return hit;
  }
  const response = await fetch(path, options);
  if (cache && response.ok) {
    const copy = response.clone();
    cache
      .put(path, copy)
      .then(async () => {
        const keys = await cache.keys();
        await Promise.all(keys.slice(0, -2).map((key) => cache.delete(key)));
      })
      .catch(() => {});
  }
  return response;
}

// Draft bytes live only as long as the current page's project.
const previews = new WeakMap();

async function remember(cache, key, response) {
  await cache.put(key, response);
  const keys = (await cache.keys()).reverse();
  let bytes = 0;
  for (const [i, request] of keys.entries()) {
    bytes += Number(new URL(request.url).searchParams.get("bytes"));
    if (i >= 256 || bytes > 256 * 1024 * 1024) await cache.delete(request);
  }
}

async function gamePart(item, draft, part, path, options) {
  const key = path + "&bytes=" + part.bytes;
  if (draft && !previews.has(item)) previews.set(item, new Map());
  const preview = previews.get(item);
  const cache = draft ? null : await openCache("loom-games-v1");
  let hit;
  if (options.cache !== "reload") {
    hit = draft ? preview.get(key) : await cache?.match(key).catch(() => null);
  }
  const etag = '"' + part.file + '"';
  const response = await fetch(path, {
    ...options,
    cache: "no-store",
    headers: hit ? { "If-None-Match": etag } : {},
  });
  if (hit && response.status === 304) return draft ? new Response(hit) : hit;
  if (response.ok && response.headers.get("ETag") === etag) {
    if (draft) {
      response
        .clone()
        .blob()
        .then((blob) => {
          if (blob.size === part.bytes) preview.set(key, blob);
        })
        .catch(() => {});
    } else if (cache) {
      remember(cache, key, response.clone()).catch(() => {});
    }
  }
  return response;
}

// The frame can ask only for files in the revision that opened it.
export function playHosted(scene, item, draft, signal, ready, failed, retrying, saves, report) {
  const build = item.rayPlayer ? { ...item.build, player: item.rayPlayer } : item.build;
  const engine = build.player.file;
  if (!/^player-[a-f0-9]{64}\.pack$/.test(engine)) throw Error("Unknown player. Rebuild the game.");
  const player = "/api/engines/" + engine;
  const base = "/api/" + (draft ? "projects/" : "shared/") + encodeURIComponent(item.id) + "/";
  const files = new Map([[engine, { path: player }]]);
  for (const part of [build.opening, ...Object.values(build.scenes).map((s) => s.part)]) {
    const { file } = part;
    if (!/^(opening|scene)-[a-f0-9]{64}\.pack$/.test(file))
      throw Error("Invalid game part. Rebuild the game.");
    files.set(file, { path: base + file + "?revision=" + item.revision, part });
  }
  const frame = document.createElement("iframe");
  frame.title = item.title;
  frame.setAttribute("aria-label", "Playing project");
  frame.sandbox = "allow-scripts allow-pointer-lock";
  frame.allow = "autoplay; gamepad; focus-without-user-activation *";
  frame.src = player + "/frame";
  const { port1, port2 } = new MessageChannel();
  const input = hostedInput(scene, frame, port1, signal);
  let connected = false;
  let controls = false;
  const timeout = setTimeout(() => failed("Player unavailable. Retry the download."), 30000);
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timeout);
      port1.close();
      frame.remove();
    },
    { once: true },
  );
  frame.onload = () => {
    if (!signal.aborted) frame.contentWindow.postMessage({ ...build, graphics: item.graphics }, "*", [port2]);
    frame.onload = null;
  };
  port1.onmessage = async ({ data, ports }) => {
    if (signal.aborted) return;
    if (data === "escape") item.stopPreview?.();
    if (typeof data === "string") input(data);
    if (data === "touch-keys" && !controls && navigator.maxTouchPoints) {
      controls = true;
      return touchKeys(scene, frame, port1, signal, item.exampleId);
    }
    if (data === "started") {
      if (!connected) report("This player only keeps saves until you stop the game.");
      return ready();
    }
    if (data === "saves" && ports.length === 1 && !connected) {
      connected = true;
      const port = ports[0];
      signal.addEventListener("abort", () => port.close(), { once: true });
      try {
        const initial = await saves.read();
        if (signal.aborted) return;
        port.onmessage = async ({ data }) => {
          try {
            await saves.write(data?.key, data?.value);
          } catch {
            report("Progress could not be saved. Free browser storage or reduce saved data.");
          }
        };
        port.postMessage(Object.fromEntries(initial));
      } catch {
        report("Could not load saves. Allow site storage and reload. Progress is temporary.");
        port.postMessage({});
      }
      return;
    }
    if (data === "listening") return clearTimeout(timeout);
    if (data?.problem) return failed(String(data.problem).slice(0, 300));
    const { path, part } = files.get(data?.file) || {};
    if (!path || ports.length !== 1) return;
    const port = ports[0];
    const controller = new AbortController();
    port.onmessage = () => controller.abort();
    try {
      const options = {
        signal: AbortSignal.any([signal, controller.signal]),
        redirect: "error",
        cache: data.retry || retrying ? "reload" : "default",
      };
      if (item.opening && part === build.opening) {
        const stream = item.opening.stream();
        return port.postMessage(stream, [stream]);
      }
      const res = part ? await gamePart(item, draft, part, path, options) : await cachedEngine(path, options);
      if (!res.ok) throw Error();
      port.postMessage(res.body, [res.body]);
    } catch {
      port.postMessage(null);
    }
  };
  scene.replaceChildren(frame);
  frame.focus({ preventScroll: true });
  if (draft) return () => new Promise((resolve, reject) => {
    const pair = new MessageChannel();
    const fail = () => {
      pair.port1.close();
      reject(Error("Could not capture a thumbnail. Try again while playing."));
    };
    const timeout = setTimeout(fail, 3000);
    pair.port1.onmessage = ({ data }) => {
      clearTimeout(timeout);
      pair.port1.close();
      if (signal.aborted || !(data instanceof Uint8ClampedArray) || data.length !== 640 * 360 * 4) return fail();
      resolve(data);
    };
    port1.postMessage("thumbnail", [pair.port2]);
  });
}
