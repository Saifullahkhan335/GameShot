import * as THREE from "three";
import { PLAYER } from "@game/shared";
import type { Input } from "./input";

// First-person controller: mouse look, WASD, jump, gravity, AABB collision.
// `position` is the player's feet; the camera sits at eye height.

const EYE = PLAYER.height - 0.1;
const box = new THREE.Box3();

export class Player {
  position = new THREE.Vector3(0, 0, 10);
  velocity = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  onGround = false;

  constructor(
    private camera: THREE.PerspectiveCamera,
    private colliders: THREE.Box3[],
  ) {}

  update(dt: number, input: Input) {
    const look = input.consumeMouse();
    const sens = 0.0022;
    this.yaw -= look.x * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch - look.y * sens, -1.55, 1.55);

    // Horizontal movement relative to where we're facing
    const fwd = (input.key("KeyW") ? 1 : 0) - (input.key("KeyS") ? 1 : 0);
    const side = (input.key("KeyD") ? 1 : 0) - (input.key("KeyA") ? 1 : 0);
    const dir = new THREE.Vector3(side, 0, -fwd);
    if (dir.lengthSq() > 0) dir.normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw);
    this.velocity.x = dir.x * PLAYER.walkSpeed;
    this.velocity.z = dir.z * PLAYER.walkSpeed;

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

    this.camera.position.set(this.position.x, this.position.y + EYE, this.position.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0, "YXZ");
  }

  setPosition(x: number, y: number, z: number) {
    this.position.set(x, y, z);
    this.velocity.set(0, 0, 0);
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
