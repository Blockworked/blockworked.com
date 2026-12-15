// The editor and covers use the same first pose as a newly started player.
export function openingClip(spec) {
  const start = spec.states.find((state) => state.name === spec.initial);
  return spec.clips.find((clip) => clip.name === start?.clip) ?? spec.clips[0];
}

export function mapSize(map) {
  return [map.tile_size[0] * map.width, map.tile_size[1] * map.height];
}

// Undo the actor transform, then convert from y-up to top-left sheet rows.
export function tileCell(map, place, x, y) {
  const [sx, sy] = place.stretch ?? [1, 1];
  const angle = (place.rotation[2] * Math.PI) / 180;
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const dx = x - place.position[0],
    dy = y - place.position[1];
  const col = Math.floor(map.width / 2 + (c * dx + s * dy) / (Math.abs(place.scale * sx) * map.tile_size[0]));
  const row = Math.floor(
    map.height / 2 - (c * dy - s * dx) / (Math.abs(place.scale * sy) * map.tile_size[1]),
  );
  return col >= 0 && col < map.width && row >= 0 && row < map.height ? [col, row] : null;
}

export function animatedTiles(map, time = 0) {
  return new Map(
    map.animations.map(({ tile, frames, fps }) => [tile, frames[Math.floor(time * fps) % frames.length]]),
  );
}
