import { measure } from "./media.js";
import { projectBytes } from "./limits.js";
import { library } from "./model-data.js";
import { pruneGraphs, validateGraphs } from "./shader-graph.js";
import { materialFields } from "./surface-schema.js";
import {
  applyMaterial,
  linkMaterial,
  materialId,
  materialFile,
  revertMaterial,
  saveMaterial,
  unlinkMaterial,
} from "./materials.js";
import { element } from "./ui.js";

function action(label, onclick, wide = false) {
  const button = element("button", wide ? "game-wide" : "", label);
  button.type = "button";
  button.onclick = onclick;
  return button;
}

export function mountMaterialAssets(group, { getDraft, selected, change }) {
  const panel = element("fieldset");
  panel.setAttribute("aria-label", "Material asset");
  group.after(panel);
  function edit(update) {
    change((next) => {
      const { project } = next;
      update(project, selected(next));
      // One shared change can put several scenes over their graph budgets.
      project.scenes.find((s) => s.id === project.active_scene).actors = project.actors;
      pruneGraphs(project);
      validateGraphs(project);
      if (measure(project).bytes > projectBytes)
        throw Error("Project over 128 MiB. Remove unused assets before updating the material.");
    });
  }
  const select = element("select");
  const label = element("label", "game-wide", "Linked material", select);
  select.onchange = () => edit((project, actor) => linkMaterial(project, actor, select.value));
  const input = element("input");
  input.maxLength = 64;
  input.required = true;
  let opened;
  function reset() {
    opened = null;
    inspect(selected(getDraft()), false);
  }
  function create() {
    if (opened !== getDraft() || !input.reportValidity()) return;
    edit((project, actor) => saveMaterial(project, actor, input.value));
  }
  input.onkeydown = (e) => {
    if (e.key === "Enter") create();
    if (e.key === "Escape") reset();
  };
  function ask(createNew) {
    opened = getDraft();
    const actor = selected(opened);
    if (createNew) {
      input.value = actor.name.replace(/[\\/]/g, " ").trim().slice(0, 64);
      panel.replaceChildren(
        element("label", "game-wide", "Material name", input),
        action("Save asset", create),
        action("Cancel", reset),
      );
      input.focus();
      input.select();
    } else {
      panel.replaceChildren(
        element("span", "game-wide", "Update all actors linked to this material?"),
        action(
          "Replace asset",
          () => {
            if (opened === getDraft()) edit(applyMaterial);
          },
          true,
        ),
        action("Cancel", reset, true),
      );
    }
  }
  function inspect(actor, running) {
    const part = actor.components.find((c) => c.component === "Material");
    panel.hidden = !part;
    panel.disabled = running;
    if (opened === getDraft() && !running && part) return;
    opened = null;
    if (!part) return;
    const id = materialId(part);
    const assets = Object.entries(library(getDraft().project)).filter(([k]) => k.startsWith("surface-"));
    panel.replaceChildren();
    if (assets.length) {
      const local = new Option("Local material", "");
      local.disabled = true;
      select.replaceChildren(local);
      for (const [key, asset] of assets) select.add(new Option(asset.name, key));
      select.value = id ?? "";
      panel.append(label);
    }
    panel.append(action(id ? "Save as" : "Save material", () => ask(true), !id));
    const download = action(
      "Export material",
      () => {
        const doc = materialFile(part.material);
        const link = element("a");
        link.href = URL.createObjectURL(
          new Blob([JSON.stringify(doc, null, 2) + "\n"], { type: "application/json" }),
        );
        const name = library(getDraft().project)[id]?.name ?? actor.name;
        link.download = name.replace(/[^\w .-]/g, "_") + ".blockmaterial";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      },
      true,
    );
    download.disabled = !!(part.material.normal_texture || part.material.shader?.source);
    download.title = download.disabled
      ? "Remove the normal map and shader graph to export a standalone material."
      : "Download a desktop .blockmaterial file";
    if (id) panel.append(action("Unlink", () => edit((_, actor) => unlinkMaterial(actor))));
    panel.append(download);
    const keys = part.source?.overrides;
    if (!keys?.length) return;
    panel.append(element("strong", "game-wide", "Local overrides"));
    for (const key of keys) {
      const label = materialFields[key];
      const revert = action("Revert", () => edit((project, actor) => revertMaterial(project, actor, key)));
      revert.setAttribute("aria-label", "Revert " + label);
      panel.append(element("span", "", label), revert);
    }
    panel.append(
      action("Revert all", () => edit(revertMaterial), true),
      action("Apply to asset", () => ask(false), true),
    );
  }
  return inspect;
}
