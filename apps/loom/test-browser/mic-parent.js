// Test fixture only. The parent must inject a synthetic stream factory.
async function monitor(stream, signal, publish, fail) {
  const context = new AudioContext({ sinkId: { type: "none" } });
  let source, meter;
  signal.addEventListener("abort", () => {
    source?.disconnect();
    meter?.port.close();
    meter?.disconnect();
    context.close().catch(() => {});
  }, { once: true });
  // Chromium's worklet loader bypasses the fixture's intercepted HTTP requests.
  const response = await fetch("./mic-meter.js", { signal });
  const url = URL.createObjectURL(await response.blob());
  try {
    await context.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  if (signal.aborted) return;
  source = context.createMediaStreamSource(stream);
  meter = new AudioWorkletNode(context, "windmill-meter", { numberOfOutputs: 0 });
  meter.onprocessorerror = fail;
  meter.port.onmessage = ({ data }) => publish(data);
  source.connect(meter);
  await context.resume();
}

// Like hosted play, the credentialless frame gets a port and no parent privileges.
export function mount({ port, open, attach = monitor, now = () => performance.now() }) {
  const lifetime = new AbortController();
  const options = { signal: lifetime.signal };
  const ask = document.querySelector("#ask");
  const agree = document.querySelector("#agree");
  const status = document.querySelector("#status");
  const level = document.querySelector("#level");
  const toggle = document.querySelector("#toggle");
  let session, armedUntil = 0, button = false, space = false, sent = false;
  const foreground = () => !document.hidden && document.hasFocus();
  const gesture = (event) => event.isTrusted && navigator.userActivation.isActive && foreground();

  function update() {
    const blow = button || space || Boolean(session?.held);
    if (sent !== blow) port.postMessage({ v: 1, blow });
    sent = blow;
    toggle.setAttribute("aria-pressed", String(button));
  }

  function stop(reason = "Off") {
    const previous = session;
    session = undefined;
    armedUntil = 0;
    previous?.controller.abort();
    agree.hidden = true;
    ask.disabled = false;
    status.textContent = reason;
    level.textContent = "Unavailable";
    update();
  }

  function check() {
    if (armedUntil && now() >= armedUntil) stop();
    if (session && now() >= session.deadline) stop("Unavailable");
    if (session?.track && session.track.readyState !== "live") stop("Unavailable");
  }

  function leave() {
    button = space = false;
    stop();
  }

  function destroy() {
    leave();
    lifetime.abort();
    clearInterval(timer);
    port.close();
  }

  ask.addEventListener("click", (event) => {
    if (!gesture(event) || session) return;
    if (window !== window.top || !isSecureContext || !open) return stop("Unavailable");
    armedUntil = now() + 10000;
    status.textContent = "Turn the windmill with local input? Space works without it.";
    agree.hidden = false;
  }, options);
  agree.addEventListener("click", async (event) => {
    check();
    if (!gesture(event) || !armedUntil) return;
    armedUntil = 0;
    agree.hidden = ask.disabled = true;
    status.textContent = "Starting";
    const active = { controller: new AbortController(), deadline: now() + 5000, sequence: 0 };
    session = active;
    const { signal } = active.controller;
    const fail = () => {
      if (session === active) stop("Unavailable");
    };
    function publish(reading) {
      if (session !== active) return;
      if (!foreground()) return leave();
      const { sequence, level: percent, held } = reading ?? {};
      if (active.track.readyState !== "live" || now() >= active.deadline || !Number.isSafeInteger(sequence) ||
          !Number.isInteger(percent) || percent < 0 || percent > 100 || typeof held !== "boolean")
        return fail();
      if (sequence <= active.sequence) return;
      active.sequence = sequence;
      active.deadline = now() + 300;
      active.held = held;
      status.textContent = "Active";
      level.textContent = percent + "%";
      update();
    }
    try {
      const stream = await open(signal);
      const original = stream.getTracks();
      const close = () => {
        for (const track of new Set([...original, ...stream.getTracks()])) track.stop();
      };
      if (signal.aborted) return close();
      signal.addEventListener("abort", close, { once: true });
      const [track] = stream.getAudioTracks();
      if (!foreground() || now() >= active.deadline || original.length !== 1 ||
          track?.readyState !== "live" || track.muted) return fail();
      active.track = track;
      for (const event of ["ended", "mute"]) track.addEventListener(event, fail, { signal });
      for (const event of ["addtrack", "removetrack"]) stream.addEventListener(event, fail, { signal });
      await attach(stream, signal, publish, fail);
    } catch {
      fail();
    }
  }, options);
  document.querySelector("#stop").addEventListener("click", () => stop(), options);
  toggle.addEventListener("click", (event) => {
    if (!gesture(event)) return;
    button = !button;
    update();
  }, options);
  for (const type of ["keydown", "keyup"]) {
    window.addEventListener(type, (event) => {
      if (!event.isTrusted || event.code !== "Space" || !foreground()) return;
      event.preventDefault();
      space = type === "keydown";
      update();
    }, options);
  }
  window.addEventListener("blur", leave, options);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) leave();
  }, options);
  window.addEventListener("pagehide", destroy, options);
  const timer = setInterval(check, 50);
  stop();
  return { check, destroy };
}
