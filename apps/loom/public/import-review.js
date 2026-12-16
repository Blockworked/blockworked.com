import { element as el } from "./ui.js";
import { reimport } from "./asset-folders.js";

function content(item) {
  if (item.pixels) return [item.width, item.height, item.pixels];
  return item.model ?? item.audio ?? item.colors;
}

// Compare decoded assets, so changing a file's metadata never invalidates references.
export function reviewFiles(entries, folder, files) {
  const rows = files.map(({ file, incoming, error }) => {
    if (!incoming) return { file, status: error };
    const { id, data, model } = incoming;
    const prefix = id.split("-")[0] + "-";
    const matches = [...entries.values()].filter(
      (item) =>
        (item.folder ?? "") === folder &&
        item.id.startsWith(prefix) &&
        item.kind !== "Voxel" &&
        item.name.toLowerCase() === data.name.toLowerCase(),
    );
    if (!matches.length) return { file, status: "No match in this folder" };
    if (matches.length > 1) return { file, status: "Multiple matches. Reimport individually." };
    const item = matches[0];
    const same = JSON.stringify(content(item)) === JSON.stringify(model ?? content(data));
    return { file, item, incoming, status: same ? "Up to date" : "Changed", changed: !same };
  });
  for (const row of rows) {
    if (row.item && rows.some((other) => other !== row && other.item === row.item)) {
      row.changed = false;
      row.status = "Multiple files for this asset";
    }
  }
  return rows;
}

export function mountReview(tray, { read, getEntries, getFolder, edit, select }) {
  const button = tray.querySelector("[data-review]");
  const input = tray.querySelector("[data-sources]");
  const dialog = el("dialog", "import-review");
  dialog.setAttribute("aria-labelledby", "review-heading");
  dialog.innerHTML = `
    <h2 id="review-heading">Review imports</h2>
    <p class="dim">Compare files with assets in this folder by name and type. Updating replaces every use in this project.</p>
    <div class="import-rows"></div>
    <p role="alert"></p>
    <div class="buttons"><button>Close</button><button class="primary">Update selected</button></div>`;
  document.body.append(dialog);
  const list = dialog.querySelector(".import-rows"),
    error = dialog.querySelector("[role=alert]");
  const [close, update] = dialog.querySelectorAll("button");
  close.onclick = () => dialog.close();
  button.onclick = () => {
    input.accept = tray.querySelector('[aria-label="Asset files"]').accept.replace(",.json", "");
    input.click();
  };
  let batch = 0;
  dialog.onclose = () => {
    batch++;
    list.replaceChildren();
    update.onclick = null;
  };
  input.onchange = async () => {
    const files = [...input.files];
    input.value = "";
    if (!files.length) return;
    const token = ++batch;
    const folder = getFolder();
    update.disabled = true;
    error.textContent = "";
    dialog.showModal();
    if (files.length > 16) {
      error.textContent = "Choose up to 16 files at once.";
      return;
    }
    list.textContent = "Reading files…";
    const incoming = [];
    for (const file of files) {
      try {
        const asset = await read(file);
        if (asset.data.rig) throw Error("Import the skeleton and its images together.");
        incoming.push({ file: file.name, incoming: asset });
      } catch (e) {
        incoming.push({ file: file.name, error: e.message || "Cannot read this file." });
      }
      if (token !== batch) return;
    }
    list.replaceChildren();
    const rows = reviewFiles(getEntries(), folder, incoming);
    const active = () => rows.filter((row) => row.checkbox.checked);
    for (const row of rows) {
      const checkbox = el("input");
      checkbox.type = "checkbox";
      checkbox.disabled = !row.changed;
      checkbox.checked = !!row.changed;
      checkbox.onchange = () => (update.disabled = !active().length);
      row.checkbox = checkbox;
      const uses = row.item?.uses;
      const label = el("span", "", row.file);
      if (uses) label.append(el("small", "dim", uses + (uses === 1 ? " use" : " uses")));
      list.append(el("label", "", checkbox, label, el("span", "dim", row.status)));
    }
    update.disabled = !active().length;
    update.onclick = () => {
      const chosen = active();
      try {
        edit(({ project }) => {
          for (const { item, incoming } of chosen) {
            const existing = getEntries().get(item.id);
            if (!existing || existing.name !== item.name || existing.folder !== item.folder)
              throw Error("Asset changed. Review the files again.");
            reimport(project, existing, structuredClone(incoming));
          }
        });
        select(folder, chosen.at(-1).incoming.id);
        dialog.close();
      } catch (e) {
        error.textContent = e.message || String(e);
      }
    };
  };
}
