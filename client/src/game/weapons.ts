import * as THREE from "three";
import { WEAPONS, WEAPON_ORDER, type WeaponDef, type WeaponId } from "@game/shared";
import type { Input } from "./input";
import type { Player } from "./player";

// Client-side weapon state: ammo, fire timing, reloads, switching, ADS, spread and recoil.
// Doesn't do raycasts or effects itself — it calls `onFire` with a bullet direction.

export type WeaponEvent = "fire" | "empty" | "reloadStart" | "reloadEnd" | "switch";

export interface WeaponCallbacks {
  /** Called once per bullet; `pellet` is its index within the shot (0 = first). */
  onFire(def: WeaponDef, dir: THREE.Vector3, pellet: number): void;
  onEvent(event: WeaponEvent, def: WeaponDef): void;
}

const SEMI_BUFFER = 0.15; // a click shortly before the gun is ready still fires
const BLOOM_DECAY = 0.12; // spread (rad) recovered per second

const approach = (v: number, target: number, step: number) =>
  v < target ? Math.min(target, v + step) : Math.max(target, v - step);

export class WeaponSystem {
  /** Weapons the player carries, in slot order (keys 1, 2, …). */
  loadout: WeaponId[] = [...WEAPON_ORDER];
  current: WeaponId = WEAPON_ORDER[0]!;
  ammo = Object.fromEntries(WEAPON_ORDER.map((id) => [id, WEAPONS[id].magSize])) as Record<WeaponId, number>;
  /** 0 = hip, 1 = fully aimed. */
  ads = 0;
  cooldown = 0;
  reloadLeft = 0;
  drawLeft = 0;
  bloom = 0;
  /** Seconds since the last shot (drives the viewmodel kick). */
  sinceShot = 99;

  private buffered = 0;
  private recoilDebt = 0; // pitch added by recoil that hasn't settled back yet
  private tmp = new THREE.Vector3();

  constructor(
    private camera: THREE.Camera,
    private cb: WeaponCallbacks,
  ) {}

  get def(): WeaponDef {
    return WEAPONS[this.current];
  }

  get reloading() {
    return this.reloadLeft > 0;
  }

  /** Reload progress 0..1, or null when not reloading. */
  get reloadProgress() {
    return this.reloading ? 1 - this.reloadLeft / this.def.reloadTime : null;
  }

  /** Current half-angle of the bullet cone. */
  spread(player: Player) {
    const d = this.def;
    let s = THREE.MathUtils.lerp(d.hipSpread, d.adsSpread, this.ads);
    s += d.moveSpread * player.moveFraction * (1 - 0.6 * this.ads);
    if (!player.onGround) s += d.airSpread;
    return s + this.bloom;
  }

  /** Movement speed multiplier for the player this frame. */
  get speedMultiplier() {
    return THREE.MathUtils.lerp(1, this.def.adsMoveSpeed, this.ads);
  }

  update(dt: number, input: Input, player: Player) {
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.drawLeft = Math.max(0, this.drawLeft - dt);
    this.buffered = Math.max(0, this.buffered - dt);
    this.bloom = Math.max(0, this.bloom - BLOOM_DECAY * dt);
    this.sinceShot += dt;

    // Switching: number keys or mouse wheel
    const order = this.loadout;
    order.forEach((id, i) => {
      if (input.pressed(`Digit${i + 1}`)) this.switchTo(id);
    });
    const slot = order.indexOf(this.current);
    const n = order.length;
    if (input.pressed("WheelDown")) this.switchTo(order[(slot + 1) % n]!);
    if (input.pressed("WheelUp")) this.switchTo(order[(slot - 1 + n) % n]!);
    if (input.pressed("KeyQ")) this.switchTo(this.previous);

    // Reload
    if (input.pressed("KeyR")) this.startReload();
    if (this.reloadLeft > 0) {
      this.reloadLeft -= dt;
      if (this.reloadLeft <= 0) {
        this.reloadLeft = 0;
        this.ammo[this.current] = this.def.magSize;
        this.cb.onEvent("reloadEnd", this.def);
      }
    }

    // Aim down sights (right mouse)
    const d = this.def;
    const wantAds = input.button(2) && !this.reloading && this.drawLeft === 0;
    this.ads = approach(this.ads, wantAds ? 1 : 0, dt / d.adsTime);

    // Fire
    if (input.pressed("Mouse0")) this.buffered = SEMI_BUFFER;
    const trigger = d.auto ? input.button(0) : this.buffered > 0;
    if (trigger && this.cooldown === 0 && !this.reloading && this.drawLeft === 0) {
      this.buffered = 0;
      if (this.ammo[this.current] <= 0) {
        this.cooldown = 0.25;
        this.cb.onEvent("empty", d);
        this.startReload();
      } else {
        this.fire(d, player);
      }
    }

    // Empty mag: reload automatically once the last shot has finished
    if (this.ammo[this.current] === 0 && this.cooldown === 0) this.startReload();

    // Recoil recovery: ease the view back down once the gun is ready again
    if (this.recoilDebt > 0 && this.cooldown === 0) {
      const back = Math.min(this.recoilDebt, Math.max(this.recoilDebt * 8, d.recoilRecovery) * dt);
      this.recoilDebt -= back;
      player.pitch -= back;
    }
    player.syncCamera();
  }

