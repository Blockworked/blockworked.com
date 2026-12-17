// The desktop's color grade (blockloom-runtime/src/post.rs and post.wesl),
// kept as plain math so the page and the tests share it.

// Bevy's white balance range: how far temperature and tint move the white point.
const RANGE = 0.08;
const RGB_TO_LMS = [
  0.311692, 0.0905138, 0.00764433, 0.652085, 0.901341, 0.0486554, 0.0362225,
  0.00814478, 0.9437,
];
const LMS_TO_RGB = [
  4.06305, -0.40791, -0.0118812, -2.93241, 1.40437, -0.0486532, -0.130646,
  0.0035363, 1.0605344,
];
const D65_XY = [0.31272, 0.32903];
const D65_LMS = [0.975538, 1.01648, 1.08475];

// Column-major 3x3 product.
function multiply(a, b) {
  const out = [];
  for (let c = 0; c < 3; c++)
    for (let r = 0; r < 3; r++)
      out.push(
        a[r] * b[c * 3] + a[3 + r] * b[c * 3 + 1] + a[6 + r] * b[c * 3 + 2],
      );
  return out;
}

// The white balance as one column-major matrix on linear RGB: the white point
// moved in xy, then an LMS von Kries scale, as Bevy computes it.
export function whiteBalance({ temperature, tint }) {
  if (temperature === 0 && tint === 0) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const x = D65_XY[0] - temperature * RANGE;
  const y = D65_XY[1] + tint * RANGE;
  const lms = [
    0.701634 + (-0.051461 + 0.452749 * x) / y,
    1.15856 + (0.045854 - 0.296122 * x) / y,
    -0.904175 + (0.953127 - 0.955206 * x) / y,
  ];
  const scale = [
    D65_LMS[0] / lms[0],
    0,
    0,
    0,
    D65_LMS[1] / lms[1],
    0,
    0,
    0,
    D65_LMS[2] / lms[2],
  ];
  return multiply(LMS_TO_RGB, multiply(scale, RGB_TO_LMS));
}

// Whether the grade before the tonemapper changes a pixel.
export function gradingActive(post) {
  const g = post.grading;
  const all = (v, n) => v.every((c) => c === n);
  return (
    g.temperature !== 0 ||
    g.tint !== 0 ||
    !all(g.lift, 0) ||
    !all(g.gamma, 1) ||
    !all(g.gain, 1) ||
    g.saturation !== 1 ||
    g.contrast !== 1 ||
    post.tone.toe !== 0 ||
    post.tone.shoulder !== 0
  );
}
