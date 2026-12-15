// Authoritative rules for the built-in Penalty kicks starter only. The room
// accepts controls, never a project, actor positions, scores or elapsed time.
export const TICK_MS = 1000 / 30;
const FLIGHT = 13; // The solo game's 0.42 second glide to the goal line.
const HOLD = 17;
const MARK = -130;
const LINE = 121;

export function createMatch() {
  return {
    tick: 0,
    phase: "ready",
    phaseTick: 0,
    heldKick: false,
    aimX: -125,
    keeperX: 30,
    ballX: 0,
    ballY: MARK,
    shots: [],
    goals: 0,
  };
}

// The keeper reacts to the ball in flight, without seeing the shooter's cursor.
export function matchView(match, role) {
  const { tick, phase, aimX, keeperX, ballX, ballY, shots, goals } = match;
  return {
    tick,
    phase,
    aimX: role === "shooter" ? aimX : null,
    keeperX,
    ballX,
    ballY,
    shots: [...shots],
    goals,
  };
}

function move(x, direction, speed, limit) {
  if (direction !== 1 && direction !== -1) return x;
  return Math.max(-limit, Math.min(limit, x + speed * direction));
}

function enter(match, phase) {
  match.phase = phase;
  match.phaseTick = 0;
}

// One server tick. Both players can move until the kick. Only the keeper
// can change the outcome during flight. The server samples the catch once.
export function stepMatch(match, shooter, keeper) {
  if (match.phase === "finished") return match;
  match.tick++;
  const kick = shooter?.kick === true && !match.heldKick;
  match.heldKick = shooter?.kick === true;
  match.keeperX = move(match.keeperX, keeper?.move, 8, 148);

  if (match.phase === "ready") {
    match.aimX = move(match.aimX, shooter?.move, 10, 160);
    if (kick) enter(match, "flight");
  } else if (match.phase === "flight") {
    const t = ++match.phaseTick / FLIGHT;
    match.ballX = Math.round(match.aimX * t);
    match.ballY = Math.round(MARK + (LINE - MARK) * t);
    if (match.phaseTick === FLIGHT) {
      const saved = Math.hypot(match.ballX - match.keeperX, LINE - 119) < 74;
      if (!saved) match.goals++;
      enter(match, saved ? "save" : "goal");
      match.shots.push(match.phase);
    }
  } else {
    const saved = match.phase === "save";
    const duration = saved ? 5 : 4;
    const targetY = saved ? 22 : 193;
    const t = Math.min(++match.phaseTick / duration, 1);
    match.ballY = Math.round(LINE + (targetY - LINE) * t);
    if (match.phaseTick === duration + HOLD) {
      match.ballX = 0;
      match.ballY = MARK;
      enter(match, match.shots.length === 5 ? "finished" : "ready");
    }
  }
  return match;
}
