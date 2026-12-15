import { $, localKey, notice, button, api, exportFile } from "./ui.js";
import { icon } from "./icons.js";
import { mountGame } from "./game.js";

const params = new URLSearchParams(location.search);
const id = params.get("id");
const example = id ? null : params.get("example");
const key = example ? "blockloom.example.v1." + example : localKey;
const code = $("#code-frame"),
  stage = $("#stage");
let saved,
  raw,
  info,
  game,
  account,
  gameChanged = false,
  active,
  modulePromise;
const draft = () => JSON.parse(raw);
const dirty = () => id && raw !== saved;

function status() {
  $("#saved").textContent = !id ? "Saved in this browser" : dirty() ? "Unsaved changes" : "Saved to account";
}

// Account projects never enter the anonymous draft slot. A local draft is
// copied to the account only by the explicit Save to account action.
function write(next) {
  if (!id) {
    if (localStorage.getItem(key) !== raw)
      throw new Error("Another tab changed this draft. Reload before editing.");
    localStorage.setItem(key, next);
  }
  raw = next;
  status();
}
window.loomWorkspace = { read: () => raw, write };
window.addEventListener("beforeunload", (event) => {
  if (dirty()) {
    event.preventDefault();
    event.returnValue = true;
  }
});

async function save() {
  const snapshot = raw;
  const { project } = JSON.parse(snapshot);
  const result = await api(id ? "projects/" + id : "projects", id ? "PUT" : "POST", {
    project,
    title: info.title,
    kind: info.kind,
    description: info.description,
    revision: info.revision,
  });
  if (!id) {
    if (snapshot === raw) location.assign("/studio?id=" + result.id + "&view=" + active);
    else notice("Saved a copy to My projects. Your newer changes are still in this browser.");
    return;
  }
  info.revision = result.revision;
  saved = snapshot;
  status();
}

async function loadPreview() {
  const wasm = await import("./blockloom_web.js");
  const response = await fetch("/blockloom_web.bin");
  if (!response.ok) throw new Error("Player unavailable. Reload and try again.");
  const body = response.body.pipeThrough(new DecompressionStream("gzip"));
  await wasm.default({
    module_or_path: new Response(body, { headers: { "Content-Type": "application/wasm" } }),
  });
  return wasm.Preview;
}

async function startPreview(project) {
  modulePromise ??= loadPreview().catch((e) => {
    modulePromise = null;
    throw e;
  });
  const Preview = await modulePromise;
  const vm = new Preview(JSON.stringify(project));
  return {
    step: (seconds, keys) => JSON.parse(vm.step(seconds, JSON.stringify(keys))),
    destroy: () => vm.free(),
  };
}

async function switchView(view) {
  if (view === active) return;
  const isGame = view === "game";
  $("#loading").hidden = true;
  code.hidden = isGame;
  stage.hidden = !isGame;
  for (const name of ["game", "code"])
    $("#" + name + "-tab").setAttribute("aria-pressed", String(view === name));
  params.set("view", view);
  history.replaceState(null, "", "?" + params);
  active = view;
  if (isGame) {
    if (game) game.refresh();
    else
      game = await mountGame(stage, {
        getDraft: draft,
        startPreview,
        commit(next) {
          write(JSON.stringify(next));
          gameChanged = true;
        },
      });
  } else {
    game?.stop();
    if (!code.hasAttribute("src") || gameChanged) {
      code.src = "/code";
      gameChanged = false;
    }
  }
}

async function open() {
  if (id && !/^[a-f0-9-]{36}$/.test(id)) throw new Error("Invalid project link. Return to My projects.");
  try {
    account = await api("session");
  } catch (err) {
    if (id) throw err;
  }
  if (id) {
    info = await api("projects/" + id);
    raw = JSON.stringify({ project: info.project, selected_actor: info.project.actors[0].id });
    $("#back").href = "/?tab=mine";
  } else {
    const entry = example && (await api("examples")).find((item) => item.id === example);
    if (example && !entry) throw new Error("Starter project unavailable.");
    raw = localStorage.getItem(key);
    if (!raw) {
      const project = await api(example ? "examples/" + example : "starter");
      write(JSON.stringify({ project, selected_actor: project.actors[0].id }));
    }
    info = {
      title: draft().project.name,
      kind: entry?.kind || "game",
      description: entry?.description || "",
    };
  }
  saved = raw;
  document.title = info.title + " · Blockloom";
  $("#title").textContent = info.title;
  $("#actions").append(button("Download", "download", () => exportFile(draft().project)));
  if (account?.user) $("#actions").append(button(id ? "Save" : "Save to account", "save", save, "primary"));
  status();
  for (const name of ["code", "game"]) {
    const tab = $("#" + name + "-tab");
    tab.prepend(icon(name === "game" ? "gamepad-2" : "blocks"));
    tab.onclick = () => switchView(name).catch((e) => notice(e.message));
  }
  const play = example && params.get("play") === "1";
  params.delete("play");
  await switchView(params.get("view") === "game" ? "game" : "code");
  if (play && active === "game") stage.querySelector('[data-tool="play"]').click();
}
window.addEventListener("pageshow", (e) => {
  if (id && e.persisted) location.reload();
});
open().catch((error) => {
  $("#loading").textContent = error.message || String(error);
  $("#loading").hidden = false;
  $("#title").textContent = "Blockloom";
});
