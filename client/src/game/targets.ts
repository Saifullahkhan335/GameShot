import * as THREE from "three";
import { PLAYER } from "@game/shared";

// Practice dummies so weapons can be tested solo (they're local only, not networked).
// They flash when hit and show the damage dealt above their heads.

interface Dummy {
  mesh: THREE.Mesh;
  flash: number;
}

export class Targets {
  private dummies: Dummy[] = [];
  private geometry = new THREE.CapsuleGeometry(PLAYER.radius, PLAYER.height - PLAYER.radius * 2);

  constructor(scene: THREE.Scene, spots: readonly (readonly [number, number])[]) {
    for (const [x, z] of spots) {
      const mesh = new THREE.Mesh(
        this.geometry,
        new THREE.MeshStandardMaterial({ color: 0xe8e2d0, emissive: 0xffffff, emissiveIntensity: 0 }),
      );
      mesh.position.set(x, PLAYER.height / 2, z);
      mesh.castShadow = true;
      mesh.userData.dummy = true;
      scene.add(mesh);
      this.dummies.push({ mesh, flash: 0 });
    }
  }

  get meshes() {
    return this.dummies.map((d) => d.mesh);
  }

  hit(mesh: THREE.Object3D) {
    const d = this.dummies.find((d) => d.mesh === mesh);
    if (d) d.flash = 1;
  }

  update(dt: number) {
    for (const d of this.dummies) {
      d.flash = Math.max(0, d.flash - dt * 6);
      (d.mesh.material as THREE.MeshStandardMaterial).emissiveIntensity = d.flash * 0.8;
    }
  }
}

/** True if a hit at `pointY` on a capsule centred at `centerY` (and `height` tall: crouching is shorter) is in the head zone. */
export const isHeadshot = (pointY: number, centerY: number, height: number = PLAYER.height) =>
  pointY - (centerY - height / 2) > height - 0.32;
