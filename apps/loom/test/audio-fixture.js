import { library, pack } from "../public/model-data.js";
import { start3D } from "../public/scene.js";
import starter from "../src/starter.json" with { type: "json" };

export const num = (value) => ({ kind: "Number", value });
export const text = (value) => ({ kind: "Text", value });
export const start = { type: "WhenStarted" };
export const space = { type: "WhenKeyPressed", key: "space" };
export const strand = (...blocks) => ({
  x: 0, y: 0, id: crypto.randomUUID(),
  instructions: blocks.map((kind) => ({ id: crypto.randomUUID(), kind })),
});
export const play = (name, target = "", loop = true) => ({
  ...(target === null ? { type: "PlaySound" } : { type: "PlaySoundAt", target: text(target) }),
  sound: text(name), volume: num(100), pitch: num(1), bus: "Sfx", loop,
});

function fixture() {
  const project = structuredClone(starter);
  project.scenes[0].actors = project.actors;
  project.scenes[0].world = project.world;
  for (const actor of project.actors) actor.strands = [];
  return project;
}

function addClip(project, index, name, frames) {
  const samples = new Int16Array(frames);
  for (let i = 0; i < samples.length; i += 315) samples[i] = 4000;
  library(project, true)["audio-" + String(index).repeat(32)] = { name, audio: pack(samples) };
}

export function clockProject() {
  const p = fixture();
  addClip(p, 1, "Pump", 44100);
  addClip(p, 2, "Hit", 2205);
  p.actors[0].strands = [
    strand(start, play("Pump", null)),
    strand(space, { type: "SetSoundPitch", sound: text("Pump"), pitch: num(2) }, play("Hit", null, false)),
  ];
  return p;
}

// A fixed plane separates the speaker at -2 from the camera at +2. Moving
// back to +6 changes only the wall path, keeping the distance at 4 m.
export function workshop(count = 1, rate = 60) {
  const p = start3D(fixture());
  p.world.fixed_rate = rate;
  p.world.camera.position = [0, 2, 0];
  p.world.camera.look_at = [0, 0, -1];
  p.world.gravity = [0, 0, 0];
  Object.assign(p.world.soundscape.occlusion, { enabled: true, wall_gain: 0.25, obstruction: 0 });
  const source = p.actors[0];
  source.components = source.components.filter((c) => c.component !== "Body");
  source.components[0].placement.position = [0, 6, 0];
  const go = (y) => ({ type: "GoTo", x: num(0), y: num(y), z: num(0) });
  const blocks = [];
  for (let i = 0; i < count; i++) {
    const index = Math.floor(i / 8);
    const name = "Tool" + index;
    if (i % 8 === 0) addClip(p, index, name, 2205);
    blocks.push(play(name));
  }
  source.strands = [
    strand(start, ...blocks),
    strand(space, go(-2)),
    strand({ type: "WhenKeyPressed", key: "enter" }, go(6)),
  ];
  return p;
}

export function bellProject(blocked = false) {
  const p = workshop();
  const source = p.actors[0];
  source.components[0].placement.position = [2, blocked ? -2 : 2, 0];
  source.strands = [strand(start, play("Tool0", "", false))];
  const guard = structuredClone(source);
  guard.name = "Guard";
  guard.id = "guard";
  guard.components[0].placement.position = [0, 2, 0];
  guard.strands = [strand({ type: "WhenMessage", name: "Bell" }, { type: "Say", text: text("Investigate") })];
  p.actors.push(guard);
  p.world.soundscape.hearing = [{
    sound: "Tool0", player: "Guard", listeners: ["Guard"], message: "Bell",
    path: "Direct", caption: "Bell", directional: true,
  }];
  return p;
}

// The 2D Chirper case uses one clip on two buses. The second scene is dry.
export function chirper(buses = []) {
  const p = fixture();
  p.world.soundscape.reverb_buses = buses;
  const pcm = Int16Array.from({ length: 11025 }, (_, i) => 12000 * Math.sin(2 * Math.PI * 440 * i / 22050));
  library(p, true)["audio-" + "1".repeat(32)] = { name: "chirp", audio: pack(pcm) };
  const source = p.actors[0];
  source.name = "Chirper";
  const dry = structuredClone(p.scenes[0]);
  dry.id = "later";
  dry.name = "Outside";
  dry.path = "assets/scenes/Outside.blockscene";
  for (const actor of dry.actors) actor.id = "next-" + actor.id;
  dry.actors[0].strands = [strand({ type: "WhenSceneStarts" }, play("chirp", null))];
  p.scenes.push(dry);
  source.strands = [
    strand(start, play("chirp", null), { type: "SetBusVolume", bus: "Sfx", volume: num(50) },
      { ...play("chirp", null), bus: "Music" }, { type: "Wait", duration: num(0.1) },
      { type: "SetReverb", preset: "Cave" }),
    strand({ type: "WhenKeyPressed", key: "enter" }, { type: "SetReverb", preset: "Off" }),
    strand(space, { type: "SwitchScene", scene: text("Outside"), transition: text("Cut") }),
  ];
  return p;
}
