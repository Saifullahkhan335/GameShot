import type { Vec3 } from "./index";
import { ARENA_HALF, MAP_BOXES, type Box } from "./map";

// Fixed-timestep player movement, shared so the client can predict exactly what the
// server will compute. The server runs the same `stepMovement` on every input the client
// sends and returns its result; the client rewinds to it and replays inputs it hasn't
// heard back about yet (see client/src/game/player.ts).

export const SIM_DT = 1 / 60;

export const MOVE = {
  walkSpeed: 6.2,
  /** Running forward (W held, not aiming/crouching). */
  sprintSpeed: 8.4,
  crouchSpeed: 3.2,
  /** Ground acceleration toward the wished velocity (1/s, scaled by wished speed). */
  groundAccel: 12,
  /** Ground friction (1/s): how fast you stop when not pressing anything. */
  friction: 9,
  /** Air acceleration; air wish speed is capped so strafing in the air curves your path. */
  airAccel: 40,
  airWishSpeed: 1.1,
  gravity: 22,
  jumpSpeed: 7.2,
  standHeight: 1.7,
  crouchHeight: 1.1,
  /** Eye height below the top of the head. */
  eyeOffset: 0.1,
  /** Height change speed when crouching/standing (m/s). */
  crouchRate: 7,
  /** Speed you need to start a slide, the boost it gives and the cap. */
  slideMinStart: 7,
  slideBoost: 3.2,
  slideMaxSpeed: 13,
  /** Friction while sliding (1/s); the slide ends below `slideEndSpeed` or after `slideTime`. */
  slideFriction: 0.9,
  slideEndSpeed: 4.2,
  slideTime: 1.1,
  slideCooldown: 0.5,
  stepHeight: 0.45,
  radius: 0.4,
} as const;

export interface MoveInput {
  /** Increasing per client; the server echoes the last one it applied. */
  seq: number;
  /** -1..1 forward/back and right/left. */
  fwd: number;
  side: number;
  jump: boolean;
  crouch: boolean;
  yaw: number;
  pitch: number;
  /** Weapon/aim speed multiplier, 0.4..1 (server clamps). */
  speedMul: number;
  /** Aiming or firing: no sprint. */
  noSprint: boolean;
}

export interface MoveState {
  pos: Vec3;
  vel: Vec3;
  onGround: boolean;
  /** Current body height (between crouch and stand). */
  height: number;
  crouching: boolean;
  /** Seconds of slide left (0 = not sliding). */
  slide: number;
  slideCooldown: number;
  /** Jump needs a fresh press. */
  jumpHeld: boolean;
}

export const newMoveState = (pos: Vec3): MoveState => ({
  pos: [...pos],
  vel: [0, 0, 0],
  onGround: true,
  height: MOVE.standHeight,
  crouching: false,
  slide: 0,
  slideCooldown: 0,
  jumpHeld: false,
});

export const cloneMoveState = (s: MoveState): MoveState => ({ ...s, pos: [...s.pos], vel: [...s.vel] });

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Advance `s` by one fixed tick. Mutates and returns `s`. */
export function stepMovement(s: MoveState, inp: MoveInput, boxes: readonly Box[] = MAP_BOXES): MoveState {
  const dt = SIM_DT;
  const fwd = clamp(inp.fwd, -1, 1);
  const side = clamp(inp.side, -1, 1);
  const speedMul = clamp(inp.speedMul, 0.4, 1);
  const v = s.vel;

  // Wish direction from yaw (forward = -Z, matching the camera)
  const sin = Math.sin(inp.yaw);
  const cos = Math.cos(inp.yaw);
  let wx = side * cos - fwd * sin;
  let wz = -side * sin - fwd * cos;
  const wl = Math.hypot(wx, wz);
  if (wl > 1) {
    wx /= wl;
    wz /= wl;
  }
  const hasWish = wl > 0.01;
  const hspeed = Math.hypot(v[0], v[2]);

  // --- Crouch / slide ---
  const wantCrouch = inp.crouch;
  s.slideCooldown = Math.max(0, s.slideCooldown - dt);
  if (wantCrouch && !s.crouching && s.onGround && s.slide === 0 && s.slideCooldown === 0 && hspeed >= MOVE.slideMinStart) {
    // Start a slide: a burst along the current direction of travel
    const boosted = Math.min(MOVE.slideMaxSpeed, hspeed + MOVE.slideBoost);
    v[0] *= boosted / hspeed;
    v[2] *= boosted / hspeed;
    s.slide = MOVE.slideTime;
  }
  if (!wantCrouch && s.crouching && canStand(s, boxes)) s.crouching = false;
  if (wantCrouch) s.crouching = true;
  if (s.slide > 0) {
    s.slide = Math.max(0, s.slide - dt);
    if (!s.crouching || Math.hypot(v[0], v[2]) < MOVE.slideEndSpeed) s.slide = 0;
    if (s.slide === 0) s.slideCooldown = MOVE.slideCooldown;
  }
  const targetH = s.crouching ? MOVE.crouchHeight : MOVE.standHeight;
  s.height += clamp(targetH - s.height, -MOVE.crouchRate * dt, MOVE.crouchRate * dt);

  // --- Jump (keeps all horizontal momentum, so slide-jumps carry speed) ---
  if (inp.jump && !s.jumpHeld && s.onGround && (!s.crouching || s.slide > 0)) {
    v[1] = MOVE.jumpSpeed;
    s.onGround = false;
    if (s.slide > 0) {
      s.slide = 0;
      s.slideCooldown = MOVE.slideCooldown;
      s.crouching = !canStand(s, boxes);
    }
  }
  s.jumpHeld = inp.jump;

  // --- Horizontal acceleration ---
  if (s.onGround) {
    if (s.slide > 0) {
      // Sliding: low friction, a little steering
      applyFriction(v, MOVE.slideFriction, dt);
      if (hasWish) accelerate(v, wx, wz, Math.hypot(v[0], v[2]) * 0.5, MOVE.groundAccel * 0.25, dt);
    } else {
      applyFriction(v, MOVE.friction, dt);
      let wishSpeed: number = MOVE.walkSpeed;
      if (s.crouching) wishSpeed = MOVE.crouchSpeed;
      else if (fwd > 0.5 && !inp.noSprint) wishSpeed = MOVE.sprintSpeed;
      wishSpeed *= speedMul;
      if (hasWish) accelerate(v, wx, wz, wishSpeed * Math.min(1, wl), MOVE.groundAccel, dt);
    }
  } else if (hasWish) {
    // Air: Quake-style strafing, small wish speed but strong accel along it
    accelerate(v, wx, wz, MOVE.airWishSpeed, MOVE.airAccel, dt, MOVE.walkSpeed);
  }

  v[1] -= MOVE.gravity * dt;

  // --- Integrate with collision, one axis at a time so we slide along walls ---
  const wasGround = s.onGround;
  moveAxis(s, 0, v[0] * dt, boxes, wasGround);
  moveAxis(s, 2, v[2] * dt, boxes, wasGround);
  s.onGround = false;
  moveAxis(s, 1, v[1] * dt, boxes, wasGround);
  if (s.pos[1] <= 0) {
    s.pos[1] = 0;
    v[1] = 0;
    s.onGround = true;
  }
  // Snap down small steps when walking off them, so stairs don't make you "fly"
  if (wasGround && !s.onGround && v[1] <= 0) {
    const ground = groundBelow(s, boxes);
    if (s.pos[1] - ground <= MOVE.stepHeight) {
      s.pos[1] = ground;
      v[1] = 0;
      s.onGround = true;
    }
  }
  const lim = ARENA_HALF - 0.5;
  s.pos[0] = clamp(s.pos[0], -lim, lim);
  s.pos[2] = clamp(s.pos[2], -lim, lim);
  return s;
}

