import { unzlibSync, strFromU8 } from "fflate";
import { meshRecord } from "../public/model-data.js";
import { colliderGeometry, convertBody } from "../public/body-data.js";

// Each part is a compressed Studio mesh. Keep the synchronous catalog small.
export function objects(project, box, parts) {
  const payload = {};
  const paths = new Map();
  project.plugin_resources = [{ ...meshRecord, payload }];
  return (part, name, position, scale, tint = "#FFFFFF", body, rotation) => {
    let path = paths.get(part);
    if (!path) {
      path = "mesh-" + crypto.randomUUID().replaceAll("-", "");
      paths.set(part, path);
      const bytes = Uint8Array.from(atob(parts[part]), (c) => c.charCodeAt(0));
      payload[path] = JSON.parse(strFromU8(unzlibSync(bytes)));
    }
    const actor = box(name, position, scale, tint, body, rotation);
    actor.components.find((c) => c.component === "Look").visual = {
      shape: "Model",
      path,
      tint,
      scale,
      animation: "",
    };
    return actor;
  };
}

// Imported models default to box collision. Keep the ball's real radius.
export function roundBody(actor, radius) {
  convertBody(actor, true);
  actor.components.find((c) => c.collider).collider.geometry = colliderGeometry({ radius }, true, "Sphere");
}
