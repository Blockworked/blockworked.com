import { measure, withinBudget, parts, joinMedia } from "./media.js";
import { documentBytes } from "./limits.js";
import { icon } from "./icons.js";
export const localKey = "blockloom.draft.v1";
export const $ = (selector) => document.querySelector(selector);
export function element(tag, name, ...children) {
  const el = document.createElement(tag);
  if (name) el.className = name;
  el.append(...children);
  return el;
}
export function button(label, glyph, fn, style = "") {
  const el = element("button", style, icon(glyph), label);
  el.type = "button";
  el.addEventListener("click", async () => {
    el.disabled = true;
    try {
      await fn();
    } catch (error) {
      notice(error.message ?? String(error));
    } finally {
      el.disabled = false;
    }
  });
  return el;
}
export function link(label, glyph, href, style = "") {
  const el = element("a", style, icon(glyph), label);
  el.href = href;
  return el;
}
let timer;
export function notice(message) {
  const box = $("#notice");
  box.textContent = message;
  box.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (box.hidden = true), 7000);
}
let session;
const multipart = new WeakSet();
export const hasParts = (result) => multipart.has(result);
export async function api(path, method = "GET", data, { reuse = false, progress } = {}) {
  let uploading = false;
  if (data?.project && (method === "POST" || method === "PUT")) {
    const pack = measure(data.project);
    withinBudget(pack);
    uploading = pack.bytes > documentBytes;
    if (uploading && reuse && method === "PUT") {
      data = { ...data, project: pack.manifest, reuse: true };
    } else if (uploading) {
      const pages = [...parts(pack.media)];
      const { upload } = await api("uploads", "POST");
      for (const [index, chunks] of pages.entries()) {
        progress?.("Uploading " + (index + 1) + " of " + pages.length);
        await api("uploads/" + upload + "/" + index, "PUT", { chunks });
      }
      data = { ...data, project: pack.manifest, upload, parts: pages.length };
    }
  }
  progress?.("Saving…");
  const response = await fetch("/api/" + path, {
    method,
    headers: { "Content-Type": "application/json", "X-Loom-CSRF": session?.csrf ?? "" },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  if (!response.headers.get("content-type")?.includes("application/json"))
    throw new Error("Community unavailable. Check your connection and try again.");
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Request failed. Try again.");
  if (uploading || result.media) multipart.add(result);
  if (result.media && result.project) {
    joinMedia(result.project, result.media);
    delete result.media;
  }
  if (path === "session") session = result;
  return result;
}
export function exportFile(project) {
  const el = document.createElement("a");
  el.href = URL.createObjectURL(new Blob([JSON.stringify(project)], { type: "application/json" }));
  el.download = project.name.replace(/[^\w .-]/g, "_") + ".blockloom";
  el.click();
  setTimeout(() => URL.revokeObjectURL(el.href), 1000);
}

export const touchFirst = () => !!globalThis.matchMedia?.("(pointer: coarse)").matches;
const full = (stage) => document.fullscreenElement === stage || stage.classList.contains("filled");
// iPhones only put videos in fullscreen. There the stage covers the page instead.
function fill(stage, on) {
  stage.classList.toggle("filled", on);
  stage.dispatchEvent(new Event("fullscreenchange"));
}
export async function enterFullscreen(stage, landscape = false) {
  if (full(stage)) return;
  stage.dispatchEvent(new Event("gamefullscreen"));
  if (!document.fullscreenEnabled) return fill(stage, true);
  await stage.requestFullscreen();
  // Browsers release the orientation lock when fullscreen ends.
  if (landscape && touchFirst()) await screen.orientation?.lock?.("landscape").catch(() => {});
}
export async function exitFullscreen(stage) {
  if (document.fullscreenElement === stage) await document.exitFullscreen();
  else if (full(stage)) fill(stage, false);
}
export function addFullscreen(stage, controls, landscape = false) {
  const fullscreen = button("Fullscreen", "maximize", () =>
    full(stage) ? exitFullscreen(stage) : enterFullscreen(stage, landscape),
  );
  stage.addEventListener("fullscreenchange", () => {
    const active = full(stage);
    fullscreen.replaceChildren(icon(active ? "x" : "maximize"), active ? "Exit fullscreen" : "Fullscreen");
    stage.querySelector("canvas")?.focus({ preventScroll: true });
  });
  controls.append(fullscreen);
}
