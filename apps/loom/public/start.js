const status = document.getElementById("status");
function fail(message) {
  status.className = "error";
  status.textContent = message;
  if (window.parent !== window) window.parent.loomWorkspace?.fail(message);
}
async function start() {
  if (window === window.top) {
    const params = new URLSearchParams(location.search);
    if (params.get("standalone") !== "1") {
      params.set("view", "code");
      return location.replace("/studio?" + params);
    }
    const { isStoredDraft } = await import("./draft-store.js");
    if (isStoredDraft(localStorage.getItem("blockloom.draft.v1")))
      return location.replace("/studio?view=code");
  }
  // The first cold Vulkan adapter request can return null. GPUI probes again at startup.
  const adapter = navigator.gpu?.requestAdapter().catch(() => null);
  const wasm = await import("./blockloom_web.js");
  const { default: init, studio } = wasm;
  window.studio = studio;
  window.sharing = {
    share: wasm.shareProject,
    join: wasm.joinProject,
    receive: wasm.receiveEdits,
    snapshot: wasm.shareSnapshot,
    stop: wasm.stopSharing,
  };
  const response = await fetch("/blockloom_web.bin");
  if (!response.ok) throw new Error("Missing editor module");
  const body = response.body.pipeThrough(new DecompressionStream("gzip"));
  await adapter;
  await init({ module_or_path: new Response(body, { headers: { "Content-Type": "application/wasm" } }) });
  setTimeout(() => {
    if (status.isConnected) fail("Graphics startup stalled. Enable WebGPU or WebGL2 and reload.");
  }, 30000);
}
start().catch((error) => {
  console.error(error);
  fail(
    typeof error === "string"
      ? error
      : "Could not open Blockloom. Check browser graphics support and reload.",
  );
});
