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

/** Enemy AI tuning (server-side bots). */
export const BOT = {
  count: 6,
  walkSpeed: 4.2,
  /** How far bots can spot you (m). */
  viewRange: 45,
  /** Field of view for spotting, half-angle (rad). Bots always notice you if you shoot them. */
  viewHalfAngle: 1.1,
  /** Seconds between spotting you and opening fire. */
  reactionTime: [0.45, 0.8],
  damage: 9,
  fireInterval: 0.13,
  burst: [3, 5],
  burstPause: [0.7, 1.4],
  /** Chance a shot hits at point-blank; falls off with distance and if you're moving. */
  accuracy: 0.42,
  /** Preferred fighting distance (m). */
  engageRange: [9, 22],
  respawnDelay: 3,
} as const;

export const BOT_NAMES = ["Viper", "Rook", "Jinx", "Talon", "Brick", "Nova", "Ghost", "Fang", "Echo", "Rust"];

export interface PlayerState {
  id: string;
  name: string;
  bot: boolean;
  pos: Vec3;
  yaw: number;
  pitch: number;
  health: number;
  team: Team;
  /** Body height (crouching players are shorter). */
  height: number;
}

// Client -> server
export type ClientMessage =
  | { t: "hello"; name: string }
  | { t: "play"; req: PlayRequest }
  | { t: "leave" }
  /** In a menu: out of the fight (not shown, can't be hit). Unpausing respawns you. */
  | { t: "pause"; paused: boolean }
  /** Movement inputs since the last message, one per fixed tick (`SIM_DT`). */
  | { t: "input"; inputs: MoveInput[] }
  | { t: "chat"; text: string; team: boolean }
  | { t: "ping"; time: number }
  | {
      t: "shoot";
      weapon: WeaponId;
      origin: Vec3;
      /** Where the bullet stopped (hit point, or max range). */
      end: Vec3;
      hitId: string | null;
      headshot: boolean;
      /** Pellet index within one shot (0 = first; shotguns send one message per pellet). */
      pellet?: number;
    };

// Server -> client
export type ServerMessage =
  | { t: "welcome"; id: string; profile: Profile }
  | { t: "joined"; match: MatchInfo; team: Team }
  | { t: "left" }
  | { t: "error"; message: string }
  | {
      t: "snapshot";
      players: PlayerState[];
      /** Last input seq applied for you, and your authoritative movement state after it. */
      ack: number;
      you: MoveState | null;
      match: MatchInfo;
    }
  | { t: "scores"; rows: ScoreRow[] }
  | { t: "matchStart"; match: MatchInfo }
  | { t: "matchEnd"; summary: MatchSummary }
  | { t: "chat"; id: string | null; name: string; team: Team; text: string; teamOnly: boolean }
  /** Short centre-screen notice, e.g. "+50 Kill confirmed" or "Red captured B". */
  | { t: "event"; text: string; tone: "good" | "bad" | "info" }
  | { t: "profile"; profile: Profile }
  | { t: "pong"; time: number }
  | { t: "hit"; shooter: string; target: string; health: number; damage: number; headshot: boolean }
  | { t: "shot"; id: string; weapon: WeaponId; origin: Vec3; end: Vec3; pellet?: number }
  | {
      t: "kill";
      killer: string;
      victim: string;
      killerName: string;
      victimName: string;
      weapon: WeaponId;
      headshot: boolean;
    }
  | { t: "respawn"; id: string; pos: Vec3 };

export * from "./weapons";
export * from "./map";
export * from "./modes";
export * from "./movement";
import type { WeaponId } from "./weapons";
import type { MatchInfo, MatchSummary, PlayRequest, Profile, ScoreRow, Team } from "./modes";
import type { MoveInput, MoveState } from "./movement";
