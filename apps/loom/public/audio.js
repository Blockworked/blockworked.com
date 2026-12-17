import { reference } from "./media.js";
import { library, pack, unpack } from "./model-data.js";
import { prefabScenes } from "./prefab.js";

// The decoder only sees files the author picks. Shared projects carry mono PCM.
const rate = 22050;
const maxSamples = rate * 10;
export const audioTypes = ".wav,.ogg,.flac,.mp3";

export function validateAudio(item, names, detached = false) {
  const { name, audio } = item;
  if (name.trim() !== name || names.has(name))
    throw Error("Choose a unique sound name without leading or trailing spaces.");
  names.add(name);
  if (detached && reference(audio)) {
    if (audio[2] % 4 !== 0 || audio[2] > maxSamples * 4 || audio[1] !== Math.ceil(audio[2] / 4096))
      throw Error("Invalid audio length.");
    return;
  }
  if (
    !Array.isArray(audio) ||
    !audio.length ||
    audio.length > Math.ceil(maxSamples / 1024) ||
    audio.some(
      (v, i) =>
        typeof v !== "string" ||
        v.length > 4096 ||
        v.length % 4 ||
        (i < audio.length - 1 && v.length !== 4096) ||
        !/^[0-9a-f]+$/.test(v),
    ) ||
    samples(audio) > maxSamples
  )
    throw Error("Invalid sound. Reimport a clip up to 10 seconds long.");
}

const samples = (audio) => audio.reduce((n, chunk) => n + chunk.length / 4, 0);
export const audioDuration = (item) => (samples(item.audio) / rate).toFixed(2) + " s";

export async function readAudio(file, name) {
  if (!file.size || file.size > 4 * 1024 * 1024) throw Error("Choose a sound up to 4 MiB.");
  let decoded;
  try {
    decoded = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await file.arrayBuffer());
  } catch {
    throw Error("Cannot decode this sound. Try a WAV, OGG, FLAC or MP3 supported by this browser.");
  }
  if (decoded.numberOfChannels > 2 || !decoded.length || decoded.length > maxSamples)
    throw Error("Choose a mono or stereo sound up to 10 seconds long.");
  const left = decoded.getChannelData(0);
  const right = decoded.numberOfChannels === 1 ? left : decoded.getChannelData(1);
  const pcm = new Int16Array(left.length);
  for (let i = 0; i < pcm.length; i++)
    pcm[i] = Math.round(32767 * Math.min(1, Math.max(-1, (left[i] + right[i]) * 0.5)));
  return { name, audio: pack(pcm) };
}

export function waveform(canvas, item) {
  const pcm = unpack(item.audio, Int16Array);
  const ctx = canvas.getContext("2d");
  const mid = canvas.height / 2;
  ctx.fillStyle = getComputedStyle(document.body).getPropertyValue("--accent");
  const step = pcm.length / canvas.width;
  for (let x = 0; x < canvas.width; x++) {
    let high = 0,
      low = 0;
    for (let i = Math.floor(x * step); i < Math.min(pcm.length, Math.ceil((x + 1) * step)); i++) {
      high = Math.max(high, pcm[i]);
      low = Math.min(low, pcm[i]);
    }
    ctx.fillRect(x, mid - (high / 32768) * mid, 1, 1 + ((high - low) / 32768) * mid);
  }
  return canvas;
}

// Update literal slots only. Computed sound names remain the author's expressions.
export function soundSlots(actor) {
  const slots = [];
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    const field = node.op === "SoundPlaying" ? node.args?.[0] : node.sound;
    if (field?.kind === "Text") slots.push(field);
    for (const child of Object.values(node)) visit(child);
  };
  visit(actor.strands);
  visit(actor.floating_values);
  return slots;
}

export function renameSound(project, before, after) {
  for (const scene of [...project.scenes, ...prefabScenes(project)]) {
    const actors = scene.id === project.active_scene ? project.actors : scene.actors;
    for (const actor of actors)
      for (const field of soundSlots(actor)) if (field.value.trim() === before) field.value = after;
  }
}

