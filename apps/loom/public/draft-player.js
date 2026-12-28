import { api } from "./ui.js";
import { playHosted } from "./hosted.js";
import { projectBuild } from "./project-build.js";

// Pack a private copy locally. Only the registered engine is downloaded.
export async function playDraft(container, source, signal, ready, failed, stopPreview) {
  try {
    const title = source.name || "Game preview";
    const [{ data, build }, player] = await Promise.all([projectBuild(source), api("engines/current")]);
    build.player = player;
    if (signal.aborted) return;
    const scene = document.createElement("div");
    scene.className = "draft-player";
    container.append(scene);
    signal.addEventListener("abort", () => scene.remove(), { once: true });
    const item = { title, opening: data, build, stopPreview };
    const saves = { read: async () => new Map(), write: async () => {} };
    playHosted(
      scene,
      item,
      true,
      signal,
      ready,
      (message) => failed(Error(message)),
      false,
      saves,
      () => {},
    );
  } catch (error) {
    if (!signal.aborted) failed(error);
  }
}
