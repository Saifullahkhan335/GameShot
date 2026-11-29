import * as THREE from "three";

// World-space shot effects: tracers, bullet holes and impact puffs. All pooled.

interface Timed {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  baseOpacity: number;
}

const MAX_DECALS = 80;
const up = new THREE.Vector3(0, 0, 1);

export class Effects {
  private tracers: Timed[] = [];
  private puffs: Timed[] = [];
  private decals: Timed[] = [];

  private tracerGeo = new THREE.BoxGeometry(0.025, 0.025, 1).translate(0, 0, 0.5);
  private puffGeo = new THREE.SphereGeometry(0.08, 8, 6);
  private decalGeo = new THREE.CircleGeometry(0.05, 10);
  private decalMat = new THREE.MeshBasicMaterial({
    color: 0x111111,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
  });

  constructor(private scene: THREE.Scene) {}

  tracer(from: THREE.Vector3, to: THREE.Vector3, color = 0xffe08a) {
    const len = from.distanceTo(to);
    if (len < 0.5) return;
    const mesh = new THREE.Mesh(
      this.tracerGeo,
      new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    mesh.position.copy(from);
    mesh.lookAt(to);
    mesh.scale.set(1, 1, len);
    this.scene.add(mesh);
    this.tracers.push({ mesh, life: 0.07, maxLife: 0.07, baseOpacity: 0.9 });
  }

  /** Bullet hit a wall/floor: leave a hole and a dust puff. */
  impact(point: THREE.Vector3, normal: THREE.Vector3) {
    const decal = new THREE.Mesh(this.decalGeo, this.decalMat);
    decal.position.copy(point).addScaledVector(normal, 0.005);
    decal.quaternion.setFromUnitVectors(up, normal);
    this.scene.add(decal);
    this.decals.push({ mesh: decal, life: 10, maxLife: 10, baseOpacity: 0.85 });
    if (this.decals.length > MAX_DECALS) this.remove(this.decals.shift()!);
    this.puff(point, 0xc8bba4, 0.25);
  }

  /** Bullet hit a player. */
  blood(point: THREE.Vector3) {
    this.puff(point, 0xd23a3a, 0.2);
  }

  private puff(point: THREE.Vector3, color: number, life: number) {
    const mesh = new THREE.Mesh(
      this.puffGeo,
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false }),
    );
    mesh.position.copy(point);
    this.scene.add(mesh);
    this.puffs.push({ mesh, life, maxLife: life, baseOpacity: 0.8 });
  }

  update(dt: number) {
    this.tick(this.tracers, dt, true);
    this.tick(this.puffs, dt, true, (t, k) => t.mesh.scale.setScalar(1 + (1 - k) * 2.5));
    // Decals share one material, so they don't fade — they just expire.
    for (let i = this.decals.length - 1; i >= 0; i--) {
      const d = this.decals[i]!;
      d.life -= dt;
      if (d.life <= 0) {
        this.remove(d);
        this.decals.splice(i, 1);
      }
    }
  }

  private tick(list: Timed[], dt: number, ownMaterial: boolean, extra?: (t: Timed, k: number) => void) {
    for (let i = list.length - 1; i >= 0; i--) {
      const t = list[i]!;
      t.life -= dt;
      if (t.life <= 0) {
        this.remove(t, ownMaterial);
        list.splice(i, 1);
        continue;
      }
      const k = t.life / t.maxLife;
      (t.mesh.material as THREE.MeshBasicMaterial).opacity = t.baseOpacity * k;
      extra?.(t, k);
    }
  }

  private remove(t: Timed, disposeMaterial = false) {
    this.scene.remove(t.mesh);
    if (disposeMaterial) (t.mesh.material as THREE.Material).dispose();
  }
}
