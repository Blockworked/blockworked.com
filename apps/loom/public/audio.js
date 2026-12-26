import { roomOutput } from "./audio-room.js";
import { soundControls } from "./audio-controls.js";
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

function visitBlocks(actor, inspect) {
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    inspect(node);
    for (const child of Object.values(node)) visit(child);
  };
  visit(actor.strands);
  visit(actor.floating_values);
}

// Update literal slots only. Computed sound names remain the author's expressions.
export function soundSlots(actor) {
  const slots = [];
  visitBlocks(actor, (node) => {
    const field = node.op === "SoundPlaying" ? node.args?.[0] : node.sound;
    if (field?.kind === "Text") slots.push(field);
  });
  return slots;
}

// Resolve the old name in the active scene before Game view renames or removes the actor.
export function reconcileActorSounds({ actors, world }, actor, rename = null) {
  const fold = (s) => s.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
  const ids = new Set(actors.map((a) => a.id));
  const names = new Map();
  for (const { id, name } of actors) {
    const key = fold(name);
    if (!names.has(key)) names.set(key, []);
    names.get(key).push(id);
  }
  for (const values of names.values()) values.sort();
  // An empty player disables gating. A deleted ID can also be a reusable actor name.
  let missing;
  const absent = () => (missing ??= "missing-" + crypto.randomUUID().replaceAll("-", ""));
  const self = (s) => /^(me|myself)$/i.test(s);
  const taken = rename && (ids.has(rename) || names.get(fold(rename))?.some((id) => id !== actor.id));
  const cueName = rename && new TextEncoder().encode(rename).length <= 128 && !/[,\p{Cc}]/u.test(rename);
  const retarget = (value, emitter = false) => {
    const key = value.trim();
    if (!key || (emitter && self(key))) return value;
    if (ids.has(key)) return !rename && key === actor.id ? absent() : value;
    const matches = names.get(fold(key));
    if (!matches || (emitter && matches.length !== 1)) return value;
    const owner = matches[0];
    if (owner === actor.id) {
      if (!rename) return absent();
      if (!taken && (emitter ? !self(rename) : cueName)) return rename;
    } else if (!rename || fold(rename) !== fold(key)) return value;
    return emitter && self(owner) ? absent() : owner;
  };
  for (const cue of world.soundscape?.hearing ?? []) {
    if (cue.player) cue.player = retarget(cue.player);
    if (cue.listeners) {
      cue.listeners = rename
        ? cue.listeners.map((s) => retarget(s))
        : cue.listeners.filter((s) => retarget(s) === s);
    }
  }
  for (const owner of actors) {
    visitBlocks(owner, (node) => {
      if (!["PlaySoundAt", "StopEmitterSound", "RetuneEmitterSound"].includes(node.type)) return;
      if (node.target?.kind === "Text") node.target.value = retarget(node.target.value, true);
    });
  }
}

export function renameSound(project, before, after) {
  for (const world of new Set([project.world, ...project.scenes.map((scene) => scene.world)]))
    for (const cue of world?.soundscape?.hearing ?? []) if (cue.sound === before) cue.sound = after;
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
  const frame = JSON.parse(json);
  const timed = Array.isArray(frame) && frame.length === 2 && frame[0] === 2;
  const state = timed ? frame[1] : frame;
  if (!Array.isArray(state) || state.length > 32) throw Error("Invalid audio frame.");
  const seen = new Set();
  for (const row of state) {
    if (!Array.isArray(row) || row.length !== (timed ? 7 : 6)) throw Error("Invalid voice.");
    const [id, name, gain, pitch, loop, pan, cursor] = row;
    if (
      !Number.isInteger(id) ||
      id < 0 ||
      id > 0xffffffff ||
      seen.has(id) ||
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
      (timed && (!Number.isFinite(cursor) || cursor < 0 || cursor > Number.MAX_SAFE_INTEGER))
    )
      throw Error("Invalid voice.");
    seen.add(id);
  }
  return state;
}

