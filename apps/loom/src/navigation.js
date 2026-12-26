import { Vector3, Plane, Spherical, Object3D, MathUtils } from "three/webgpu";
import { TransformControls } from "three/addons/controls/TransformControls.js";

const { clamp, degToRad, radToDeg } = MathUtils;
const vector = (a) => new Vector3().fromArray(a);
const tidy = (n) => Math.round(n * 10000) / 10000;

export function navigation(canvas, scene, camera, cast, pick) {
  let view,
    speed = 8;
  const proxy = new Object3D();
  const control = new TransformControls(camera);
  const helper = control.getHelper();
  control.setSize(0.65);
  scene.add(proxy, helper);
  const pointer = (event, button = 0) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (2 * (event.clientX - rect.left)) / rect.width - 1,
      y: 1 - (2 * (event.clientY - rect.top)) / rect.height,
      button,
    };
  };
  const center = new Vector3();
  function hoverHandles(point) {
    control.pointerHover(point);
    if (!control.axis || control.mode !== "translate") return;
    // A foreshortened axis can overlap the center grip head-on.
    center.copy(proxy.position).project(camera);
    const dx = ((point.x - center.x) * canvas.clientWidth) / 2;
    const dy = ((point.y - center.y) * canvas.clientHeight) / 2;
    if (Math.hypot(dx, dy) <= 6) control.axis = "XYZ";
  }
  function attach(actor, tool, snap) {
    if (!actor || tool === "pan" || tool === "orbit") {
      if (control.object) control.detach();
      return;
    }
    if (control.dragging) return;
    const pose = actor.components.find((c) => c.component === "Place").placement;
    proxy.position.fromArray(pose.position);
    proxy.rotation.set(...pose.rotation.map(degToRad));
    proxy.scale.fromArray(pose.stretch ?? [1, 1, 1]);
    proxy.updateMatrixWorld();
    if (!control.object) control.attach(proxy);
    control.setMode(tool);
    control.setTranslationSnap(snap ? 0.25 : null);
    control.setRotationSnap(snap ? degToRad(15) : null);
    control.setScaleSnap(snap ? 0.1 : null);
  }
  function gesture(event, tool, panKey) {
    const { clientX: x, clientY: y, button, shiftKey, altKey } = event;
    const look = button === 2;
    const hand = !look && (button === 1 || panKey || tool === "pan");
    const forceOrbit = !look && !hand && (altKey || tool === "orbit");
    const hit = look || hand || forceOrbit ? undefined : pick(event);
    const ground = hit?.object.userData.plane;
    const pan = hand || (!forceOrbit && !look && shiftKey && (!hit || ground));
    if (!look && !pan && !forceOrbit && !shiftKey && !event.ctrlKey && control.object) {
      const down = pointer(event);
      hoverHandles(down);
      // Free move through the centre uses the same plane as a body drag.
      if (control.axis && !(tool === "translate" && control.axis === "XYZ")) {
        control.pointerDown(down);
        if (control.dragging)
          return {
            transform: true,
            move(event, place) {
              control.pointerMove(pointer(event, -1));
              if (tool === "translate")
                place.position = proxy.position.toArray().map((v) => clamp(tidy(v), -1e6, 1e6));
              if (tool === "rotate")
                place.rotation = proxy.rotation
                  .toArray()
                  .slice(0, 3)
                  .map((v) => tidy(radToDeg(v)));
              if (tool === "scale")
                place.stretch = proxy.scale.toArray().map((v) => clamp(tidy(v), -1e3, 1e3));
            },
            end: () => control.pointerUp(null),
          };
      }
    }
    const start = structuredClone(view);
    const target = vector(view.look_at),
      offset = vector(view.position).sub(target);
    const orbit = !look && !pan && (forceOrbit || !hit || (ground && !event.ctrlKey));
    const units =
      (2 * offset.length() * Math.tan(degToRad(camera.fov) / 2)) / (canvas.clientHeight * camera.zoom);
    const basis = camera.quaternion.clone();
    const plane = hit && new Plane().setFromNormalAndCoplanarPoint(new Vector3(0, 1, 0), hit.point);
    let lastX = x,
      lastY = y;
    return {
      id: pan ? undefined : hit?.object.name,
      look,
      navigation: orbit || pan || look,
      end(cancel) {
        if (cancel) view = start;
      },
      move(event) {
        const dx = event.clientX - x,
          dy = event.clientY - y;
        if (pan) {
          const at = new Vector3(-dx, dy, 0).multiplyScalar(units).applyQuaternion(basis).add(target);
          view.look_at = at.toArray();
          view.position = at.add(offset).toArray();
        } else if (look || orbit) {
          const angles = new Spherical().setFromVector3(
            look ? vector(view.position).sub(vector(view.look_at)) : offset,
          );
          angles.theta -= (event.clientX - lastX) * 0.0035;
          angles.phi = clamp(angles.phi - (event.clientY - lastY) * 0.0035, 0.02, Math.PI - 0.02);
          const next = new Vector3().setFromSpherical(angles);
          if (look) view.look_at = vector(view.position).sub(next).toArray();
          else view.position = next.add(target).toArray();
        } else if (tool === "translate") {
          if (shiftKey) return [0, -dy * units, 0];
          const point = cast(x + dx, y + dy).ray.intersectPlane(plane, new Vector3());
          return point?.sub(hit.point).toArray();
        }
      },
    };
  }
  return {
    attach,
    gesture,
    reset(value) {
      view = structuredClone(value);
    },
    get view() {
      return view;
    },
    camera: () => structuredClone(view),
    hover(event) {
      if (!control.object || control.dragging) return false;
      const before = control.axis;
      hoverHandles(pointer(event));
      return before !== control.axis;
    },
    zoom(factor) {
      view.zoom = clamp(view.zoom * factor, 0.01, 100);
    },
    speed(factor) {
      speed = clamp(speed * factor, 0.2, 500);
      return speed;
    },
    fly(keys, dt) {
      const axis = (a, b) => Number(keys.has(a)) - Number(keys.has(b));
      const displacement = new Vector3(axis("KeyD", "KeyA"), 0, axis("KeyS", "KeyW")).applyQuaternion(
        camera.quaternion,
      );
      displacement.y += axis("KeyE", "KeyQ");
      if (!displacement.lengthSq()) return;
      displacement
        .normalize()
        .multiplyScalar(dt * speed * (keys.has("ShiftLeft") || keys.has("ShiftRight") ? 4 : 1));
      view.position = vector(view.position).add(displacement).toArray();
      view.look_at = vector(view.look_at).add(displacement).toArray();
    },
    dispose() {
      control.detach();
      helper.dispose();
    },
  };
}
