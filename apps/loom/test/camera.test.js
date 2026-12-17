import assert from "node:assert/strict";
import test from "node:test";
import { Object3D } from "three/webgpu";
import { gameCamera } from "../src/surface3d.js";

test("A first-person eye drops with a crouch only when the rig follows the stance", () => {
  const rig = { enabled: true, eye_follows_stance: true };
  const owner = {
    id: "p",
    crouch: 0.5,
    components: [
      { component: "Camera", camera: { view: "FirstPerson", offset: [0, 1.6, 0], pitch: 0, fov: 70 } },
      { component: "PlayerCamera", player_camera: rig },
    ],
  };
  const meshes = new Map([["p", new Object3D()]]);
  const world = { camera: { position: [0, 6, 14], look_at: [0, 0, 0] } };
  const eye = () => gameCamera([owner], meshes, world).position[1];
  assert.ok(Math.abs(eye() - 1.1) < 1e-6);
  rig.eye_follows_stance = false;
  assert.ok(Math.abs(eye() - 1.6) < 1e-6);
  rig.eye_follows_stance = true;
  delete owner.crouch;
  assert.ok(Math.abs(eye() - 1.6) < 1e-6);
});
