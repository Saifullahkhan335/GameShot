import * as THREE from "three";
import { WEAPON_ORDER, type WeaponId } from "@game/shared";
import type { Player } from "./player";
import type { WeaponSystem } from "./weapons";

// The gun you hold. Drawn in its own scene/camera after the world (with the depth
// buffer cleared) so it never clips into walls and keeps a fixed FOV while zooming.
// Placeholder models are built from boxes; swap in glTF models later.

interface Model {
  group: THREE.Group;
  hip: THREE.Vector3;
  ads: THREE.Vector3;
  muzzle: THREE.Vector3; // local position of the barrel tip
  flash: THREE.Mesh;
  kick: number; // how far it jolts back per shot
}

const metal = new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.45, metalness: 0.6 });
const polymer = new THREE.MeshStandardMaterial({ color: 0x3d4a3a, roughness: 0.8 });
const accent = new THREE.MeshStandardMaterial({ color: 0xc98b3d, roughness: 0.6 });
const flashMat = new THREE.MeshBasicMaterial({
  color: 0xffd27a,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
});

function part(
  g: THREE.Group,
  mat: THREE.Material,
  size: [number, number, number],
  pos: [number, number, number],
  rotX = 0,
) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(...size), mat);
  m.position.set(...pos);
  m.rotation.x = rotX;
  g.add(m);
  return m;
}

function barrel(g: THREE.Group, radius: number, length: number, pos: [number, number, number], mat = metal) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, length, 12), mat);
  m.rotation.x = Math.PI / 2;
  m.position.set(...pos);
  g.add(m);
  return m;
}

function muzzleFlash(at: THREE.Vector3, size: number) {
  // Two crossed quads read as a star-shaped burst from any angle.
  const geo = new THREE.PlaneGeometry(size, size * 2.2);
  const flash = new THREE.Mesh(geo, flashMat);
  const cross = new THREE.Mesh(geo, flashMat);
  cross.rotation.y = Math.PI / 2;
  flash.add(cross);
  flash.rotation.x = Math.PI / 2;
  flash.position.copy(at);
  flash.visible = false;
  return flash;
}

function buildRifle(): Model {
  const g = new THREE.Group();
  part(g, polymer, [0.07, 0.09, 0.5], [0, 0, -0.1]); // receiver
  part(g, polymer, [0.06, 0.08, 0.22], [0, -0.01, 0.26]); // stock
  part(g, metal, [0.05, 0.14, 0.07], [0, -0.11, -0.08], 0.2); // magazine
  part(g, polymer, [0.045, 0.1, 0.05], [0, -0.09, 0.08], -0.3); // grip
  part(g, metal, [0.075, 0.03, 0.25], [0, 0.055, -0.12]); // top rail
  part(g, accent, [0.012, 0.03, 0.012], [0, 0.085, -0.3]); // front sight
  part(g, metal, [0.012, 0.025, 0.02], [-0.016, 0.08, 0.0]); // rear sight, left post
  part(g, metal, [0.012, 0.025, 0.02], [0.016, 0.08, 0.0]); // rear sight, right post
  barrel(g, 0.016, 0.3, [0, 0.01, -0.5]);
  const muzzle = new THREE.Vector3(0, 0.01, -0.66);
  const flash = muzzleFlash(muzzle, 0.12);
  g.add(flash);
  return { group: g, hip: new THREE.Vector3(0.21, -0.2, -0.46), ads: new THREE.Vector3(0, -0.1, -0.34), muzzle, flash, kick: 0.05 };
}

function buildPistol(): Model {
  const g = new THREE.Group();
  part(g, metal, [0.045, 0.05, 0.2], [0, 0, -0.05]); // slide
  part(g, polymer, [0.042, 0.13, 0.06], [0, -0.075, 0.03], 0.25); // grip
  part(g, polymer, [0.04, 0.025, 0.13], [0, -0.032, -0.06]); // frame
  part(g, accent, [0.01, 0.015, 0.01], [0, 0.032, -0.14]); // front sight
  part(g, metal, [0.008, 0.014, 0.01], [-0.011, 0.03, 0.04]); // rear sight, left post
  part(g, metal, [0.008, 0.014, 0.01], [0.011, 0.03, 0.04]); // rear sight, right post
  const muzzle = new THREE.Vector3(0, 0.005, -0.16);
  const flash = muzzleFlash(muzzle, 0.08);
  g.add(flash);
  return { group: g, hip: new THREE.Vector3(0.15, -0.12, -0.38), ads: new THREE.Vector3(0, -0.04, -0.3), muzzle, flash, kick: 0.07 };
}

