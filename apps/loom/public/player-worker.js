// Only the private port carries project data. Imports and Wasm come from the trusted host.

// The player's plugins hand meshes over as JSON; the page gets typed arrays
// it can draw. Kept in step with meshOps in plugin-data.js.
function pluginMeshes(json) {
  if (!json) return { buffers: [] };
  const buffers = [];
  const typed = (Kind, values) => {
    const array = Kind.from(values);
    buffers.push(array.buffer);
    return array;
  };
  const meshes = JSON.parse(json).map((op) => {
    const key = op.plugin + "/" + (op.mesh?.name ?? op.name);
    if (op.op === "put") {
      const m = op.mesh;
      return {
        op: "put",
        key,
        positions: typed(Float32Array, m.positions),
        normals: typed(Float32Array, m.normals),
        colors: typed(Float32Array, m.colors),
        indices: typed(Uint32Array, m.indices),
        origin: m.origin,
        emission: m.emission,
        roughness: m.roughness,
      };
    }
    if (op.op === "visibility") return { op: "visibility", key, visible: op.visible };
    return op.op === "remove" ? { op: "remove", key } : { op: "clear" };
  });
  return { meshes, buffers };
}

self.onmessage = async ({ data, ports: [port] }) => {
  self.onmessage = null;
  function fail() {
    port.postMessage(null);
    self.close();
  }
  try {
    const { default: init, Preview, addFile } = await import(data.module);
    const stream = new Blob([data.bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    await init({
      module_or_path: new Response(stream, { headers: { "Content-Type": "application/wasm" } }),
    });
    let vm, timedAudio, rooms;
    port.onmessage = ({ data }) => {
      try {
        if (!vm) {
          for (const [id, bytes] of Array.isArray(data.files) ? data.files : []) addFile(id, bytes);
          vm = new Preview(data.project);
          timedAudio = data.audioVersion === 2 && typeof vm.audioV2 === "function";
          rooms = data.roomVersion === 1 && typeof vm.audioRoom === "function";
          vm.setTracingAvailable(!!data.tracing);
          vm.setUiTouch?.(data.touchScreen === true);
          // A save the VM refuses starts the game fresh rather than failing it.
          try {
            vm.loadSaves(typeof data.saves === "string" ? data.saves : "{}");
          } catch {
            vm.loadSaves("{}");
          }
        }
        // The interface goes first: a press it takes doesn't reach the world.
        if (Array.isArray(data.uiViewport)) {
          vm.setUiViewport?.(...data.uiViewport.slice(0, 3));
          if (typeof data.uiViewport[3] === "number") vm.setUiTextScale?.(data.uiViewport[3]);
        }
        // A request for a node that just went away is dropped, not fatal.
        for (const act of Array.isArray(data.uiActs) ? data.uiActs.slice(0, 32) : []) {
          try {
            if (typeof act === "string") vm.uiAct?.(act);
          } catch {}
        }
        if (typeof data.uiFingers === "string") vm.setFingers?.(data.uiFingers);
        if (Array.isArray(data.uiPointer)) vm.uiPointer?.(...data.uiPointer);
        if (Array.isArray(data.uiPointer) && typeof data.uiWheel === "number" && data.uiWheel)
          vm.uiWheel?.(data.uiPointer[0], data.uiPointer[1], data.uiWheel);
        // Typing that no longer fits the screen is dropped, not fatal.
        if (typeof data.uiEdits === "string" && data.uiEdits.length <= 1 << 20) {
          try {
            vm.uiEdit?.(data.uiEdits);
          } catch {}
        }
        if (data.actor) vm.click(data.actor, data.finger);
        if (data.orbit) vm.orbit(...data.orbit);
        if (data.touch) vm.setTouches(data.touch);
        if (typeof data.pad === "string") vm.setGamepad(data.pad);
        if (typeof data.mouse === "string") vm.setMouseButtons(data.mouse);
        if (Object.hasOwn(data, "locked")) vm.setPointerLocked(data.locked === true);
        if (Array.isArray(data.viewport)) vm.setViewport?.(...data.viewport);
        const keys = JSON.stringify(data.keys);
        const frame = Object.hasOwn(data, "guestKeys")
          ? vm.stepRoom(data.seconds, keys, JSON.stringify(data.guestKeys))
          : vm.step(data.seconds, keys);
        if (frame.length > 1024 * 1024) return fail();
        const { meshes, buffers } = pluginMeshes(vm.takePluginMeshes?.());
        const log = vm.takeLog?.();
        const smoke = vm.smoke?.();
        const smokeAlpha = smoke === undefined ? undefined : vm.smokeAlpha();
        if (smokeAlpha) buffers.push(smokeAlpha.buffer);
        const thunder = vm.thunderSound?.();
        if (thunder) buffers.push(thunder.buffer);
        const motes = vm.motes?.();
        if (motes) buffers.push(motes.buffer);
        port.postMessage(
          { frame, scene: vm.sceneIndex(), view: vm.view2d?.(), environment: vm.environment?.(), screen: vm.screen?.(), interface: vm.interface?.(), floaters: vm.floaters?.(), ghosts: vm.ghosts?.(), smoke, smokeAlpha, flash: vm.lightning?.(), thunder, motes, rumble: vm.takeRumble?.(), audio: timedAudio ? vm.audioV2() : vm.audio?.(), captions: vm.captions?.(), audioRoom: rooms ? vm.audioRoom() : undefined, pointerLock: vm.wantsPointerLock(), saves: vm.takeSaves(), meshes, log: log ? JSON.parse(log).slice(0, 32) : undefined },
          buffers,
        );
      } catch {
        fail();
      }
    };
  } catch {
    fail();
  }
};
