// Code shared by client and server: network protocol and game constants.

export const SERVER_PORT = 8787;
export const TICK_RATE = 20; // server snapshots per second

export const PLAYER = {
  height: 1.7,
  radius: 0.4,
  walkSpeed: 7,
  jumpSpeed: 7,
  gravity: 22,
  maxHealth: 100,
} as const;

export type Vec3 = [x: number, y: number, z: number];

export interface PlayerState {
  id: string;
  pos: Vec3;
  yaw: number;
  pitch: number;
  health: number;
}

// Client -> server
export type ClientMessage =
  | { t: "input"; pos: Vec3; yaw: number; pitch: number }
  | {
      t: "shoot";
      weapon: WeaponId;
      origin: Vec3;
      /** Where the bullet stopped (hit point, or max range). */
      end: Vec3;
      hitId: string | null;
      headshot: boolean;
    };

// Server -> client
export type ServerMessage =
  | { t: "welcome"; id: string }
  | { t: "snapshot"; players: PlayerState[] }
  | { t: "hit"; shooter: string; target: string; health: number; damage: number; headshot: boolean }
  | { t: "shot"; id: string; weapon: WeaponId; origin: Vec3; end: Vec3 }
  | { t: "kill"; killer: string; victim: string; weapon: WeaponId; headshot: boolean }
  | { t: "respawn"; id: string; pos: Vec3 };

export * from "./weapons";
import type { WeaponId } from "./weapons";