// A snapshot can start only sounds in this project. No URLs or audio bytes cross the port.
export function gameAudio(project, stage) {
  const assets = new Map(
    Object.values(library(project))
      .filter((v) => v.audio)
      .map((v) => [v.name, v]),
  );
  const active = new Map(),
    buffers = new Map(),
    waiting = new Set();
  let context, output, thunder;
  let unavailable = false, destroyed = false, paused = false, quiet = false;
  const interrupted = () => context?.state === "suspended" || context?.state === "interrupted";
  const room = roomOutput();
  const controls = stage && soundControls(stage, project, () => paused ? undefined : context?.resume());
  // A paused game is silent on purpose, so it never offers to resume audio.
  function refreshResume() {
    controls?.resume(!quiet && interrupted() && (active.size > 0 || waiting.size > 0));
  }
  function pause(value) {
    paused = value;
    if (paused || !context) quiet = paused;
    refreshResume();
    if (!context) return;
    if (paused) return void context.suspend().catch(() => {});
    context.resume().catch(() => {}).finally(() => {
      if (paused) return;
      quiet = false;
      refreshResume();
    });
  }
  function close() {
    room.close(active);
    active.clear();
    waiting.clear();
    buffers.clear();
    if (context) {
      context.onstatechange = null;
      context.close().catch(() => {});
      context = null;
    }
    output = null;
  }
  function destroy() {
    destroyed = true;
    close();
    thunder = null;
    controls?.destroy();
  }
  function stop(id, voice) {
    voice.node.stop();
    voice.pan.disconnect();
    voice.send?.disconnect();
    active.delete(id);
  }
  function buffer(name) {
    if (name === "") {
      if (buffers.get("")?.samples !== thunder) buffers.set("", pcmBuffer(context, thunder));
      return buffers.get("").buffer;
    }
    if (!buffers.has(name)) buffers.set(name, makeBuffer(context, assets.get(name)));
    return buffers.get(name);
  }
  function sync(json, thunderSamples, captions, roomUpdate) {
    if (destroyed) return;
    controls?.captions(captions);
    if (unavailable) return;
    room.update(roomUpdate, active);
    if (thunderSamples) thunder = thunderSamples;
    if (json == null) return;
    const state = parseState(json).filter(([, name]) => name === "" ? thunder?.length : assets.has(name));
    const keep = new Set(state.map(([id]) => id));
    for (const id of waiting) if (!keep.has(id)) waiting.delete(id);
    for (const [id, voice] of active) if (!keep.has(id)) stop(id, voice);
    if (state.length && !context) {
      try {
        context = new AudioContext();
        context.onstatechange = refreshResume;
        if (paused) pause(true);
        output = context.createDynamicsCompressor();
        output.connect(context.destination);
      } catch {
        unavailable = true;
        close();
        return;
      }
    }
    const held = interrupted();
    for (const [id, name, gain, pitch, loop, pan, cursor] of state) {
      let voice = active.get(id);
      if (voice && (voice.name !== name || voice.node.loop !== loop)) {
        stop(id, voice);
        voice = null;
      }
      // Drop a frozen source only once the simulation actually advances.
      // The next running snapshot decides which voices still exist.
      if (held && cursor !== undefined && (!voice || voice.cursor !== cursor)) {
        room.reset(active);
        if (voice) stop(id, voice);
        waiting.add(id);
        continue;
      }
      const fresh = !voice;
      let offset = 0;
      if (fresh) {
        const clip = buffer(name);
        if (waiting.has(id) && cursor !== undefined) {
          if (!loop && cursor >= clip.duration) continue;
          offset = loop ? cursor % clip.duration : cursor;
        }
        waiting.delete(id);
        const node = context.createBufferSource();
        voice = { name, node, gain: context.createGain(), pan: context.createStereoPanner() };
        node.buffer = clip;
        node.loop = loop;
        node.connect(voice.gain).connect(voice.pan).connect(output);
        active.set(id, voice);
      }
      voice.cursor = cursor;
      if (voice.gain.gain.value !== Math.fround(gain)) voice.gain.gain.value = gain;
      if (voice.node.playbackRate.value !== Math.fround(pitch)) voice.node.playbackRate.value = pitch;
      if (voice.pan.pan.value !== Math.fround(pan)) voice.pan.pan.value = pan;
      if (!held) room.route(context, output, voice, id);
      if (fresh) voice.node.start(0, offset);
    }
    refreshResume();
  }
  return { sync, pause, destroy };
}
