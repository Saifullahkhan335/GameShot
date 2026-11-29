// Weapon stats shared by client (feel, ammo, spread) and server (damage, fire-rate checks).
// Angles are radians, times are seconds.

export type WeaponId = "rifle" | "pistol" | "sniper";

export interface WeaponDef {
  id: WeaponId;
  name: string;
  damage: number;
  headshotMultiplier: number;
  /** Seconds between shots. */
  fireInterval: number;
  /** Hold to keep firing. */
  auto: boolean;
  magSize: number;
  reloadTime: number;
  /** Time to raise the weapon after switching. */
  drawTime: number;
  range: number;

  // Accuracy: half-angle of the random cone a bullet leaves in.
  hipSpread: number;
  adsSpread: number;
  /** Extra spread at full walk speed. */
  moveSpread: number;
  /** Extra spread while airborne. */
  airSpread: number;
  /** Spread added per shot, decays back over time. */
  bloomPerShot: number;
  maxBloom: number;

  // Recoil: how far the view is kicked per shot, and how fast it settles back.
  recoilPitch: number;
  recoilYaw: number;
  recoilRecovery: number;

  // Aim down sights
  adsFov: number;
  adsTime: number;
  /** Movement speed multiplier while aiming. */
  adsMoveSpeed: number;
  /** Show a full-screen scope overlay when fully aimed. */
  scoped: boolean;
}

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  rifle: {
    id: "rifle",
    name: "Rifle",
    damage: 22,
    headshotMultiplier: 1.6,
    fireInterval: 0.1,
    auto: true,
    magSize: 30,
    reloadTime: 1.9,
    drawTime: 0.45,
    range: 200,
    hipSpread: 0.022,
    adsSpread: 0.003,
    moveSpread: 0.025,
    airSpread: 0.06,
    bloomPerShot: 0.004,
    maxBloom: 0.03,
    recoilPitch: 0.011,
    recoilYaw: 0.004,
    recoilRecovery: 0.25,
    adsFov: 55,
    adsTime: 0.18,
    adsMoveSpeed: 0.65,
    scoped: false,
  },
  pistol: {
    id: "pistol",
    name: "Pistol",
    damage: 30,
    headshotMultiplier: 1.8,
    fireInterval: 0.17,
    auto: false,
    magSize: 12,
    reloadTime: 1.25,
    drawTime: 0.3,
    range: 120,
    hipSpread: 0.012,
    adsSpread: 0.003,
    moveSpread: 0.015,
    airSpread: 0.04,
    bloomPerShot: 0.008,
    maxBloom: 0.03,
    recoilPitch: 0.02,
    recoilYaw: 0.006,
    recoilRecovery: 0.35,
    adsFov: 65,
    adsTime: 0.12,
    adsMoveSpeed: 0.8,
    scoped: false,
  },
  sniper: {
    id: "sniper",
    name: "Sniper",
    damage: 90,
    headshotMultiplier: 2.5,
    fireInterval: 1.1,
    auto: false,
    magSize: 5,
    reloadTime: 2.6,
    drawTime: 0.6,
    range: 400,
    hipSpread: 0.08,
    adsSpread: 0,
    moveSpread: 0.06,
    airSpread: 0.15,
    bloomPerShot: 0,
    maxBloom: 0,
    recoilPitch: 0.06,
    recoilYaw: 0.01,
    recoilRecovery: 0.12,
    adsFov: 20,
    adsTime: 0.28,
    adsMoveSpeed: 0.45,
    scoped: true,
  },
};

/** Slot order: key 1, 2, 3. */
export const WEAPON_ORDER: WeaponId[] = ["rifle", "pistol", "sniper"];

export const isWeaponId = (v: unknown): v is WeaponId =>
  typeof v === "string" && Object.hasOwn(WEAPONS, v);