  /** Carry these weapons (slot order). Equips the first one if the current gun isn't in it. */
  setLoadout(ids: WeaponId[]) {
    if (ids.length === 0) return;
    const fresh = ids.filter((id) => !this.loadout.includes(id));
    this.loadout = [...ids];
    for (const id of fresh) this.ammo[id] = WEAPONS[id].magSize;
    if (!ids.includes(this.previous)) this.previous = ids[1] ?? ids[0]!;
    if (!ids.includes(this.current)) {
      this.current = ids[0]!;
      this.reloadLeft = 0;
      this.drawLeft = WEAPONS[this.current].drawTime;
      this.ads = 0;
      this.bloom = 0;
    }
  }

  /** Reset ammo and state (e.g. on respawn). */
  reset() {
    for (const id of WEAPON_ORDER) this.ammo[id] = WEAPONS[id].magSize;
    this.reloadLeft = 0;
    this.cooldown = 0;
    this.bloom = 0;
    this.recoilDebt = 0;
    this.ads = 0;
  }

  private previous: WeaponId = WEAPON_ORDER[1]!;

  private switchTo(id: WeaponId) {
    if (id === this.current || !this.loadout.includes(id)) return;
    this.previous = this.current;
    this.current = id;
    this.reloadLeft = 0; // switching cancels a reload
    this.drawLeft = WEAPONS[id].drawTime;
    this.ads = 0;
    this.bloom = 0;
    this.cb.onEvent("switch", WEAPONS[id]);
  }

  private startReload() {
    if (this.reloading || this.drawLeft > 0) return;
    if (this.ammo[this.current] >= this.def.magSize) return;
    this.reloadLeft = this.def.reloadTime;
    this.cb.onEvent("reloadStart", this.def);
  }

  private fire(d: WeaponDef, player: Player) {
    this.ammo[this.current]--;
    this.cooldown = d.fireInterval;
    this.sinceShot = 0;

    // Random direction inside the spread cone (uniform over the disc), once per pellet
    const spread = this.spread(player);
    for (let i = 0; i < d.pellets; i++) {
      const r = Math.tan(spread * Math.sqrt(Math.random()));
      const a = Math.random() * Math.PI * 2;
      const dir = this.tmp.set(Math.cos(a) * r, Math.sin(a) * r, -1).normalize().applyQuaternion(this.camera.quaternion);
      this.cb.onFire(d, dir.clone(), i);
    }
    this.cb.onEvent("fire", d);

    this.bloom = Math.min(d.maxBloom, this.bloom + d.bloomPerShot);

    // Recoil kicks the real view; aiming steadies it a bit
    const kick = d.recoilPitch * (1 - 0.35 * this.ads) * (0.85 + Math.random() * 0.3);
    player.pitch = Math.min(1.55, player.pitch + kick);
    player.yaw += (Math.random() * 2 - 1) * d.recoilYaw;
    this.recoilDebt += kick;
  }
}
