// Use the same local transforms for the preview and the mesh a game receives.
import {
  AmbientLight,
  Box3,
  Box3Helper,
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  GridHelper,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  OrthographicCamera,
  Raycaster,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";
import { validateModelSource } from "../public/art-source.js";
import { encode } from "./model-import.js";

function geometry(kind) {
  switch (kind) {
    case "box":
      return new BoxGeometry(1, 1, 1);
    case "sphere":
      return new SphereGeometry(0.5, 12, 8);
    case "cylinder":
      return new CylinderGeometry(0.5, 0.5, 1, 12);
    case "cone":
      return new ConeGeometry(0.5, 1, 12);
    default:
      throw Error("Unknown model part: choose a box, sphere, cylinder or cone.");
  }
}

function transform(mesh, part) {
  mesh.position.fromArray(part.position);
  mesh.scale.fromArray(part.size);
  mesh.rotation.set(...part.rotation.map(MathUtils.degToRad), "ZYX");
  mesh.updateMatrix();
}

export function bakeModel(source) {
  validateModelSource(source);
  const positions = [],
    colors = [],
    normals = [],
    indices = [];
  const transformNode = new Object3D();
  for (const part of source.parts) {
    transform(transformNode, part);
    const geo = geometry(part.kind).applyMatrix4(transformNode.matrix);
    const color = new Color(part.color).toArray().map((v) => Math.round(v * 255));
    const start = positions.length / 3;
    for (const vertex of geo.index.array) indices.push(start + vertex);
    for (let i = 0; i < geo.attributes.position.count; i++) colors.push(...color);
    positions.push(...geo.attributes.position.array);
    normals.push(...geo.attributes.normal.array);
    geo.dispose();
  }
  // The importer normalizes each axis separately. Do the inverse to normals.
  const extent = new Box3()
    .setFromArray(positions)
    .getSize(new Vector3())
    .max(new Vector3(0.01, 0.01, 0.01));
  const direction = new Vector3();
  for (let i = 0; i < normals.length; i += 3)
    direction.fromArray(normals, i).multiply(extent).normalize().toArray(normals, i);
  const { model, scale } = encode(positions, indices, colors, normals, null, 0, 0.75);
  return { model, scale };
}

const clamp = MathUtils.clamp;
const angles = { angled: [35, 25], front: [0, 0], side: [90, 0], top: [0, 90] };

export async function createBuilderView(canvas, { select, move, zoomed, orient: axes }) {
  const renderer = new WebGPURenderer({ canvas, antialias: true, forceWebGL: !navigator.gpu });
  await renderer.init();
  const scene = new Scene();
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, 2000);
  const styles = getComputedStyle(canvas);
  const color = (token) => new Color(styles.getPropertyValue("--" + token).trim());
  scene.background = color("bg");
  const sun = new DirectionalLight(0xffffff, 2.25);
  sun.position.set(3, 7, 5);
  const fill = new DirectionalLight(0xffffff, 0.8);
  fill.position.set(-4, 2, -6);
  const grid = new GridHelper(48, 48, color("dim"), color("border"));
  grid.material.transparent = true;
  grid.material.opacity = 0.45;
  const unit = new Vector3(0.5, 0.5, 0.5);
  const outline = new Box3Helper(new Box3(unit.clone().negate(), unit), color("accent"));
  outline.material.depthTest = false;
  outline.material.transparent = true;
  outline.renderOrder = 1;
  scene.add(sun, fill, new AmbientLight(0xffffff, 1.6), grid);
  const meshes = [],
    target = new Vector3(),
    ray = new Raycaster();
  let preset,
    azimuth,
    elevation,
    span = 2.5,
    drag,
    frame;
  function render() {
    frame = null;
    const width = Math.max(1, canvas.clientWidth),
      height = Math.max(1, canvas.clientHeight);
    const size = renderer.getSize(new Vector2());
    if (size.x !== width || size.y !== height) renderer.setSize(width, height, false);
    const step = span / Math.min(width, height);
    camera.right = (width * step) / 2;
    camera.top = (height * step) / 2;
    camera.left = -camera.right;
    camera.bottom = -camera.top;
    const x = Math.sin(azimuth),
      z = Math.cos(azimuth),
      tilt = Math.cos(elevation),
      rise = Math.sin(elevation);
    axes(
      [
        [z, x * rise],
        [0, -tilt],
        [-x, z * rise],
      ],
      preset,
    );
    camera.up.set(-x * rise, tilt, -z * rise);
    camera.position
      .set(x * tilt, rise, z * tilt)
      .multiplyScalar(1000)
      .add(target);
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }
  const redraw = () => (frame ??= requestAnimationFrame(render));
  const observer = new ResizeObserver(redraw);
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  observer.observe(canvas);
  function zoom(factor) {
    camera.zoom = clamp(camera.zoom * factor, 0.15, 16);
    zoomed(Math.round(camera.zoom * 100));
    redraw();
  }
  function fit(box) {
    box.getCenter(target);
    span = box.getSize(new Vector3()).length() * 1.3;
    grid.scale.setScalar(2 ** Math.round(Math.log2(span / 10)));
    grid.position.x = Math.round(target.x / grid.scale.x) * grid.scale.x;
    grid.position.z = Math.round(target.z / grid.scale.z) * grid.scale.z;
    zoom(1 / camera.zoom);
  }
  function orient(view) {
    preset = view;
    [azimuth, elevation] = angles[view].map(MathUtils.degToRad);
    redraw();
  }
  orient("angled");

  function hit(e) {
    const rect = canvas.getBoundingClientRect();
    const u = ((e.clientX - rect.left) / rect.width) * 2 - 1,
      v = 1 - ((e.clientY - rect.top) / rect.height) * 2;
    ray.setFromCamera(new Vector2(u, v), camera);
    const [hit] = ray.intersectObjects(meshes, false);
    return hit ? meshes.indexOf(hit.object) : -1;
  }
  canvas.onwheel = (e) => {
    e.preventDefault();
    if (!drag) zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.08 : 0.0015)));
  };
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onpointerdown = (e) => {
    if (!e.isPrimary || drag || !meshes.length) return;
    canvas.focus({ preventScroll: true });
    const index = hit(e);
    const mode = e.button || e.shiftKey ? "pan" : index < 0 ? "orbit" : canvas.dataset.mode;
    if (mode === "move") select(index);
    canvas.setPointerCapture(e.pointerId);
    drag = {
      mode,
      index,
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      azimuth,
      elevation,
      preset,
      origin: (mode === "move" ? meshes[index].position : target).clone(),
    };
  };
  canvas.onpointermove = (e) => {
    if (e.pointerId !== drag?.id) return;
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    drag.moved = true;
    if (drag.mode === "orbit") {
      preset = null;
      azimuth = drag.azimuth - dx / 120;
      elevation = clamp(drag.elevation + dy / 120, -Math.PI / 2, Math.PI / 2);
    } else {
      // Orthographic projection makes this a translation parallel to the screen.
      const unit = span / (Math.min(canvas.clientWidth, canvas.clientHeight) * camera.zoom);
      const delta = new Vector3(dx * unit, -dy * unit, 0).applyQuaternion(camera.quaternion);
      if (drag.mode === "pan") target.copy(drag.origin).sub(delta);
      else {
        // Orthogonal views keep the unmoved axis at its original precision.
        const point = delta.toArray().map((d, i) => {
          const start = drag.origin.getComponent(i);
          return Math.abs(d) < 1e-8 ? start : clamp(Math.round((start + d) * 100) / 100, -100, 100);
        });
        meshes[drag.index].position.fromArray(point);
        move(point, false);
      }
    }
    redraw();
  };
  function endGesture(commit) {
    if (!drag) return false;
    const gesture = drag;
    drag = null;
    const { id, mode, index, moved, origin } = gesture;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    if (mode === "move" && moved) {
      const position = meshes[index].position;
      if (!commit) position.copy(origin);
      move(position.toArray(), true);
    } else if (!commit) {
      if (mode === "pan") target.copy(origin);
      if (mode === "orbit") ({ azimuth, elevation, preset } = gesture);
    } else if (!moved && mode === "orbit" && index >= 0) select(index);
    redraw();
    return true;
  }
  function release(e) {
    if (e.pointerId === drag?.id) endGesture(e.type === "pointerup");
  }
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = release;

  function disposeMesh(mesh) {
    scene.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
  return {
    sync(parts, selected, frameAll) {
      drag = null;
      const bounds = new Box3();
      outline.removeFromParent();
      while (meshes.length > parts.length) disposeMesh(meshes.pop());
      parts.forEach((part, i) => {
        let mesh = meshes[i];
        if (mesh?.name !== part.kind) {
          if (mesh) disposeMesh(mesh);
          mesh = new Mesh(geometry(part.kind), new MeshStandardMaterial({ roughness: 0.75 }));
          mesh.name = part.kind;
          meshes[i] = mesh;
          scene.add(mesh);
        }
        transform(mesh, part);
        mesh.material.color.set(part.color);
        bounds.expandByObject(mesh, true);
      });
      meshes[selected].add(outline);
      grid.position.y = bounds.min.y - 0.001;
      if (frameAll) fit(bounds);
      redraw();
    },
    zoom,
    orient,
    endGesture,
    destroy() {
      drag = null;
      observer.disconnect();
      if (frame != null) cancelAnimationFrame(frame);
      for (const mesh of meshes) disposeMesh(mesh);
      grid.dispose();
      outline.dispose();
      renderer.dispose();
    },
  };
}