function buildSniper(): Model {
  const g = new THREE.Group();
  part(g, accent, [0.07, 0.08, 0.6], [0, 0, -0.05]); // body
  part(g, accent, [0.06, 0.09, 0.25], [0, -0.02, 0.33]); // stock
  part(g, metal, [0.045, 0.06, 0.06], [0, -0.07, -0.05]); // magazine
  part(g, polymer, [0.045, 0.1, 0.05], [0, -0.08, 0.13], -0.3); // grip
  barrel(g, 0.018, 0.5, [0, 0.01, -0.6]);
  barrel(g, 0.032, 0.28, [0, 0.085, -0.05]); // scope tube
  barrel(g, 0.04, 0.05, [0, 0.085, -0.2]); // scope bell
  const muzzle = new THREE.Vector3(0, 0.01, -0.86);
  const flash = muzzleFlash(muzzle, 0.18);
  g.add(flash);
  return { group: g, hip: new THREE.Vector3(0.22, -0.22, -0.45), ads: new THREE.Vector3(0, -0.12, -0.25), muzzle, flash, kick: 0.12 };
}

function buildSmg(): Model {
  const g = new THREE.Group();
  part(g, metal, [0.065, 0.085, 0.32], [0, 0, -0.06]); // receiver
  part(g, metal, [0.02, 0.02, 0.2], [0, 0.0, 0.2]); // folding stock rod
  part(g, polymer, [0.05, 0.07, 0.025], [0, -0.02, 0.3]); // butt pad
  part(g, metal, [0.04, 0.2, 0.05], [0, -0.14, -0.1], 0.05); // long magazine
  part(g, polymer, [0.045, 0.1, 0.05], [0, -0.09, 0.05], -0.3); // grip
  part(g, polymer, [0.06, 0.05, 0.12], [0, -0.04, -0.2]); // handguard
  part(g, accent, [0.012, 0.028, 0.012], [0, 0.068, -0.2]); // front sight
  part(g, metal, [0.012, 0.022, 0.02], [-0.015, 0.064, 0.05]); // rear sight, left post
  part(g, metal, [0.012, 0.022, 0.02], [0.015, 0.064, 0.05]); // rear sight, right post
  barrel(g, 0.014, 0.12, [0, 0.01, -0.28]);
  const muzzle = new THREE.Vector3(0, 0.01, -0.34);
  const flash = muzzleFlash(muzzle, 0.09);
  g.add(flash);
  return { group: g, hip: new THREE.Vector3(0.19, -0.18, -0.42), ads: new THREE.Vector3(0, -0.082, -0.32), muzzle, flash, kick: 0.035 };
}

function buildShotgun(): Model {
  const g = new THREE.Group();
  part(g, metal, [0.07, 0.08, 0.3], [0, 0, -0.02]); // receiver
  part(g, accent, [0.065, 0.1, 0.28], [0, -0.025, 0.3], 0.08); // wooden stock
  part(g, polymer, [0.045, 0.1, 0.05], [0, -0.08, 0.13], -0.3); // grip
  barrel(g, 0.022, 0.55, [0, 0.015, -0.42]); // barrel
  barrel(g, 0.018, 0.42, [0, -0.03, -0.36]); // tube magazine
  barrel(g, 0.032, 0.16, [0, -0.03, -0.32], accent); // pump
  part(g, accent, [0.014, 0.014, 0.014], [0, 0.045, -0.68]); // bead sight
  part(g, metal, [0.012, 0.022, 0.02], [-0.016, 0.052, 0.08]); // rear sight, left post
  part(g, metal, [0.012, 0.022, 0.02], [0.016, 0.052, 0.08]); // rear sight, right post
  const muzzle = new THREE.Vector3(0, 0.015, -0.7);
  const flash = muzzleFlash(muzzle, 0.2);
  g.add(flash);
  return { group: g, hip: new THREE.Vector3(0.21, -0.21, -0.44), ads: new THREE.Vector3(0, -0.052, -0.36), muzzle, flash, kick: 0.11 };
}

const builders: Record<WeaponId, () => Model> = {
  rifle: buildRifle,
  pistol: buildPistol,
  sniper: buildSniper,
  smg: buildSmg,
  shotgun: buildShotgun,
};

