import * as THREE from "three";
import { PLAYER, type PlayerState } from "@game/shared";

// Renders other players as capsules, smoothing between server snapshots.

interface Remote {
  mesh: THREE.Mesh;
  target: THREE.Vector3;
  yaw: number;
}

export class RemotePlayers {
  private remotes = new Map<string, Remote>();
  private geometry = new THREE.CapsuleGeometry(PLAYER.radius, PLAYER.height - PLAYER.radius * 2);
  private material = new THREE.MeshStandardMaterial({ color: 0xd9534f });

  constructor(private scene: THREE.Scene) {}

  get meshes() {
    return [...this.remotes.values()].map((r) => r.mesh);
  }

  applySnapshot(players: PlayerState[], selfId: string | null) {
    const seen = new Set<string>();
    for (const p of players) {
      if (p.id === selfId) continue;
      seen.add(p.id);
      let r = this.remotes.get(p.id);
      if (!r) {
        const mesh = new THREE.Mesh(this.geometry, this.material);
        mesh.castShadow = true;
        mesh.userData.playerId = p.id;
        mesh.position.set(...p.pos);
        this.scene.add(mesh);
        r = { mesh, target: new THREE.Vector3(), yaw: 0 };
        this.remotes.set(p.id, r);
      }
      r.target.set(p.pos[0], p.pos[1] + PLAYER.height / 2, p.pos[2]);
      r.yaw = p.yaw;
    }
    for (const [id, r] of this.remotes) {
      if (seen.has(id)) continue;
      this.scene.remove(r.mesh);
      this.remotes.delete(id);
    }
  }

  update(dt: number) {
    const k = 1 - Math.exp(-15 * dt);
    for (const r of this.remotes.values()) {
      r.mesh.position.lerp(r.target, k);
      r.mesh.rotation.y = r.yaw;
    }
  }
}
