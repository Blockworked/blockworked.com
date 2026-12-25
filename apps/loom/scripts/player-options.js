// The user clicked the page, so only the page has activation at startup.
function hostedMouse(canvas, channel) {
  const request = canvas.requestPointerLock;
  const hint = document.getElementById("mouse-hint");
  hint.style.top = "76px";
  let external = false;
  let menu = false;
  let wanted = false;
  let timer;
  function ask() {
    hint.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => {
      hint.hidden = true;
    }, 4000);
  }
  canvas.addEventListener("blockloom-unlock", () => {
    external = wanted = false;
    menu = true;
    hint.hidden = true;
    channel.postMessage("unlock");
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") channel.postMessage("escape");
  });
  canvas.requestPointerLock = function () {
    menu = false;
    wanted = true;
    if (external || !matchMedia("(any-pointer: fine)").matches) return;
    if (navigator.userActivation?.isActive) return request.call(canvas);
    channel.postMessage("capture");
  };
  window.addEventListener("focus", () => channel.postMessage("return"));
  document.addEventListener("pointerlockchange", () => {
    if (menu) {
      hint.hidden = true;
      if (document.pointerLockElement) document.exitPointerLock();
      return;
    }
    channel.postMessage(document.pointerLockElement ? "captured" : document.hasFocus() ? "released" : "lost");
  });
  // The page's copies of a held mouse are untrusted. Anything else is a free cursor.
  canvas.addEventListener("pointermove", (event) => {
    if (!wanted || !event.isTrusted || event.pointerType !== "mouse" || document.pointerLockElement) return;
    event.stopPropagation();
    if (!external && hint.hidden) ask();
  });
  function edge(event) {
    if (
      !external &&
      !document.pointerLockElement &&
      event.clientY < (event.pointerType === "touch" ? 44 : 12)
    )
      channel.postMessage("tools");
  }
  canvas.addEventListener("pointermove", edge);
  canvas.addEventListener("pointerdown", edge);
  return (data) => {
    if (typeof data?.captured === "boolean") {
      external = data.captured;
      if (external || menu || data.menu) hint.hidden = true;
      else ask();
    } else if (external && data?.pointer) {
      const init = {
        ...data.pointer,
        pointerType: "mouse",
        isPrimary: true,
        bubbles: true,
        clientX: innerWidth / 2,
        clientY: innerHeight / 2,
      };
      const event = init.type === "wheel" ? new WheelEvent("wheel", init) : new PointerEvent(init.type, init);
      if (init.type === "pointermove") event.getCoalescedEvents = () => [event];
      canvas.dispatchEvent(event);
    }
  };
}

// Apply preferences only to the verified, in-memory copy. Preserve 64-bit seeds and IDs.
function graphicsPack(text, graphics) {
  if (!graphics?.preset && !graphics?.rayTracing) return text;
  const pack = JSON.parse(text, (_, value, context) => {
    if (typeof value !== "number" || Math.abs(value) <= Number.MAX_SAFE_INTEGER) return value;
    if (JSON.rawJSON && context?.source) return JSON.rawJSON(context.source);
    throw Error("This browser cannot preserve large game IDs. Use the default graphics settings.");
  });
  const project = pack.project;
  if (["Low", "Medium", "High", "Ultra"].includes(graphics.preset)) {
    project.settings ??= {};
    project.settings.quality ??= {};
    project.settings.quality.preset = graphics.preset;
  }
  if (graphics.rayTracing === "on" || graphics.rayTracing === "off") {
    for (const scene of [project, ...(project.scenes ?? [])]) {
      if (scene.world?.mode !== "ThreeD") continue;
      const lighting = (scene.world.lighting ??= {});
      lighting.ray_tracing ??= {};
      const rays = lighting.ray_tracing;
      rays.enabled = graphics.rayTracing === "on";
      if (!rays.enabled) continue;
      if (["Hybrid", "PathTraced"].includes(graphics.tracingMode)) rays.mode = graphics.tracingMode;
      if (rays.mode !== "PathTraced") continue;
      for (const [key, limit] of [["paths", 16], ["bounces", 8]]) {
        const count = graphics[key];
        if (Number.isInteger(count) && count >= 1 && count <= limit) rays[key] = count;
      }
      if (["Auto", "Filter", "None"].includes(graphics.denoiser)) rays.denoiser = graphics.denoiser;
    }
  }
  return JSON.stringify(pack);
}

// The WebGPU swap chain clears the canvas after presentation. Read a presented frame.
async function captureFrame(canvas) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  const stream = canvas.captureStream(15);
  video.srcObject = stream;
  const stop = () => stream.getTracks().forEach((track) => track.stop());
  const timeout = setTimeout(stop, 2400);
  try {
    await video.play();
    const image = document.createElement("canvas");
    image.width = 640;
    image.height = 360;
    const ctx = image.getContext("2d");
    const scale = Math.max(640 / video.videoWidth, 360 / video.videoHeight);
    const w = video.videoWidth * scale,
      h = video.videoHeight * scale;
    ctx.drawImage(video, (640 - w) / 2, (360 - h) / 2, w, h);
    const pixels = ctx.getImageData(0, 0, 640, 360).data;
    if (!pixels.some((v, i) => v !== pixels[i % 4])) throw Error("Empty frame");
    return pixels;
  } finally {
    clearTimeout(timeout);
    stop();
    video.srcObject = null;
  }
}