export function addSoundBlocks(draft, entry) {
  const actor = draft.project.actors.find((a) => a.id === draft.selected_actor);
  if (!actor) throw Error("Select an actor first.");
  if (draft.project.actors.reduce((n, a) => n + a.strands.length, 0) >= 256)
    throw Error("Remove an unused script before adding another sound.");
  const id = () => crypto.randomUUID().replaceAll("-", "");
  const block = (kind) => ({ id: id(), kind });
  actor.strands.push({
    id: id(),
    x: Math.min(1e6, Math.max(-470, ...actor.strands.map((s) => s.x)) + 510),
    y: 40,
    instructions: [
      block({ type: "WhenStarted" }),
      block({
        type: "PlaySound",
        sound: { kind: "Text", value: entry.name },
        volume: { kind: "Number", value: 100 },
        pitch: { kind: "Number", value: 1 },
        loop: false,
        bus: "Sfx",
      }),
    ],
  });
}

function makeBuffer(context, item) {
  validateAudio(item, new Set());
  const pcm = unpack(item.audio, Int16Array);
  const buffer = context.createBuffer(1, pcm.length, rate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 32768;
  return buffer;
}

function pcmBuffer(context, samples) {
  const buffer = context.createBuffer(1, samples.length, rate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768;
  return { samples, buffer };
}

export function soundPreview(button) {
  let context, current;
  function stop() {
    if (!context) return;
    const previous = context;
    current = context = null;
    button.textContent = "Play sound";
    previous.close().catch(() => {});
  }
  window.addEventListener("pagehide", stop);
  return {
    stop,
    select(item) {
      if (current && current !== item?.id) stop();
      if (item?.audio) button.textContent = current ? "Stop sound" : "Play sound";
    },
    toggle(item) {
      const playing = current === item.id;
      stop();
      if (playing) return;
      try {
        const ctx = (context = new AudioContext());
        const node = ctx.createBufferSource();
        node.buffer = makeBuffer(ctx, item);
        node.connect(ctx.destination);
        node.onended = () => {
          if (context === ctx) stop();
        };
        node.start();
        current = item.id;
        button.textContent = "Stop sound";
      } catch {
        stop();
        throw Error("Cannot preview this sound. Check your audio output and reimport the clip.");
      }
    },
  };
}

function parseState(json) {
  if (typeof json !== "string" || json.length > 16384) throw Error("Invalid audio frame.");
  const state = JSON.parse(json);
  if (!Array.isArray(state) || state.length > 32) throw Error("Invalid audio frame.");
  for (const row of state) {
    if (!Array.isArray(row) || row.length !== 7) throw Error("Invalid voice.");
    const [id, name, gain, pitch, loop, pan, wet] = row;
    if (
      !Number.isInteger(id) ||
      typeof name !== "string" ||
      name.length > 64 ||
      !Number.isFinite(gain) ||
      gain < 0 ||
      gain > 8 ||
      !Number.isFinite(pitch) ||
      pitch < 0.125 ||
      pitch > 4 ||
      typeof loop !== "boolean" ||
      !Number.isFinite(pan) ||
      Math.abs(pan) > 1 ||
      !Number.isFinite(wet) ||
      wet < 0 ||
      wet > 1
    )
      throw Error("Invalid voice.");
  }
  return state;
}

// Blockloom's reverb room: mix, size, decay, damping and wander. Returns
// null for a dry room and undefined for anything malformed.
export function reverbRoom(room) {
  if (!(room instanceof Float32Array) || room.length !== 5) return undefined;
  const [mix, size, decay, damping, wander] = room;
  if (![mix, size, damping, wander].every((n) => n >= 0 && n <= 1) || !(decay >= 0.1 && decay <= 20))
    return undefined;
  return mix <= 0.001 ? null : [mix, size, decay, damping, wander];
}

// A stereo tail like Blockloom's: it falls 60 dB in the decay over the room's
// scale, darkens as it falls by the damping, and wanders by the excursion.
export function roomImpulse(sampleRate, [, size, decay, damping, wander], random = Math.random) {
  const tail = Math.min(6, Math.max(0.05, decay / (0.4 + 1.6 * size)));
  const delay = Math.round(sampleRate * 0.03 * size);
  const length = delay + Math.ceil(tail * sampleRate);
  const channels = [0, 1].map((c) => {
    const out = new Float32Array(length);
    let low = 0;
    for (let i = delay; i < length; i++) {
      const t = (i - delay) / sampleRate;
      const k = 1 - 0.8 * damping * Math.min(1, t / tail) * 0.95;
      low += k * (random() * 2 - 1 - low);
      const sway = 1 + 0.25 * wander * Math.sin(2 * Math.PI * 0.7 * t + c);
      out[i] = low * 10 ** ((-3 * t) / tail) * sway;
    }
    return out;
  });
  return { length, channels };
}

// A snapshot can start only sounds in this project. No URLs or audio bytes cross the port.
export function gameAudio(project) {
  const assets = new Map(
    Object.values(library(project))
      .filter((v) => v.audio)
      .map((v) => [v.name, v]),
  );
  const active = new Map(),
    buffers = new Map();
  let context,
    output,
    disabled = false;
  function destroy() {
    active.clear();
    buffers.clear();
    context?.close().catch(() => {});
    context = null;
    disabled = true;
  }
  // Blockloom's built-in thunder: its voices have an empty name, and the
  // worker sends its samples once, before the first frame that plays it.
  let thunder;
  // The reverb room, as the worker last sent it, and whether the tail has it.
  let room = null,
    tail,
    roomBuilt = false;
  function buildRoom() {
    if (!context || roomBuilt) return;
    roomBuilt = true;
    if (!room) {
      tail.buffer = null;
      return;
    }
    const { length, channels } = roomImpulse(context.sampleRate, room);
    const buffer = context.createBuffer(2, length, context.sampleRate);
    channels.forEach((samples, c) => buffer.copyToChannel(samples, c));
    tail.buffer = buffer;
  }
  function sync(json, thunderSamples, roomUpdate) {
    if (thunderSamples) thunder = thunderSamples;
    if (roomUpdate !== undefined) {
      room = roomUpdate;
      roomBuilt = false;
    }
    if (disabled) return;
    buildRoom();
    if (json == null) return;
    const state = parseState(json);
    const keep = new Set(state.map(([id]) => id));
    for (const [id, voice] of active) {
      if (keep.has(id)) continue;
      voice.node.stop();
      voice.pan.disconnect();
      voice.send.disconnect();
      active.delete(id);
    }
    for (const [id, name, gain, pitch, loop, pan, wet] of state) {
      if (name === "" ? !thunder : !assets.has(name)) continue;
      if (!context) {
        try {
          context = new AudioContext();
          output = context.createDynamicsCompressor();
          output.connect(context.destination);
          tail = context.createConvolver();
          tail.connect(output);
          buildRoom();
        } catch {
          return destroy();
        }
      }
      let voice = active.get(id);
      const fresh = !voice;
      if (fresh) {
        if (name === "") {
          if (buffers.get("")?.samples !== thunder) buffers.set("", pcmBuffer(context, thunder));
        } else if (!buffers.has(name)) buffers.set(name, makeBuffer(context, assets.get(name)));
        const node = context.createBufferSource();
        voice = {
          node,
          gain: context.createGain(),
          pan: context.createStereoPanner(),
          send: context.createGain(),
        };
        node.buffer = name === "" ? buffers.get("").buffer : buffers.get(name);
        node.loop = loop;
        node.connect(voice.gain).connect(voice.pan).connect(output);
        // Blockloom adds the tail over the dry sound at the room's mix.
        voice.pan.connect(voice.send).connect(tail);
        active.set(id, voice);
      }
      if (voice.gain.gain.value !== Math.fround(gain)) voice.gain.gain.value = gain;
      if (voice.node.playbackRate.value !== Math.fround(pitch)) voice.node.playbackRate.value = pitch;
      if (voice.pan.pan.value !== Math.fround(pan)) voice.pan.pan.value = pan;
      if (voice.send.gain.value !== Math.fround(wet)) voice.send.gain.value = wet;
      if (fresh) voice.node.start();
    }
  }
  return { sync, destroy };
}