export class Viewmodel {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, 1, 0.01, 10);
  private models: Record<WeaponId, Model>;
  private light = new THREE.PointLight(0xffb347, 0, 3);
  private bobTime = 0;
  private sway = new THREE.Vector2();
  private flashLeft = 0;
  private tmp = new THREE.Vector3();

  constructor() {
    this.scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x3a3328, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, 2, 1);
    this.scene.add(key);
    this.light.position.set(0.1, -0.1, -0.8);
    this.scene.add(this.light);
    this.models = Object.fromEntries(WEAPON_ORDER.map((id) => [id, builders[id]()])) as Record<WeaponId, Model>;
    for (const m of Object.values(this.models)) {
      m.group.visible = false;
      this.scene.add(m.group);
    }
  }

  setAspect(aspect: number) {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Call right after a shot to show the muzzle flash. */
  flash() {
    this.flashLeft = 0.05;
  }

  /** World-space barrel tip, approximated by treating viewmodel space as camera space. */
  muzzleWorld(weapon: WeaponId, worldCamera: THREE.Camera, target: THREE.Vector3) {
    const m = this.models[weapon];
    m.group.updateMatrixWorld();
    return target.copy(m.muzzle).applyMatrix4(m.group.matrixWorld).applyMatrix4(worldCamera.matrixWorld);
  }

  update(dt: number, weapons: WeaponSystem, player: Player) {
    const def = weapons.def;
    for (const [id, m] of Object.entries(this.models)) m.group.visible = id === def.id;
    const m = this.models[def.id];
    const g = m.group;

    // Hide the gun once a scoped weapon is fully zoomed (the scope overlay takes over)
    if (def.scoped && weapons.ads > 0.85) g.visible = false;

    const ads = weapons.ads * weapons.ads * (3 - 2 * weapons.ads); // smoothstep
    g.position.lerpVectors(m.hip, m.ads, ads);
    g.rotation.set(0, 0, 0);

    // Walk bob
    const moving = player.onGround ? player.moveFraction : 0;
    this.bobTime += dt * (6 + 6 * moving);
    const bobAmp = 0.012 * moving * (1 - 0.85 * ads);
    g.position.x += Math.cos(this.bobTime) * bobAmp;
    g.position.y += Math.abs(Math.sin(this.bobTime)) * bobAmp - (player.onGround ? 0 : 0.02);

    // Sway: the gun lags behind mouse movement
    const k = 1 - Math.exp(-12 * dt);
    this.sway.x += (THREE.MathUtils.clamp(-player.lookDelta.x * 1.5, -0.06, 0.06) - this.sway.x) * k;
    this.sway.y += (THREE.MathUtils.clamp(player.lookDelta.y * 1.5, -0.06, 0.06) - this.sway.y) * k;
    const swayAmt = 1 - 0.7 * ads;
    g.position.x += this.sway.x * swayAmt;
    g.position.y += this.sway.y * swayAmt;
    g.rotation.y += this.sway.x * 2 * swayAmt;

    // Fire kick: jolt back and tip up, then spring forward
    const kick = Math.exp(-weapons.sinceShot * 18) * m.kick * (1 - 0.5 * ads);
    g.position.z += kick;
    g.rotation.x += kick * 2.5;

    // Reload: dip and roll the gun
    const r = weapons.reloadProgress;
    if (r !== null) {
      const c = Math.sin(Math.PI * Math.min(1, r * 1.15));
      g.position.y -= 0.1 * c;
      g.rotation.x -= 0.35 * c;
      g.rotation.z += 0.6 * c;
    }

    // Draw: raise from below
    if (weapons.drawLeft > 0) {
      const d = weapons.drawLeft / def.drawTime;
      g.position.y -= 0.3 * d * d;
      g.rotation.x -= 0.8 * d * d;
    }

    // Muzzle flash
    this.flashLeft -= dt;
    const flashing = this.flashLeft > 0;
    m.flash.visible = flashing && g.visible;
    if (flashing) {
      m.flash.rotation.y = Math.random() * Math.PI;
      m.flash.scale.setScalar(0.8 + Math.random() * 0.5);
    }
    this.light.intensity = flashing ? 4 : 0;
    this.light.position.copy(this.tmp.copy(m.muzzle).add(g.position));
  }
}
