// Large Wasm bundles can exceed the HTTP cache entry limit.
async function cachedEngine(path, options) {
  const cache = await globalThis.caches?.open("loom-engines-v1").catch(() => null);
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

// The frame can ask only for files in the revision that opened it.
export function playHosted(scene, item, draft, signal, ready, failed, retrying, saves, report) {
  const build = item.build;
  const engine = build.player.file;
  if (!/^player-[a-f0-9]{64}\.pack$/.test(engine)) throw Error("Unknown player. Rebuild the game.");
  const player = "/api/engines/" + engine;
  const base = "/api/" + (draft ? "projects/" : "shared/") + encodeURIComponent(item.id) + "/";
  const files = new Map([[engine, player]]);
  for (const { file } of [build.opening, ...Object.values(build.scenes).map((s) => s.part)]) {
    if (!/^(opening|scene)-[a-f0-9]{64}\.pack$/.test(file))
      throw Error("Invalid game part. Rebuild the game.");
    files.set(file, base + file + "?revision=" + item.revision);
  }
  const frame = document.createElement("iframe");
  frame.title = item.title;
  frame.sandbox = "allow-scripts allow-pointer-lock";
  frame.allow = "autoplay; gamepad; focus-without-user-activation *";
  frame.src = player + "/frame";
  const { port1, port2 } = new MessageChannel();
  let connected = false;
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
    if (!signal.aborted) frame.contentWindow.postMessage(build, "*", [port2]);
    frame.onload = null;
  };
  port1.onmessage = async ({ data, ports }) => {
    if (signal.aborted) return;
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
    const path = files.get(data?.file);
    if (!path || ports.length !== 1) return;
    const port = ports[0];
    const controller = new AbortController();
    port.onmessage = () => controller.abort();
    try {
      const res = await (path === player ? cachedEngine : fetch)(path, {
        signal: AbortSignal.any([signal, controller.signal]),
        redirect: "error",
        cache: data.retry || retrying ? "reload" : "default",
      });
      if (!res.ok) throw Error();
      port.postMessage(res.body, [res.body]);
    } catch {
      port.postMessage(null);
    }
  };
  scene.replaceChildren(frame);
}
