import { meshRecord } from "../public/model-data.js";

// Reuse a single imported mesh across actors, with a fresh copy for each project.
export function starterModels(project, box, models, layers) {
  const payload = {};
  const paths = new Map();
  project.plugin_resources = [{ ...meshRecord, payload }, ...(project.plugin_resources ?? [])];
  return (name, asset, position, scale, rotation, body) => {
    if (!paths.has(asset)) {
      const path = "mesh-" + crypto.randomUUID().replaceAll("-", "");
      paths.set(asset, path);
      payload[path] = structuredClone(models[asset]);
    }
    const actor = box(name, position, scale, "#FFFFFF", body, rotation);
    actor.components.find((c) => c.component === "Look").visual = {
      shape: "Model",
      path: paths.get(asset),
      tint: "#FFFFFF",
      scale,
      animation: "",
    };
    actor.components.find((c) => c.component === "Render").layer = layers[asset] ?? 0;
    return actor;
  };
}
