import * as THREE from "three";
import { OFFLINE_SPAWN, PLAYER } from "@game/shared";
import type { Input } from "./input";

// First-person controller: mouse look, WASD, jump, gravity, AABB collision.
// `position` is the player's feet; the camera sits at eye height.

const EYE = PLAYER.height - 0.1;
const STEP_HEIGHT = 0.45;
const box = new THREE.Box3();

export class Player {
  position = new THREE.Vector3(...OFFLINE_SPAWN); // in the shooting range, facing the targets
  velocity = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  onGround = false;
  /** Mouse movement applied this frame, in radians (used for weapon sway). */
  lookDelta = { x: 0, y: 0 };

  constructor(
    private camera: THREE.PerspectiveCamera,
    private colliders: THREE.Box3[],
  ) {}

  /** Horizontal speed as a fraction of walk speed (0..1). */
  get moveFraction() {
    return Math.min(1, Math.hypot(this.velocity.x, this.velocity.z) / PLAYER.walkSpeed);
  }

  /**
   * @param speedMul movement speed multiplier (e.g. slower while aiming)
   * @param sensMul look sensitivity multiplier (e.g. lower while zoomed)
   */
  update(dt: number, input: Input, speedMul = 1, sensMul = 1) {
    const look = input.consumeMouse();
    const sens = 0.0022 * sensMul;
    this.lookDelta.x = look.x * sens;
    this.lookDelta.y = look.y * sens;
    this.yaw -= this.lookDelta.x;
    this.pitch = THREE.MathUtils.clamp(this.pitch - this.lookDelta.y, -1.55, 1.55);

    // Horizontal movement relative to where we're facing
    const fwd = (input.key("KeyW") ? 1 : 0) - (input.key("KeyS") ? 1 : 0);
    const side = (input.key("KeyD") ? 1 : 0) - (input.key("KeyA") ? 1 : 0);
    const dir = new THREE.Vector3(side, 0, -fwd);
    if (dir.lengthSq() > 0) dir.normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw);
    this.velocity.x = dir.x * PLAYER.walkSpeed * speedMul;
    this.velocity.z = dir.z * PLAYER.walkSpeed * speedMul;

    if (this.onGround && input.key("Space")) {
      this.velocity.y = PLAYER.jumpSpeed;
      this.onGround = false;
    }
    this.velocity.y -= PLAYER.gravity * dt;

    // Move one axis at a time so we slide along walls
    this.moveAxis("x", this.velocity.x * dt);
    this.moveAxis("z", this.velocity.z * dt);
    this.onGround = false;
    this.moveAxis("y", this.velocity.y * dt);
    if (this.position.y <= 0) {
      this.position.y = 0;
      this.velocity.y = 0;
      this.onGround = true;
    }

    this.syncCamera();
  }

  /** Point the camera from the eyes. Call again after changing yaw/pitch (e.g. recoil). */
  syncCamera() {
    this.camera.position.set(this.position.x, this.position.y + EYE, this.position.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0, "YXZ");
    this.camera.updateMatrixWorld();
  }

  setPosition(x: number, y: number, z: number) {
    this.position.set(x, y, z);
    this.velocity.set(0, 0, 0);
  }

  /** Walking into something low (a stair, a kerb)? Step up onto it instead of stopping. */
  private tryStepUp(c: THREE.Box3) {
    const p = this.position;
    const rise = c.max.y - p.y;
    if (!this.onGround || rise <= 0 || rise > STEP_HEIGHT) return false;
    const r = PLAYER.radius;
    const oldY = p.y;
    p.y = c.max.y + 1e-3;
    box.min.set(p.x - r, p.y, p.z - r);
    box.max.set(p.x + r, p.y + PLAYER.height, p.z + r);
    if (this.colliders.some((o) => box.intersectsBox(o))) {
      p.y = oldY;
      box.min.y = oldY;
      box.max.y = oldY + PLAYER.height;
      return false;
    }
    this.velocity.y = Math.max(0, this.velocity.y);
    return true;
  }

  private moveAxis(axis: "x" | "y" | "z", amount: number) {
    if (amount === 0) return;
    this.position[axis] += amount;
    const r = PLAYER.radius;
    const p = this.position;
    box.min.set(p.x - r, p.y, p.z - r);
    box.max.set(p.x + r, p.y + PLAYER.height, p.z + r);
    for (const c of this.colliders) {
      if (!box.intersectsBox(c)) continue;
      if (axis !== "y" && this.tryStepUp(c)) continue;
      if (amount > 0) {
        p[axis] = axis === "y" ? c.min.y - PLAYER.height : c.min[axis] - r;
      } else {
        p[axis] = axis === "y" ? c.max.y : c.max[axis] + r;
        if (axis === "y") this.onGround = true;
      }
      if (axis === "y") this.velocity.y = 0;
      p[axis] += amount > 0 ? -1e-4 : 1e-4;
      box.min.set(p.x - r, p.y, p.z - r);
      box.max.set(p.x + r, p.y + PLAYER.height, p.z + r);
    }
  }
}
