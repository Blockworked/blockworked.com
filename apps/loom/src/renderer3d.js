import { animateTiles, applySheet, tileGeometry, tileGrid, tilePoint, tileSheets } from "./tilemap3d.js";
import { createTracing } from "./tracing.js";
import { graphFor, graphOrder } from "../public/shader-graph.js";
import { createEnvironment } from "./environment.js";
import { materialFor, applySurface, gameCamera, lights } from "./surface3d.js";
import { navigation } from "./navigation.js";
import { terrainGeometry, terrainPoint, updateGrass, syncGrass } from "./terrain3d.js";
import { modelGeometry, animateModel } from "./model-geometry.js";
import { particles } from "./particles3d.js";
import { pluginMeshes } from "./plugin-meshes3d.js";
export { importGeometry } from "./model-import.js";
export { createBuilderView, bakeModel } from "./model-builder-scene.js";
// Loaded only for a 3D scene. The VM supplies data, never shader or asset URLs.
import {
  AmbientLight,
  Box3,
  Box3Helper,
  BoxGeometry,
  CapsuleGeometry,
  Color,
  DirectionalLight,
  GridHelper,
  MathUtils,
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";

const presets = {
  Low: { map: 512, ratio: 1 },
  Medium: { map: 1024, ratio: 1.5 },
  High: { map: 1024, ratio: 2 },
  Ultra: { map: 2048, ratio: 2 },
};

// Keep the authored 16:9 view inside portrait devices and narrow split panes.
const framing = (aspect) => Math.min(1, (aspect * 9) / 16);
const vector = (a) => new Vector3().fromArray(a);
const component = (actor, type) => actor.components.find((c) => c.component === type);
const { degToRad } = MathUtils;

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
  let canTrace = !!renderer.backend.isWebGPUBackend,
    tracer;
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
  const sheets = tileSheets();
  const ray = new Raycaster();
  const nav = navigation(canvas, scene, camera, cast, pick);
  const env = createEnvironment(renderer, scene, camera);
  const syncLights = lights(scene);
  const sparks = particles(scene);
  const plugins = pluginMeshes(scene);
  let animated = false;
  // Camera navigation, selection and color edits need no new shadow passes.
  // A shadow belongs to a light, so also track its pose and projection.
  let castersChanged = true;
  function updateShadows() {
    for (const light of scene.children) {
      if (!light.isLight || !light.castShadow) continue;
      const shadow = light.shadow;
      const key = [
        ...light.position.toArray(),
        ...(light.target?.position.toArray() ?? []),
        light.distance,
        light.angle,
        shadow.mapSize.x,
        shadow.camera.right,
      ].join("/");
      shadow.autoUpdate = false;
      shadow.needsUpdate ||= castersChanged || light.userData.shadowKey !== key;
      light.userData.shadowKey = key;
    }
    castersChanged = false;
  }
  function remove(mesh) {
    castersChanged ||= mesh.castShadow;
    scene.remove(mesh);
    mesh.traverse((child) => {
      child.geometry?.dispose();
      child.material?.dispose();
    });
    meshes.delete(mesh.name);
  }
  function sync(actors, resources) {
    animated = false;
    const used = new Set();
    for (const actor of actors) {
      const { id } = actor;
      const v = component(actor, "Look").visual;
      const p = component(actor, "Place").placement;
      const terrain = component(actor, "Terrain")?.terrain;
      const material = component(actor, "Material")?.material;
      const shader = material?.shader;
      const model = v.shape === "Model";
      const m = v.tilemap;
      const texture = m && sheets.texture(m, resources);
      const topDown = !!(terrain || model || m);
      const normals = material?.normal_texture && sheets.normal(material.normal_texture, resources, topDown);

      const key = [
        v.shape,
        m && [texture.id, m.tile_size, m.width, m.height, m.sheet_columns, m.sheet_rows],
        v.path,
        v.radius,
        v.height,
        v.size,
        normals?.id,
        JSON.stringify(shader),
        terrain && JSON.stringify([terrain.size, terrain.height, terrain.layers, terrain.grass]),
      ].join("/");
      let mesh = meshes.get(id);
      // Compare immutable grid strings directly. Re-serializing a painted
      // 129² terrain on every frame costs hundreds of KB per frame.
      if (
        mesh &&
        (mesh.userData.key !== key ||
          (m && m.tiles.some((n, i) => n < 0 !== mesh.userData.cells[i] < 0)) ||
          mesh.userData.heights !== terrain?.heights ||
          mesh.userData.holes !== terrain?.holes ||
          mesh.userData.splat !== terrain?.splat)
      ) {
        remove(mesh);
        mesh = null;
      }
      if (!mesh) {
        const geo = m
          ? tileGeometry(m)
          : terrain
            ? terrainGeometry(terrain)
            : model
              ? modelGeometry(v, resources)
              : geometry(v);
        mesh = new Mesh(geo, materialFor(actor, v, terrain, resources));
        if (normals && geo.attributes.uv) {
          mesh.material.normalMap = normals;
          if (topDown) mesh.material.normalScale.y = -1;
        }
        if (terrain) updateGrass(mesh, terrain);
        mesh.name = id;
        mesh.userData.key = key;
        mesh.userData.modelPath = v.path;
        if (m) {
          applySheet(mesh, m, texture);
          mesh.userData.cells = m.tiles.slice();
        }
        if (terrain) for (const k of ["heights", "holes", "splat"]) mesh.userData[k] = terrain[k];
        mesh.userData.plane = v.shape === "Plane";
        mesh.receiveShadow = true;
        mesh.castShadow = !!terrain || !mesh.userData.plane;
        const graph = graphFor(resources, shader?.source);
        mesh.userData.dynamicShader = graph
          ? graphOrder(graph).some((i) => graph.nodes[i].node === "Time")
          : !!(shader && shader.speed && shader.mode !== "Solid");
        scene.add(mesh);
        meshes.set(id, mesh);
      }
      used.add(id);
      mesh.visible = component(actor, "Render")?.visible !== false;
      applySurface(mesh, actor, v, terrain);
      if (m && animateTiles(mesh.geometry, m, actor.tileTime)) castersChanged = true;
      if (model) animateModel(mesh, v, performance.now(), actor.modelPose,
        actor.lookTarget && actors.find(a => a.id === actor.lookTarget), actor);
      mesh.position.fromArray(p.position);
      mesh.rotation.set(...p.rotation.map(degToRad), "XYZ");
      mesh.scale.fromArray(p.stretch ?? [1, 1, 1]).multiplyScalar(p.scale);
      if (model) mesh.scale.multiply(vector(v.scale));
      if (m) mesh.scale.set(...mesh.scale.toArray().map(Math.abs));
      mesh.updateMatrixWorld();
      const state = mesh.userData;
      const deform = model && mesh.geometry.userData.clips.length > 0;
      animated ||= mesh.visible && (deform || state.dynamicShader);
      if (mesh.castShadow) {
        castersChanged ||=
          deform ||
          (state.dynamicShader && (!!shader?.source || shader?.mode === "Dissolve")) ||
          !state.shadowPose?.equals(mesh.matrixWorld) ||
          state.side !== mesh.material.side;
        (state.shadowPose ??= mesh.matrixWorld.clone()).copy(mesh.matrixWorld);

        state.side = mesh.material.side;
      }
    }
    for (const mesh of meshes.values()) if (!used.has(mesh.name)) remove(mesh);
    sheets.prune();
  }
  const trail = {};
  function draw(
    { actors, world, plugin_resources },
    { selected, grid: showGrid, editing = false, tool, snap, cameraPreview, painting, shake },
  ) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    // A game's render settings: the preset caps the pixel ratio and sizes the
    // sun's shadow map, which sets how far its shadows reach at this sharpness.
    const render = world.render;
    const preset = presets[render?.quality] ?? presets.High;
    const dpr = Math.min(devicePixelRatio, preset.ratio, 4096 / Math.max(w, h)) * (render?.scale ?? 1);
    const reach = Math.min(render?.shadows ?? Infinity, (14 * preset.map) / 1024);
    if (sun.shadow.mapSize.x !== preset.map) sun.shadow.mapSize.set(preset.map, preset.map);
    if (sun.shadow.camera.right !== reach) {
      Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach });
      sun.shadow.camera.updateProjectionMatrix();
    }
    const width = Math.floor(w * dpr),
      height = Math.floor(h * dpr);
    if (canvas.width !== width || canvas.height !== height) renderer.setSize(width, height, false);
    sync(actors, plugin_resources);
    syncLights(actors, meshes);
    const light = world.lighting;
    scene.background.set(world.background);
    sun.color.set(light.light_color);
    sun.intensity = light.illuminance / 3000;
    sun.target.position.fromArray(world.camera.look_at);
    sun.position.fromArray(light.light_direction).normalize().multiplyScalar(40).add(sun.target.position);
    ambient.color.set(light.ambient_color);
    ambient.intensity = light.ambient_brightness / 64;
    grid.visible = !!showGrid && !painting;
    for (const mesh of meshes.values()) {
      const active = painting && selected === mesh.name && mesh.geometry.userData.tileset;
      if (active && !mesh.userData.tiles) {
        const map = component(
          actors.find((a) => a.id === selected),
          "Look",
        ).visual.tilemap;
        mesh.add((mesh.userData.tiles = tileGrid(map)));
      }
      if (mesh.userData.tiles) mesh.userData.tiles.visible = !!active;
    }
    const chosen = meshes.get(selected);
    outline.visible = !!chosen?.visible && !painting;
    if (outline.visible) outline.box.setFromObject(chosen).expandByScalar(0.025);
    if (!nav.view) nav.reset(world.camera);
    if (editing) trail.eye = null;
    const current = editing && !cameraPreview ? nav.view : gameCamera(actors, meshes, world, editing ? null : trail);
    nav.attach(
      editing && !cameraPreview && !painting && chosen?.visible
        ? actors.find((a) => a.id === selected)
        : null,
      tool,
      snap,
    );
    camera.fov = current.fov ?? 45;
    camera.aspect = w / h;
    camera.zoom = current.zoom * framing(camera.aspect);
    camera.position.fromArray(current.position);
    camera.lookAt(...current.look_at);
    // A game's `shake camera`: offset in the camera's own axes, then spin,
    // as desktop applies it after the rig.
    if (shake && !editing) {
      camera.translateX(shake[0]).translateY(shake[1]).translateZ(shake[2]);
      camera.rotateX(shake[3]).rotateY(shake[4]).rotateZ(shake[5]);
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    for (const mesh of meshes.values()) {
      if (mesh.userData.grass) animated = syncGrass(mesh, camera, world.wind) || animated;
      if (mesh.castShadow && mesh.userData.wasVisible !== mesh.visible) {
        castersChanged = true;
        mesh.userData.wasVisible = mesh.visible;
      }
    }
    animated = sparks.sync(actors, camera) || animated;
    const rt = light.ray_tracing;
    const filter = canTrace && rt.enabled && rt.samples > 1 && rt.denoiser !== "None";
    if (canTrace && rt.enabled) {
      (tracer ??= createTracing(env.transmission)).update(meshes, world, sun, scene.children, filter);
    } else if (tracer) {
      tracer.dispose();
      tracer = null;
    }
    updateShadows();
    animated = env.draw(world, filter, plugin_resources, sun) || animated;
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
  return {
    get tracing() {
      return canTrace;
    },
    disableTracing() {
      canTrace = false;
    },
    backend: renderer.backend.isWebGPUBackend ? "WebGPU" : "WebGL2",
    draw,
    pluginMeshes(ops) {
      castersChanged = plugins.apply(ops) || castersChanged;
    },
    gesture: nav.gesture,
    camera: nav.camera,
    fly: nav.fly,
    speed: nav.speed,
    hover: nav.hover,
    reset: nav.reset,
    zoom: nav.zoom,
    get animated() {
      return animated;
    },
    voxelPoint(event, id) {
      const h = pick(event);
      if (!h?.face || h.object.name !== id) return;
      return {
        point: h.object.worldToLocal(h.point).toArray(),
        normal: h.face.normal.toArray(),
        project: (local) => vector(local).applyMatrix4(h.object.matrixWorld).project(camera).toArray(),
      };
    },
    groundPoint(x, y) {
      const { origin, direction } = cast(x, y).ray;
      if (Math.abs(direction.y) < 1e-7) return;
      const t = -origin.y / direction.y;
      if (t > 0) return [origin.x + t * direction.x, origin.z + t * direction.z];
    },
    tilePoint: (event, id, map) => tilePoint(cast(event.clientX, event.clientY).ray, meshes.get(id), map),
    terrainPoint: (event, id) => terrainPoint(cast(event.clientX, event.clientY), meshes.get(id)),
    pick: (event) => pick(event)?.object.name,
    fit(id) {
      const box = new Box3();
      for (const mesh of meshes.values()) if (id ? mesh.name === id : mesh.visible) box.expandByObject(mesh);
      if (box.isEmpty()) return;
      const target = box.getCenter(new Vector3());
      const distance =
        (box.getSize(new Vector3()).length() * 0.6 * framing(camera.aspect)) /
        (Math.tan(degToRad(camera.fov) / 2) * Math.min(1, camera.aspect));
      const view = nav.view;
      const dir = vector(view.position).sub(vector(view.look_at)).normalize();
      const mesh = meshes.get(id);
      if (mesh?.geometry.userData.tileset) {
        dir.set(0, 0, 1).applyQuaternion(mesh.quaternion);
        // Keep the camera's up axis well-defined when looking straight down.
        if (Math.abs(dir.y) > 0.9999) dir.set(0, Math.sign(dir.y), 0.001).normalize();
      }
      nav.reset({
        position: dir.multiplyScalar(Math.max(0.1, distance)).add(target).toArray(),
        look_at: target.toArray(),
        zoom: 1,
      });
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
      syncLights([], meshes);
      sheets.prune(true);
      sparks.dispose();
      plugins.dispose();
      tracer?.dispose();
      env.dispose();
      nav.dispose();
      grid.dispose();
      outline.dispose();
      sun.dispose();
      renderer.dispose();
    },
  };
}

export { default as legacyHumanSkin } from "./human-skin.json" with { type: "json" };
