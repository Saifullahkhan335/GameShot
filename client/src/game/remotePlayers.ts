import * as THREE from "three";
import { PLAYER, type PlayerState } from "@game/shared";

// Renders other players and bots as capsules, smoothing between server snapshots.
// Each has a visor (shows which way it faces) and a health bar once it's damaged.

interface Remote {
  group: THREE.Group;
  body: THREE.Mesh;
  bar: THREE.Group;
  barFill: THREE.Mesh;
  target: THREE.Vector3;
  yaw: number;
  health: number;
  flash: number;
  height: number;
  /** "friend" | "enemy" | "bot": which colour the body has. */
  look: string;
}

const BAR_W = 0.8;

export class RemotePlayers {
  private remotes = new Map<string, Remote>();
  private bodyGeo = new THREE.CapsuleGeometry(PLAYER.radius, PLAYER.height - PLAYER.radius * 2);
  private visorGeo = new THREE.BoxGeometry(0.5, 0.14, 0.2);
  private barBgGeo = new THREE.PlaneGeometry(BAR_W + 0.04, 0.12);
  private barGeo = new THREE.PlaneGeometry(BAR_W, 0.08).translate(BAR_W / 2, 0, 0);
  private playerMat = new THREE.MeshStandardMaterial({ color: 0x3d7dd9 });
  private botMat = new THREE.MeshStandardMaterial({ color: 0xc9453b });
  private friendMat = new THREE.MeshStandardMaterial({ color: 0x3fb6e8 });
  private visorMat = new THREE.MeshStandardMaterial({ color: 0x1a1d22, emissive: 0x58e1ff, emissiveIntensity: 0.6 });
  private barBgMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.55, depthWrite: false });

  constructor(private scene: THREE.Scene) {}

  /** Meshes bullets can hit (the bodies carry `userData.playerId`). */
  get meshes() {
    return [...this.remotes.values()].map((r) => r.body);
  }

  /** Your team (-1 in free-for-all): teammates are drawn light blue and can't be damaged. */
  selfTeam = -1;

  private lookFor(p: PlayerState) {
    if (this.selfTeam !== -1) return p.team === this.selfTeam ? "friend" : "enemy";
    return p.bot ? "bot" : "player";
  }

  isFriend(id: string) {
    const r = this.remotes.get(id);
    return r?.look === "friend";
  }

  clear() {
    for (const [id, r] of this.remotes) {
      this.scene.remove(r.group);
      (r.body.material as THREE.Material).dispose();
      (r.barFill.material as THREE.Material).dispose();
      this.remotes.delete(id);
    }
  }

  applySnapshot(players: PlayerState[], selfId: string | null) {
    const seen = new Set<string>();
    for (const p of players) {
      if (p.id === selfId) continue;
      seen.add(p.id);
      let r = this.remotes.get(p.id);
      if (!r) {
        r = this.create(p);
        this.remotes.set(p.id, r);
      }
      r.target.set(p.pos[0], p.pos[1], p.pos[2]);
      // Respawned / teleported: jump there instead of gliding across the map
      if (r.group.position.distanceTo(r.target) > 6) r.group.position.copy(r.target);
      r.yaw = p.yaw;
      r.health = p.health;
      r.height = p.height ?? PLAYER.height;
      const look = this.lookFor(p);
      if (look !== r.look) {
        r.look = look;
        const src = look === "friend" ? this.friendMat : look === "enemy" || look === "bot" ? this.botMat : this.playerMat;
        (r.body.material as THREE.MeshStandardMaterial).color.copy(src.color);
      }
    }
    for (const [id, r] of this.remotes) {
      if (seen.has(id)) continue;
      this.scene.remove(r.group);
      (r.body.material as THREE.Material).dispose();
      (r.barFill.material as THREE.Material).dispose();
      this.remotes.delete(id);
    }
  }

  /** Brief white flash when we hit someone. */
  flash(id: string) {
    const r = this.remotes.get(id);
    if (r) r.flash = 1;
  }

  update(dt: number, camera: THREE.Camera) {
    const k = 1 - Math.exp(-15 * dt);
    for (const r of this.remotes.values()) {
      r.group.position.lerp(r.target, k);
      r.body.rotation.y = r.yaw;
      // Crouching: squash the capsule from the feet up (the hitbox follows the mesh)
      const sy = r.height / PLAYER.height;
      r.body.scale.y += (sy - r.body.scale.y) * k;
      r.body.position.y = (PLAYER.height * r.body.scale.y) / 2;
      r.bar.position.y = PLAYER.height * r.body.scale.y + 0.35;

      const frac = Math.max(0, r.health / PLAYER.maxHealth);
      r.bar.visible = frac < 1;
      if (r.bar.visible) {
        r.bar.quaternion.copy(camera.quaternion); // always face the camera
        r.barFill.scale.x = Math.max(0.001, frac);
        (r.barFill.material as THREE.MeshBasicMaterial).color.setHSL(frac * 0.33, 0.85, 0.5);
      }

      r.flash = Math.max(0, r.flash - dt * 8);
      (r.body.material as THREE.MeshStandardMaterial).emissiveIntensity = r.flash;
    }
  }

  private create(p: PlayerState): Remote {
    const group = new THREE.Group();
    group.position.set(...p.pos);

    // Each body gets its own material copy so hit flashes are per-player
    const body = new THREE.Mesh(this.bodyGeo, (p.bot ? this.botMat : this.playerMat).clone());
    (body.material as THREE.MeshStandardMaterial).emissive.set(0xffffff);
    (body.material as THREE.MeshStandardMaterial).emissiveIntensity = 0;
    body.position.y = PLAYER.height / 2;
    body.castShadow = true;
    body.userData.playerId = p.id;
    const visor = new THREE.Mesh(this.visorGeo, this.visorMat);
    visor.position.set(0, PLAYER.height / 2 - 0.25, -PLAYER.radius + 0.06);
    visor.raycast = () => {}; // bullets go through to the body
    body.add(visor);
    group.add(body);

    const bar = new THREE.Group();
    bar.position.y = PLAYER.height + 0.35;
    const bg = new THREE.Mesh(this.barBgGeo, this.barBgMat);
    const barFill = new THREE.Mesh(
      this.barGeo,
      new THREE.MeshBasicMaterial({ color: 0x4cd964, depthWrite: false, transparent: true }),
    );
    barFill.position.set(-BAR_W / 2, 0, 0.001);
    bg.raycast = barFill.raycast = () => {};
    bar.add(bg, barFill);
    bar.visible = false;
    group.add(bar);

    this.scene.add(group);
    const look = this.lookFor(p);
    if (look === "friend") (body.material as THREE.MeshStandardMaterial).color.copy(this.friendMat.color);
    else if (look === "enemy") (body.material as THREE.MeshStandardMaterial).color.copy(this.botMat.color);
    return {
      group, body, bar, barFill, target: new THREE.Vector3(...p.pos), yaw: p.yaw, health: p.health, flash: 0,
      height: p.height ?? PLAYER.height, look,
    };
  }
}
