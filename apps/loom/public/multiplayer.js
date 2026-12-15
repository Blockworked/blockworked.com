// Early two-player releases saved the native LAN default of eight guests.
export const maxPlayers = 8;
export function playerLimit(project) {
  const guests = project.multiplayer?.max_guests;
  return Number.isInteger(guests) && guests >= 1 && guests < maxPlayers ? guests + 1 : 2;
}
