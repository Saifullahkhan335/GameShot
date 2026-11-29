import * as THREE from "three";
import {
  MOVE,
  OFFLINE_SPAWN,
  PLAYER,
  SIM_DT,
  cloneMoveState,
  newMoveState,
  stepMovement,
  type MoveInput,
  type MoveState,
} from "@game/shared";
import type { Input } from "./input";

// First-person controller. Movement runs the shared fixed-timestep sim (`stepMovement`,
// 60 Hz) — the same code the server runs — so online play is client-predicted:
// each tick's input is applied locally at once, queued for the server, and kept until the
// server acknowledges it. Each snapshot carries the server's state after the last input
// it applied; we rewind to that and replay the rest (reconciliation). Small differences
// are blended out over a few frames instead of snapping.
//
// `position` is the rendered feet position (interpolated between sim ticks).

const MAX_PENDING = 120;

export class Player {
  sim: MoveState = newMoveState([...OFFLINE_SPAWN]);
  private prev: MoveState = cloneMoveState(this.sim);
  private acc = 0;
  private seq = 0;
  private pending: MoveInput[] = [];
  private outbox: MoveInput[] = [];
  /** Visual-only offset left over from a correction; decays to zero. */
  private correction = new THREE.Vector3();

  position = new THREE.Vector3(...OFFLINE_SPAWN);
  velocity = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  /** Mouse sensitivity multiplier (settings). */
  sensitivity = 1;
  /** Mouse movement applied this frame, in radians (used for weapon sway). */
  lookDelta = { x: 0, y: 0 };
  /** Queue inputs for the server (true while in an online match). */
  online = false;
  /** Last server correction distance (debug). */
  lastError = 0;
  private roll = 0;

  constructor(private camera: THREE.PerspectiveCamera) {}

  get onGround() {
    return this.sim.onGround;
  }
  get crouching() {
    return this.sim.crouching;
  }
  get sliding() {
    return this.sim.slide > 0;
  }
  get height() {
    return THREE.MathUtils.lerp(this.prev.height, this.sim.height, this.alpha);
  }
  /** Horizontal speed as a fraction of walk speed (0..1). */
  get moveFraction() {
    return Math.min(1, Math.hypot(this.sim.vel[0], this.sim.vel[2]) / MOVE.walkSpeed);
  }
  private get alpha() {
    return this.acc / SIM_DT;
  }

  /**
   * @param speedMul movement speed multiplier (e.g. slower while aiming)
   * @param sensMul look sensitivity multiplier (e.g. lower while zoomed)
   * @param noSprint aiming/firing: no sprint
   */
  update(dt: number, input: Input, speedMul = 1, sensMul = 1, noSprint = false) {
    const look = input.consumeMouse();
    const sens = 0.0022 * this.sensitivity * sensMul;
    this.lookDelta.x = look.x * sens;
    this.lookDelta.y = look.y * sens;
    this.yaw -= this.lookDelta.x;
    this.pitch = THREE.MathUtils.clamp(this.pitch - this.lookDelta.y, -1.55, 1.55);

    const fwd = (input.key("KeyW") ? 1 : 0) - (input.key("KeyS") ? 1 : 0);
    const side = (input.key("KeyD") ? 1 : 0) - (input.key("KeyA") ? 1 : 0);
    const crouch = input.key("ShiftLeft") || input.key("ShiftRight") || input.key("KeyC");
    const jump = input.key("Space");

    this.acc += dt;
    while (this.acc >= SIM_DT) {
      this.acc -= SIM_DT;
      const inp: MoveInput = {
        seq: ++this.seq, fwd, side, jump, crouch, yaw: this.yaw, pitch: this.pitch, speedMul, noSprint,
      };
      this.prev = cloneMoveState(this.sim);
      stepMovement(this.sim, inp);
      if (this.online) {
        this.pending.push(inp);
        this.outbox.push(inp);
        if (this.pending.length > MAX_PENDING) this.pending.shift();
      }
    }

    this.correction.multiplyScalar(Math.exp(-12 * dt));
    const a = this.alpha;
    this.position.set(
      THREE.MathUtils.lerp(this.prev.pos[0], this.sim.pos[0], a),
      THREE.MathUtils.lerp(this.prev.pos[1], this.sim.pos[1], a),
      THREE.MathUtils.lerp(this.prev.pos[2], this.sim.pos[2], a),
    ).add(this.correction);
    this.velocity.set(...this.sim.vel);

    // Lean a little into slides
    const targetRoll = this.sliding ? 0.06 : 0;
    this.roll += (targetRoll - this.roll) * (1 - Math.exp(-10 * dt));
    this.syncCamera();
  }

  /** Inputs to send to the server since the last call. */
  takeInputs() {
    const out = this.outbox;
    this.outbox = [];
    return out;
  }

  /** Server says: after input `ack`, you were at `state`. Rewind and replay the rest. */
  reconcile(ack: number, state: MoveState) {
    this.pending = this.pending.filter((p) => p.seq > ack);
    const before = new THREE.Vector3(...this.sim.pos);
    const sim = cloneMoveState(state);
    for (const inp of this.pending) stepMovement(sim, inp);
    const after = new THREE.Vector3(...sim.pos);
    this.lastError = before.distanceTo(after);
    if (this.lastError < 1e-4) return;
    // Keep our own jump-held / crouch intent edge state; take everything else from the server
    sim.jumpHeld = this.sim.jumpHeld;
    if (this.lastError < 2.5) this.correction.add(before.sub(after));
    else this.correction.set(0, 0, 0);
    const shift = (s: MoveState) => {
      s.pos[0] += sim.pos[0] - this.sim.pos[0];
      s.pos[1] += sim.pos[1] - this.sim.pos[1];
      s.pos[2] += sim.pos[2] - this.sim.pos[2];
    };
    shift(this.prev);
    this.sim = sim;
  }

  /** Point the camera from the eyes. Call again after changing yaw/pitch (e.g. recoil). */
  syncCamera() {
    const eye = this.height - MOVE.eyeOffset;
    this.camera.position.set(this.position.x, this.position.y + eye, this.position.z);
    this.camera.rotation.set(this.pitch, this.yaw, this.roll, "YXZ");
    this.camera.updateMatrixWorld();
  }

  /** Teleport (spawn/respawn). Pending inputs are kept: the server applies them after its own teleport too. */
  setPosition(x: number, y: number, z: number, yaw?: number) {
    this.sim = newMoveState([x, y, z]);
    this.prev = cloneMoveState(this.sim);
    this.correction.set(0, 0, 0);
    this.position.set(x, y, z);
    if (yaw !== undefined) {
      this.yaw = yaw;
      this.pitch = 0;
    }
  }

  /** Leaving a match: drop anything queued for the server. */
  resetNetwork() {
    this.pending = [];
    this.outbox = [];
  }
}

