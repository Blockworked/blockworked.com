// Rooms travel separately from voice snapshots. Old players keep the dry path.
const unit = (value) => Number.isFinite(value) && value >= 0 && value <= 1;
const serial = (value) => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;

export function validRoom(spec) {
  return Array.isArray(spec) && spec.length === 5 &&
    [spec[0], spec[1], spec[3], spec[4]].every(unit) &&
    Number.isFinite(spec[2]) && spec[2] >= 0.1 && spec[2] <= 20;
}

export function readRoom(json) {
  const bad = () => new Error("Invalid audio room: reload the game");
  if (typeof json !== "string" || json.length > 4096) throw bad();
  const frame = JSON.parse(json);
  if (!Array.isArray(frame) || frame.length !== 4) throw bad();
  const [version, epoch, spec, rows] = frame;
  if (version !== 1 || !serial(epoch) || !Array.isArray(rows) || rows.length > 32) throw bad();
  if (spec === null) {
    if (rows.length) throw bad();
    return null;
  }
  if (!validRoom(spec) || spec[0] <= 0.001) throw bad();
  const sends = new Map();
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== 2) throw bad();
    const [id, wet] = row;
    if (!serial(id) || sends.has(id) || !(wet === 0 || wet === spec[0])) throw bad();
    sends.set(id, wet);
  }
  return { epoch, spec, sends };
}

// Two decorrelated noise tails share the native room scale and 60 dB decay.
// A fixed sequence keeps the same room repeatable across scene changes.
export function roomImpulse(rate, spec) {
  if (!Number.isFinite(rate) || rate < 8000 || rate > 192000 || !validRoom(spec))
    throw Error("Invalid room parameters: check the sample rate and reverb settings");
  const [, size, decay, damping, excursion] = spec;
  const tail = Math.min(6, decay / (0.4 + 1.6 * size));
  const delay = Math.round(rate * 0.03 * size);
  const length = delay + Math.ceil(tail * rate);
  const drop = 10 ** (-3 / (tail * rate));
  const slope = (0.76 * damping) / (tail * rate);
  const channels = [0, 1].map((channel) => {
    let seed = channel ? 0x497e71eb : 0x5d1822c9;
    let low = 0, level = 1, sway = 1;
    const samples = new Float32Array(length);
    for (let i = delay; i < length; i++) {
      const elapsed = i - delay;
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      low += (1 - slope * elapsed) * (seed / 0x80000000 - low);
      if ((elapsed & 63) === 0)
        sway = 1 + 0.25 * excursion * Math.sin((2 * Math.PI * 0.7 * elapsed) / rate + channel);
      samples[i] = low * level * sway;
      level *= drop;
    }
    return samples;
  });
  return { length, channels };
}

// One parallel convolver per room. A send taps the panned voice before
// compression, so muting or changing pitch never starts another source.
export function roomOutput() {
  let room, tail, cached;
  let unavailable = false;
  function reset(voices) {
    if (!tail) return;
    for (const voice of voices.values()) detach(voice);
    tail.disconnect();
    tail = null;
  }
  function detach(voice) {
    if (!voice.send) return;
    voice.pan.disconnect(voice.send);
    voice.send.disconnect();
    voice.send = null;
  }
  function connect(context, output) {
    const shape = room.spec.slice(1).join(",");
    if (cached?.shape !== shape) {
      const { length, channels } = roomImpulse(context.sampleRate, room.spec);
      const buffer = context.createBuffer(2, length, context.sampleRate);
      channels.forEach((samples, channel) => buffer.copyToChannel(samples, channel));
      cached = { shape, buffer };
    }
    const node = context.createConvolver();
    node.buffer = cached.buffer;
    node.connect(output);
    tail = node;
  }
  return {
    reset,
    update(json, voices) {
      if (json === undefined) return;
      const next = readRoom(json);
      const sameShape = room && next && room.epoch === next.epoch &&
        next.spec.every((value, index) => index === 0 || value === room.spec[index]);
      if (!sameShape) reset(voices);
      room = next;
      if (!room) cached = null;
    },
    route(context, output, voice, id) {
      const wet = room?.sends.get(id);
      if (!wet || unavailable || !context.createConvolver) return detach(voice);
      if (!tail) {
        try {
          connect(context, output);
        } catch {
          // Keep dry playback if a device rejects stereo convolution.
          unavailable = true;
          cached = null;
          return;
        }
      }
      if (!voice.send) {
        voice.send = context.createGain();
        voice.send.gain.value = wet;
        voice.pan.connect(voice.send).connect(tail);
      } else if (voice.send.gain.value !== Math.fround(wet)) {
        voice.send.gain.value = wet;
      }
    },
    close(voices) {
      reset(voices);
      room = cached = null;
    },
  };
}
