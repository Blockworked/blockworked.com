import assert from "node:assert/strict";
import test from "node:test";
import { reimport } from "../public/asset-folders.js";
import { interfacePictures } from "../public/interface-pictures.js";
import { library } from "../public/model-data.js";
import starter from "../src/starter.json" with { type: "json" };

const pixels = ["ff0000ff00ff00ff"];
const image = (name) => ({ name, width: 2, height: 1, pixels });

test("pictures the screens and touch buttons show are found and follow a reimport", () => {
  const project = structuredClone(starter);
  const [button, pressed, touch, next] = ["a", "b", "c", "d"].map((c) => "image-" + c.repeat(32));
  const saved = library(project, true);
  for (const id of [button, pressed, touch]) saved[id] = image("hop.png");
  const screen = JSON.stringify({ nodes: [{ widget: { style: { pressed: { image: pressed } } } }] });
  const hex = Buffer.from(screen).toString("hex");
  const file = "asset-" + "a".repeat(32);
  saved[file] = { name: "hud.blockui", data: hex.match(/.{1,50}/g) };
  project.world.interface = { nodes: [{ name: "hop", widget: { kind: "Image", image: button } }] };
  project.settings.input.actions[0].touch_image = touch;
  assert.deepEqual(interfacePictures(project), new Set([button, pressed]));

  const entry = (id) => ({ id, ...saved[id] });
  const fresh = (c) => ({ id: "image-" + c.repeat(32), data: image("new.png") });
  reimport(project, entry(button), fresh("d"));
  assert.equal(project.world.interface.nodes[0].widget.image, next);
  reimport(project, entry(pressed), fresh("e"));
  const packed = Buffer.from(saved[file].data.join(""), "hex").toString();
  assert.equal(packed, screen.replace(pressed, "image-" + "e".repeat(32)));
  reimport(project, entry(touch), fresh("f"));
  assert.equal(project.settings.input.actions[0].touch_image, "image-" + "f".repeat(32));
});
