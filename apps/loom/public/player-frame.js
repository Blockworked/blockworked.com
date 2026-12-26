// This frame has an opaque origin. Accept one bootstrap from the site that served it.
const site = new URL(location.href).origin;
function boot(event) {
  if (parent === window || event.source !== parent || event.origin !== site || event.ports.length !== 1)
    return;
  window.removeEventListener("message", boot);
  const port = event.ports[0];
  const { glue, workerCode, bytes } = event.data;
  const script = (text) => URL.createObjectURL(new Blob([text], { type: "text/javascript" }));
  try {
    // The shared Wasm entrypoint only needs previewOnly. No editor bindings in this realm.
    const host = script(`
      export const previewOnly = () => true;
      export function unavailable() { throw new Error("No editor in the player"); }
      export { unavailable as readDraft, unavailable as writeDraft, unavailable as download,
               unavailable as loadCollab, unavailable as sendEdits, unavailable as openInspector, unavailable as revealAsset,
               unavailable as ready, unavailable as isStudio, unavailable as openGame, unavailable as studioState, unavailable as studioDark };
    `);
    const module = script(
      glue.replace(
        /(from ["'])\.\/(?:browser\.js|snippets\/blockloom-web-[a-f0-9]+\/inline0\.js)(?=["'])/g,
        "$1" + host,
      ),
    );
    const worker = new Worker(script(workerCode));
    worker.onerror = () => parent.postMessage("loom-worker-error", site);
    worker.postMessage({ module, bytes }, [port, bytes]);
    window.addEventListener("pagehide", () => worker.terminate(), { once: true });
  } catch {
    parent.postMessage("loom-worker-error", site);
  }
}
if (parent !== window) {
  window.addEventListener("message", boot);
  parent.postMessage("loom-player-ready", site);
}
