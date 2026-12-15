// The room can only change runtime dials on existing components. Both the
// Worker and receiving client validate the same wire representation.
export const cameraViews = ["Follow", "FirstPerson", "ThirdPerson"];
const number = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
export const validEnvironmentRow = (row) =>
  Array.isArray(row) &&
  (row.length === 3 ||
    (row.length === 6 &&
      typeof row[3] === "boolean" &&
      Number.isInteger(row[4]) &&
      number(row[4], 1, 8) &&
      Number.isInteger(row[5]) &&
      number(row[5], 1, 32))) &&
  number(row[0], -10, 30) &&
  typeof row[1] === "boolean" &&
  number(row[2], 0.1, 1e7);
export function validTransformTail(row, threeD) {
  if (!threeD)
    return row.length === 10 || (row.length === 11 && Number.isInteger(row[10]) && number(row[10], 0, 127));
  if (![13, 18].includes(row.length) || !row.slice(10, 13).every((n) => number(n, -1e6, 1e6))) return false;
  if (row.length === 13) return true;
  const [view, pitch, fov, intensity, energy] = row.slice(13);
  return (
    Number.isInteger(view) &&
    number(view, 0, 2) &&
    number(pitch, -89, 89) &&
    number(fov, 10, 150) &&
    number(intensity, 0, 1e6) &&
    number(energy, 0, 100)
  );
}
