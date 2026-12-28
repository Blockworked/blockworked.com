import assert from "node:assert/strict";
import test from "node:test";
import { BufferGeometry, Mesh, PerspectiveCamera, Scene } from "three/webgpu";
import { fillParticles, particles } from "../src/particles3d.js";

const camera = () => {
  const c = new PerspectiveCamera();
  c.position.set(0, 0, 10);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld();
  return c;
};

test("particles draw one camera-facing quad each with the authored color", () => {
  const geometry = new BufferGeometry();
  geometry.userData.capacity = 0;
  const mesh = new Mesh(geometry);
  const data = [0, 1, 0, 2, 0.5, 0.25, 0.1, 0.8, 0, 3, 0, 0, 1, 1, 1, 1, 90];
  const count = fillParticles(
    mesh,
    { data, stride: 9, facing: "Camera", stretch: 0 },
    camera(),
  );
  assert.equal(count, 1);
  assert.equal(mesh.geometry.drawRange.count, 6);
  const pos = [...mesh.geometry.attributes.position.array.slice(0, 12)].map(
    (v) => Math.round(v * 1000) / 1000,
  );
  assert.deepEqual(pos, [-1, 0, 0, 1, 0, 0, 1, 2, 0, -1, 2, 0]);
  assert.deepEqual(
    [...mesh.geometry.attributes.tint.array.slice(0, 4)].map(
      (v) => Math.round(v * 100) / 100,
    ),
    [0.5, 0.25, 0.1, 0.8],
  );
});

test("velocity particles stretch along their flight and flat ones lie on the ground", () => {
  const mesh = new Mesh(new BufferGeometry());
  mesh.geometry.userData.capacity = 0;
  const fast = [0, 0, 0, 1, 1, 1, 1, 1, 0, 10, 0, 0];
  fillParticles(
    mesh,
    { data: fast, stride: 12, facing: "Velocity", stretch: 0.1 },
    camera(),
  );
  const xs = [0, 3, 6, 9].map(
    (i) => mesh.geometry.attributes.position.array[i],
  );
  assert.equal(Math.max(...xs) - Math.min(...xs), 2);
  fillParticles(
    mesh,
    { data: fast.slice(0, 9), stride: 9, facing: "Flat", stretch: 0 },
    camera(),
  );
  const ys = [1, 4, 7, 10].map(
    (i) => mesh.geometry.attributes.position.array[i],
  );
  assert.deepEqual(ys, [0, 0, 0, 0]);
});

test("emitter meshes come and go with the actors that draw particles", () => {
  const scene = new Scene();
  const set = particles(scene);
  const draw = {
    blend: "Additive",
    facing: "Camera",
    stretch: 0,
    stride: 9,
    data: [0, 0, 0, 1, 1, 1, 1, 1, 0],
  };
  assert.equal(
    set.sync([{ id: "a", particles: draw }, { id: "b" }], camera()),
    true,
  );
  assert.equal(scene.children.length, 1);
  set.sync([{ id: "a", particles: { ...draw, blend: "Alpha" } }], camera());
  assert.equal(scene.children.length, 1);
  assert.equal(
    set.sync([{ id: "a", particles: { ...draw, data: [] } }], camera()),
    false,
  );
  set.sync([], camera());
  assert.equal(scene.children.length, 0);
  set.dispose();
});
