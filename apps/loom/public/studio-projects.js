import { openDraft, removeDraft } from "./draft-store.js";
import { icon } from "./icons.js";
import { measure, withinBudget } from "./media.js";
import { $, element as el, exportFile, localKey, notice } from "./ui.js";

const prefix = "blockloom.local.v1.";
const label = (key) => "blockloom.title." + key;
const token = /^[a-f0-9]{32}$/;
const defaults = [localKey, localKey + ".3d"];

export function localSlot(id) {
  if (!token.test(id)) throw Error("Invalid browser project: open a copy from the project menu.");
  return prefix + id;
}

export function rememberTitle(key, title) {
  try {
    localStorage.setItem(label(key), JSON.stringify({ title: title.slice(0, 150), time: Date.now() }));
  } catch {
    // A full disk must never block editing or downloading.
  }
}

function projects() {
  const items = [];
  let keys;
  try {
    keys = Object.keys(localStorage);
  } catch {
    return items;
  }
  for (const key of keys) {
    const id = key.slice(prefix.length);
    const file = key.startsWith(prefix) && token.test(id);
    if (!file && !defaults.includes(key)) continue;
    const fallback = file ? "Browser copy" : key === localKey ? "2D draft" : "3D draft";
    let entry;
    try {
      entry = JSON.parse(localStorage.getItem(label(key)));
    } catch {
      // Old drafts need no title record.
    }
    const title = typeof entry?.title === "string" ? entry.title : fallback;
    const time = Number.isFinite(entry?.time) ? entry.time : 0;
    const href = file ? "/studio?local=" + id : key === localKey ? "/studio" : "/studio?mode=3d";
    items.push({ key, title, file, time, href, fallback });
  }
  return items.sort((a, b) => b.time - a.time);
}

async function readFile(file) {
  const worker = new Worker("/project-reader.js", { type: "module" });
  try {
    return await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => data.project ? resolve(data.project) : reject(Error(data.error));
      worker.onerror = () => reject(Error("File reader unavailable: reload Studio and reopen your project."));
      worker.postMessage(file);
    });
  } finally {
    worker.terminate();
  }
}

async function storeCopy(project) {
  const id = crypto.randomUUID().replaceAll("-", "");
  const key = localSlot(id);
  const pack = measure(project);
  withinBudget(pack);
  const separate = pack.extra > 1024 * 1024;
  const raw = JSON.stringify({
    project: separate ? pack.manifest : project,
    selected_actor: project.actors[0].id,
  });
  const saved = Promise.withResolvers();
  const draft = await openDraft(key, (err) => err ? saved.reject(Error(err)) : saved.resolve());
  if (draft.raw) throw Error("Browser project already exists: try making the copy again.");
  draft.write(raw, separate ? pack.media : undefined);
  if (draft.dirty) await saved.promise;
  rememberTitle(key, project.name);
  return "/studio?local=" + id;
}

