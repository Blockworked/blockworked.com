// Runs only inside a sandboxed frame. The parent owns all HTTP requests.
const site = new URL(location.href).origin;
window.addEventListener("message", function open(event) {
  if (parent === window || event.origin !== site || event.source !== parent || event.ports.length !== 1)
    return;
  window.removeEventListener("message", open);
  const channel = event.ports[0];
  channel.postMessage("listening");
  const request = (file, options) => {
    if (file === "scenes.json") return Promise.resolve(Response.json(event.data));
    return new Promise((resolve, reject) => {
      const { port1, port2 } = new MessageChannel();
      options.signal.addEventListener(
        "abort",
        () => {
          port1.postMessage("cancel");
          reject(options.signal.reason);
        },
        { once: true },
      );
      port1.onmessage = ({ data }) => resolve(new Response(data, { status: data ? 200 : 503 }));
      channel.postMessage({ file, retry: options.cache === "reload" }, [port2]);
    });
  };
  const error = () => {
    const message = (document.querySelector("[data-blockloom-error]") || document.getElementById("problem"))
      .textContent;
    if (message) channel.postMessage({ problem: message });
  };
  new MutationObserver(error).observe(document.body, { subtree: true, childList: true, characterData: true });
  launch(request, event.data.graphics, channel)
    .then(async () => {
      if (!window.blockloomReady) return error();
      if (window.blockloom.connect_saves) {
        const { port1, port2 } = new MessageChannel();
        const initial = new Promise((resolve) => {
          port1.onmessage = ({ data }) => resolve(data);
        });
        channel.postMessage("saves", [port2]);
        window.blockloom.connect_saves(await initial, (key, value) => port1.postMessage({ key, value }));
      }
      document.getElementById("play").click();
      await window.blockloomStarted;
      const canvas = document.getElementById("blockloom-canvas");
      canvas.focus();
      const keys = new Map(
        Object.entries({
          KeyW: "w",
          KeyA: "a",
          KeyS: "s",
          KeyD: "d",
          ArrowLeft: "ArrowLeft",
          ArrowRight: "ArrowRight",
          ArrowUp: "ArrowUp",
          ArrowDown: "ArrowDown",
          KeyR: "r",
          KeyL: "l",
          KeyC: "c",
          ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => ["Digit" + n, String(n)])),
          KeyQ: "q",
          KeyE: "e",
          KeyF: "f",
          Escape: "Escape",
          ShiftLeft: "Shift",
          Space: " ",
        }),
      );
      channel.onmessage = ({ data, ports }) => {
        if (data === "thumbnail" && ports.length === 1) {
          captureFrame(canvas).then(
            (pixels) => ports[0].postMessage(pixels, [pixels.buffer]),
            () => ports[0].postMessage(null),
          );
          return;
        }
        if (data === "focus") {
          canvas.focus({ preventScroll: true });
          // Chrome may finish focusing the iframe after this message arrives.
          return requestAnimationFrame(() => {
            if (document.hasFocus() && document.activeElement === document.body) canvas.focus();
          });
        }
        if (data?.pointer || typeof data?.captured === "boolean") return window.hostedInput(data);
        if (!keys.has(data?.code) || typeof data.down !== "boolean") return;
        if (data.down) canvas.focus();
        canvas.dispatchEvent(
          new KeyboardEvent(data.down ? "keydown" : "keyup", {
            bubbles: true,
            code: data.code,
            key: keys.get(data.code),
          }),
        );
      };
      channel.postMessage("touch-keys");
      channel.postMessage("started");
    })
    .catch((e) => channel.postMessage({ problem: String(e) }));
});