function applyFriction(v: Vec3, friction: number, dt: number) {
  const speed = Math.hypot(v[0], v[2]);
  if (speed < 1e-4) {
    v[0] = v[2] = 0;
    return;
  }
  // Stop quickly at low speed (Quake "stopspeed")
  const drop = Math.max(speed, 2) * friction * dt;
  const k = Math.max(0, speed - drop) / speed;
  v[0] *= k;
  v[2] *= k;
}

function accelerate(v: Vec3, wx: number, wz: number, wishSpeed: number, accel: number, dt: number, accelBase = wishSpeed) {
  const len = Math.hypot(wx, wz) || 1;
  const dx = wx / len;
  const dz = wz / len;
  const current = v[0] * dx + v[2] * dz;
  const add = wishSpeed - current;
  if (add <= 0) return;
  const step = Math.min(add, accel * accelBase * dt);
  v[0] += dx * step;
  v[2] += dz * step;
}

const overlaps = (s: MoveState, b: Box, height = s.height) => {
  const r = MOVE.radius;
  const p = s.pos;
  return (
    p[0] + r > b.min[0] && p[0] - r < b.max[0] &&
    p[1] + height > b.min[1] && p[1] < b.max[1] &&
    p[2] + r > b.min[2] && p[2] - r < b.max[2]
  );
};

function canStand(s: MoveState, boxes: readonly Box[]) {
  return !boxes.some((b) => overlaps(s, b, MOVE.standHeight));
}

/** Highest surface under the player's footprint, at most a step below. */
function groundBelow(s: MoveState, boxes: readonly Box[]) {
  const r = MOVE.radius;
  const p = s.pos;
  let best = 0;
  for (const b of boxes) {
    if (p[0] + r <= b.min[0] || p[0] - r >= b.max[0] || p[2] + r <= b.min[2] || p[2] - r >= b.max[2]) continue;
    if (b.max[1] <= p[1] + 1e-3 && b.max[1] > best) best = b.max[1];
  }
  return best;
}

function tryStepUp(s: MoveState, b: Box, boxes: readonly Box[], onGround: boolean) {
  const p = s.pos;
  const rise = b.max[1] - p[1];
  if (!onGround || rise <= 0 || rise > MOVE.stepHeight) return false;
  const oldY = p[1];
  p[1] = b.max[1] + 1e-3;
  if (boxes.some((o) => overlaps(s, o))) {
    p[1] = oldY;
    return false;
  }
  s.vel[1] = Math.max(0, s.vel[1]);
  return true;
}

function moveAxis(s: MoveState, axis: 0 | 1 | 2, amount: number, boxes: readonly Box[], onGround: boolean) {
  if (amount === 0) return;
  const p = s.pos;
  p[axis] += amount;
  const r = MOVE.radius;
  for (const b of boxes) {
    if (!overlaps(s, b)) continue;
    if (axis !== 1 && tryStepUp(s, b, boxes, onGround)) continue;
    if (amount > 0) p[axis] = axis === 1 ? b.min[1] - s.height - 1e-4 : b.min[axis] - r - 1e-4;
    else {
      p[axis] = axis === 1 ? b.max[1] + 1e-4 : b.max[axis] + r + 1e-4;
      if (axis === 1) s.onGround = true;
    }
    if (axis === 1) s.vel[1] = 0;
    else {
      // Hit a wall: lose the velocity into it (keeps slide-along-wall behaviour)
      s.vel[axis] = 0;
    }
  }
}

/** Eye position for a movement state. */
export const eyeOf = (s: { pos: Vec3; height: number }): Vec3 => [s.pos[0], s.pos[1] + s.height - MOVE.eyeOffset, s.pos[2]];