export function mountProjects({ key, read, rename, starter, example, busy }) {
  const trigger = $("#project-menu");
  const dialog = el("dialog");
  dialog.id = "projects";
  dialog.setAttribute("aria-label", "Project menu");
  const file = el("input");
  file.type = "file";
  file.accept = ".blockloom,.json";
  file.setAttribute("aria-label", "Web project file");
  file.hidden = true;
  const message = el("div");
  message.role = "alert";
  const progress = el("div", "dim");
  progress.role = "status";
  const body = el("div", "project-actions");
  const close = action("Close projects", "x", () => dialog.close(), true);
  dialog.append(el("div", "project-heading", el("h2", "", "Project"), close), body, progress, message, file);
  document.body.append(dialog);
  trigger.append(icon("chevron-down"));
  trigger.disabled = false;
  trigger.onclick = open;
  dialog.onpointerdown = (event) => {
    if (event.target !== dialog) return;
    const { x, y, right, bottom } = dialog.getBoundingClientRect();
    if (event.clientX < x || event.clientX > right || event.clientY < y || event.clientY > bottom) dialog.close();
  };

  function action(name, glyph, run, compact = false) {
    const button = el("button", "", icon(glyph));
    button.type = "button";
    if (compact) {
      button.setAttribute("aria-label", name);
      button.title = name;
    } else button.append(name);
    button.onclick = run;
    return button;
  }
  function show(...items) {
    body.replaceChildren(...items);
    message.textContent = "";
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    body.querySelector("input, button")?.focus();
  }
  async function perform(fn, status = "") {
    if (body.inert) return;
    message.textContent = "";
    progress.textContent = status;
    body.inert = true;
    try {
      await fn();
    } catch (error) {
      message.textContent = error.message || String(error);
    } finally {
      body.inert = false;
      progress.textContent = "";
    }
  }
  function canSwitch() {
    if (busy()) throw Error("Project still active: stop playback and save your changes before switching.");
    return dialog.open;
  }
  function go(href) {
    if (canSwitch()) location.assign(href);
  }
  async function copy(project) {
    if (!canSwitch()) return;
    progress.textContent = "Saving in this browser…";
    go(await storeCopy(project));
  }
  function loadExample() {
    return perform(async () => {
      if (canSwitch()) await copy(await example());
    }, "Opening example…");
  }
  function form(title, content, label, submit) {
    const box = el("form");
    const back = el("button", "", "Back");
    back.type = "button";
    back.onclick = open;
    const accept = el("button", "primary", label);
    box.append(el("h3", "", title), ...content, el("div", "buttons", back, accept));
    box.onsubmit = (event) => {
      event.preventDefault();
      perform(submit);
    };
    show(box);
  }
  function projectName(mode) {
    const isNew = mode === "new";
    const name = el("input");
    name.required = true;
    name.maxLength = 100;
    name.value = isNew ? "Untitled" : (read().name + (mode === "copy" ? " copy" : "")).slice(0, 100);
    const fields = [el("label", "", "Project name", name)];
    const dimension = el("select");
    if (isNew) {
      dimension.add(new Option("2D", "2d"));
      dimension.add(new Option("3D", "3d"));
      fields.push(el("label", "", "First scene", dimension));
    }
    const title = isNew ? "New browser project" : mode === "copy" ? "Make a browser copy" : "Rename project";
    form(title, fields, isNew ? "Create" : mode === "copy" ? "Make copy" : "Rename", async () => {
      const text = name.value.trim();
      if (!text || /[\x00-\x1f]/.test(text)) throw Error("Invalid project name: enter a name on one line.");
      if (mode === "rename") {
        rename(text);
        dialog.close();
      } else {
        const project = isNew ? await starter(dimension.value === "3d") : read();
        project.name = text;
        await copy(project);
      }
    });
    name.select();
  }
  function remove(item) {
    const note = el("p", "", "Remove " + item.title + " and its edits from this browser? Files on your device and account projects stay where they are.");
    form("Remove browser copy", [note], "Remove", async () => {
      await removeDraft(item.key);
      localStorage.removeItem(label(item.key));
      if (dialog.open) open();
    });
  }
  function open() {
    if (body.inert && !dialog.open) return;
    if ($("main").classList.contains("covered")) return notice("Finish the open edit: close the menu or dialog first.");
    const options = [
      action("New browser project", "plus", () => projectName("new")),
      action("Open from device", "folder-open", () => file.click()),
      action("Try Lily Pad Launch", "play", loadExample),
      action("Make a browser copy", "copy", () => projectName("copy")),
    ];
    if (rename) options.push(action("Rename project", "pencil", () => projectName("rename")));
    options.push(action("Download project", "download", () => {
      exportFile(read());
      dialog.close();
    }));
    const rows = projects();
    if (rows.length) options.push(el("h3", "", "In this browser"));
    for (const item of rows) {
      const link = action(item.title, item.key === key ? "check" : "clock", () => perform(() => go(item.href)));
      const description = item.file && item.time ? new Date(item.time).toLocaleString() : item.fallback;
      const text = el("span", "", el("span", "", item.title), el("small", "dim", description));
      link.lastChild.replaceWith(text);
      link.disabled = item.key === key;
      const row = el("div", "project-entry", link);
      if (item.file && !link.disabled)
        row.append(action("Remove " + item.title, "trash-2", () => remove(item), true));
      options.push(row);
    }
    show(...options);
  }
  file.onchange = () => {
    const source = file.files[0];
    file.value = "";
    if (!source) return;
    perform(async () => {
      if (canSwitch()) await copy(await readFile(source));
    }, "Checking project…");
  };
  return {
    tryExample() {
      open();
      if (dialog.open) return loadExample();
    },
    fromDevice() {
      open();
      if (dialog.open) file.click();
    },
  };
}
