// Only the private port carries project data. Imports and Wasm come from the trusted host.
self.onmessage = async ({ data, ports: [port] }) => {
  self.onmessage = null;
  function fail() {
    port.postMessage(null);
    self.close();
  }
  try {
    const { default: init, Preview } = await import(data.module);
    const stream = new Blob([data.bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    await init({
      module_or_path: new Response(stream, { headers: { "Content-Type": "application/wasm" } }),
    });
    let vm;
    port.onmessage = ({ data }) => {
      try {
        if (!vm) {
          vm = new Preview(data.project);
          vm.setTracingAvailable(!!data.tracing);
          // A save the VM refuses starts the game fresh rather than failing it.
          try {
            vm.loadSaves(typeof data.saves === "string" ? data.saves : "{}");
          } catch {
            vm.loadSaves("{}");
          }
        }
        if (data.actor) vm.click(data.actor);
        if (data.orbit) vm.orbit(...data.orbit);
        if (data.touch) vm.setTouches(data.touch);
        if (typeof data.pad === "string") vm.setGamepad(data.pad);
        if (typeof data.mouse === "string") vm.setMouseButtons(data.mouse);
        if (Object.hasOwn(data, "locked")) vm.setPointerLocked(data.locked === true);
        const keys = JSON.stringify(data.keys);
        const frame = Object.hasOwn(data, "guestKeys")
          ? vm.stepRoom(data.seconds, keys, JSON.stringify(data.guestKeys))
          : vm.step(data.seconds, keys);
        if (frame.length > 1024 * 1024) return fail();
        port.postMessage({ frame, scene: vm.sceneIndex(), environment: vm.environment?.(), audio: vm.audio?.(), pointerLock: vm.wantsPointerLock(), saves: vm.takeSaves() });
      } catch {
        fail();
      }
    };
  } catch {
    fail();
  }
};
