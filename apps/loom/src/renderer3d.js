// Loaded only for a 3D scene. The VM supplies data, never shader or asset URLs.
import {
  AmbientLight,
  Box3,
  Box3Helper,
  BoxGeometry,
  CapsuleGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  FrontSide,
  GridHelper,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  Raycaster,
  Scene,
  SphereGeometry,
  Spherical,
  Vector2,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";

const vector = (a) => new Vector3().fromArray(a);
const component = (actor, type) => actor.components.find((c) => c.component === type);
const { clamp, degToRad } = MathUtils;

function geometry(look) {
  switch (look.shape) {
    case "Cuboid":
      return new BoxGeometry(...look.size);
    case "Sphere":
      return new SphereGeometry(look.radius, 32, 20);
    case "Plane":
      return new PlaneGeometry(...look.size).rotateX(-Math.PI / 2);
    case "Capsule":
      return new CapsuleGeometry(look.radius, look.height, 8, 24);
    default:
      throw new Error("Unsupported 3D object");
  }
}

export async function createScene(canvas) {
  const renderer = new WebGPURenderer({ canvas, antialias: true, forceWebGL: !navigator.gpu });
  await renderer.init();
  renderer.shadowMap.enabled = true;
  const scene = new Scene();
  scene.background = new Color();
  const camera = new PerspectiveCamera(45, 1, 0.02, 10000);
  const sun = new DirectionalLight();
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 0.01, far: 100 });
  sun.shadow.normalBias = 0.015;
  sun.shadow.bias = -0.00025;
  const ambient = new AmbientLight();
  const grid = new GridHelper(22, 22, 0x80bfff, 0x8494a9);
  grid.position.y = 0.005;
  grid.material.transparent = true;
  grid.material.opacity = 0.36;
  const outline = new Box3Helper(new Box3(), 0x51b8ff);
  outline.material.depthTest = false;
  outline.renderOrder = 2;
  scene.add(sun, sun.target, ambient, grid, outline);
  const meshes = new Map();
  const ray = new Raycaster();
  let view;
  function remove(mesh) {
    scene.remove(mesh);
    mesh.geometry.dispose();
    mesh.material.dispose();
    meshes.delete(mesh.name);
  }
  function sync(actors) {
    const used = new Set();
    for (const actor of actors) {
      const { id } = actor;
      const v = component(actor, "Look").visual;
      const p = component(actor, "Place").placement;
      const key = [v.shape, v.radius, v.height, v.size].join("/");
      let mesh = meshes.get(id);
      if (mesh && mesh.userData.key !== key) {
        remove(mesh);
        mesh = null;
      }
      if (!mesh) {
        mesh = new Mesh(
          geometry(v),
          new MeshStandardMaterial({ roughness: 0.78, side: v.shape === "Plane" ? DoubleSide : FrontSide }),
        );
        mesh.name = id;
        mesh.userData.key = key;
        mesh.userData.plane = v.shape === "Plane";
        mesh.receiveShadow = true;
        mesh.castShadow = !mesh.userData.plane;
        scene.add(mesh);
        meshes.set(id, mesh);
      }
      used.add(id);
      mesh.visible = component(actor, "Render")?.visible !== false;
      mesh.material.color.set(v.color);
      mesh.position.fromArray(p.position);
      mesh.rotation.set(...p.rotation.map(degToRad), "XYZ");
      mesh.scale.fromArray(p.stretch ?? [1, 1, 1]).multiplyScalar(p.scale);
      mesh.updateMatrixWorld();
    }
    for (const mesh of meshes.values()) if (!used.has(mesh.name)) remove(mesh);
  }
  function draw({ actors, world }, { selected, grid: showGrid, editing = false }) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(devicePixelRatio, 2, 4096 / Math.max(w, h));
    const width = Math.floor(w * dpr),
      height = Math.floor(h * dpr);
    if (canvas.width !== width || canvas.height !== height) renderer.setSize(width, height, false);
    sync(actors);
    const light = world.lighting;
    scene.background.set(world.background);
    sun.color.set(light.light_color);
    sun.intensity = light.illuminance / 3000;
    sun.target.position.fromArray(world.camera.look_at);
    sun.position.fromArray(light.light_direction).normalize().multiplyScalar(40).add(sun.target.position);
    ambient.color.set(light.ambient_color);
    ambient.intensity = light.ambient_brightness / 64;
    grid.visible = !!showGrid;
    const chosen = meshes.get(selected);
    outline.visible = !!chosen?.visible;
    if (outline.visible) outline.box.setFromObject(chosen).expandByScalar(0.025);
    view ??= structuredClone(world.camera);
    const current = editing ? view : world.camera;
    camera.aspect = w / h;
    camera.zoom = current.zoom;
    camera.position.fromArray(current.position);
    camera.lookAt(...current.look_at);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    renderer.render(scene, camera);
  }
  function cast(x, y) {
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera(
      new Vector2(((x - rect.left) * 2) / rect.width - 1, 1 - ((y - rect.top) * 2) / rect.height),
      camera,
    );
    return ray;
  }
  function pick(event) {
    return cast(event.clientX, event.clientY)
      .intersectObjects([...meshes.values()], false)
      .find((h) => h.object.visible);
  }
  function gesture(event) {
    const { clientX: x, clientY: y, button, shiftKey, altKey } = event;
    const hit = button === 0 && !altKey && pick(event);
    const target = vector(view.look_at);
    const offset = vector(view.position).sub(target);
    const distance = offset.length();
    const pan = button === 1 || (shiftKey && !hit);
    // The ground remains selectable by click. Dragging over it orbits, unless
    // Shift is held to raise the plane. Alt always orbits through objects.
    const orbit = !pan && (!hit || (hit.object.userData.plane && !shiftKey && !event.ctrlKey));
    const plane = hit && new Plane().setFromNormalAndCoplanarPoint(new Vector3(0, 1, 0), hit.point);
    const units = (2 * distance * Math.tan(degToRad(camera.fov) / 2)) / (canvas.clientHeight * view.zoom);
    const basis = camera.quaternion.clone();
    return {
      id: hit?.object.name,
      navigation: orbit || pan,
      move(dx, dy) {
        if (orbit) {
          const angles = new Spherical().setFromVector3(offset);
          angles.theta -= dx * 0.008;
          angles.phi = clamp(angles.phi - dy * 0.008, 0.01, Math.PI - 0.01);
          view.position = new Vector3().setFromSpherical(angles).add(target).toArray();
        } else if (pan) {
          const next = new Vector3(-dx, dy, 0).multiplyScalar(units).applyQuaternion(basis).add(target);
          view.look_at = next.toArray();
          view.position = next.add(offset).toArray();
        } else if (shiftKey) {
          return [0, -dy * units, 0];
        } else {
          const end = cast(x + dx, y + dy).ray.intersectPlane(plane, new Vector3());
          return end?.sub(hit.point).toArray() ?? [0, 0, 0];
        }
      },
    };
  }
  return {
    backend: renderer.backend.isWebGPUBackend ? "WebGPU" : "WebGL2",
    draw,
    gesture,
    pick: (event) => pick(event)?.object.name,
    camera: () => structuredClone(view),
    reset(camera) {
      view = structuredClone(camera);
    },
    zoom(factor) {
      view.zoom = clamp(view.zoom * factor, 0.01, 100);
    },
    fit(id) {
      const box = new Box3();
      for (const mesh of meshes.values()) if (id ? mesh.name === id : mesh.visible) box.expandByObject(mesh);
      if (box.isEmpty()) return;
      const target = box.getCenter(new Vector3());
      const distance =
        (box.getSize(new Vector3()).length() * 0.6) /
        (Math.tan(degToRad(camera.fov) / 2) * Math.min(1, camera.aspect));
      const dir = vector(view.position).sub(vector(view.look_at)).normalize();
      view = {
        position: dir.multiplyScalar(Math.max(0.1, distance)).add(target).toArray(),
        look_at: target.toArray(),
        zoom: 1,
      };
    },
    speech(bubble, id) {
      const mesh = meshes.get(id);
      if (!mesh) return;
      const box = new Box3().setFromObject(mesh);
      const point = box.getCenter(new Vector3());
      point.y = box.max.y;
      point.project(camera);
      bubble.hidden = point.z > 1 || point.z < -1;
      bubble.style.left = ((point.x + 1) * canvas.clientWidth) / 2 + "px";
      bubble.style.top = ((1 - point.y) * canvas.clientHeight) / 2 + "px";
    },
    destroy() {
      for (const mesh of meshes.values()) remove(mesh);
      grid.dispose();
      outline.dispose();
      sun.dispose();
      renderer.dispose();
    },
  };
}
