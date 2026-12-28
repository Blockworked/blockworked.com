export function addGpuiDefaults(world) {
  world.soundscape.reverb_buses = ["Sfx"];
  Object.assign(world.lighting2d, { bounce: 0, bounce_color: "#B4B4B4", bounce_cell: 8 });
  Object.assign(world.clouds, {
    blockiness: 0,
    step_size: 8,
    edge_softness: 0.25,
    top_tint: "#FFF9F3",
    underside_tint: "#D3E1FF",
    sun_light: 1,
    reuse: false,
  });
  return world;
}

export function addGpuiProjectDefaults(project) {
  project.android.headset = false;
  Object.assign(project.settings.quality, { vr_edges: "Full", vr_mode: "Default", vr_refresh_hz: 0 });
  for (const { world } of [project, ...project.scenes]) addGpuiDefaults(world);
}
