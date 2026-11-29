import type { Vec3 } from "./index";

// Game modes, match rules and objective layout for the Compound map.

export type ModeId = "ffa" | "tdm" | "kc" | "dom";
/** -1 = no team (free-for-all), 0 = Blue, 1 = Red. */
export type Team = -1 | 0 | 1;

export interface ModeDef {
  id: ModeId;
  name: string;
  short: string;
  teams: boolean;
  /** Score that wins (kills in FFA/TDM, confirmed tags in KC, points in Domination). */
  scoreLimit: number;
  /** Seconds. */
  timeLimit: number;
  description: string;
}

export const MODES: Record<ModeId, ModeDef> = {
  ffa: { id: "ffa", name: "Free-for-All", short: "FFA", teams: false, scoreLimit: 25, timeLimit: 300,
    description: "Everyone for themselves. First to 25 kills." },
  tdm: { id: "tdm", name: "Team Deathmatch", short: "TDM", teams: true, scoreLimit: 50, timeLimit: 420,
    description: "Blue vs Red. First team to 50 kills." },
  kc: { id: "kc", name: "Kill Confirmed", short: "KC", teams: true, scoreLimit: 35, timeLimit: 420,
    description: "Kills drop tags. Grab enemy tags to score, grab your team's to deny." },
  dom: { id: "dom", name: "Domination", short: "DOM", teams: true, scoreLimit: 200, timeLimit: 480,
    description: "Capture and hold A, B and C. Each point held scores over time." },
};
export const MODE_ORDER: ModeId[] = ["ffa", "tdm", "kc", "dom"];
export const isModeId = (v: unknown): v is ModeId => typeof v === "string" && Object.hasOwn(MODES, v);

export const TEAM_NAMES = ["Blue", "Red"] as const;
export const TEAM_COLORS = [0x3d7dd9, 0xd9483d] as const;

export const MATCH = {
  /** Humans per room. */
  maxPlayers: 12,
  /** Bots top a room up to this many combatants. */
  fillTo: 8,
  /** Seconds between match end and the next match. */
  intermission: 12,
  /** Seconds of spawn protection (no damage taken until you fire or it runs out). */
  spawnProtection: 1.5,
  /** Points per kill for the scoreboard's score column. */
  killScore: 100,
} as const;

export const DOM = {
  /** Capture radius (m) and seconds for one player to capture a neutral point (more players = faster, up to 3x). */
  radius: 4.5,
  captureTime: 5,
  /** Team score per point held, every `scoreInterval` seconds. */
  scoreInterval: 2,
  scorePerPoint: 1,
  captureScore: 150,
} as const;

/** Domination flags: west hall, the warehouse, and the east yard. */
export const DOM_POINTS: { id: "A" | "B" | "C"; pos: Vec3 }[] = [
  { id: "A", pos: [-34, 0, 0] },
  { id: "B", pos: [0, 0, 10] },
  { id: "C", pos: [34, 0, -2] },
];

export const KC = {
  /** Seconds a dropped tag stays before vanishing. */
  tagLife: 30,
  pickupRadius: 1.4,
  confirmScore: 50,
  denyScore: 25,
} as const;

/** Team modes spawn each side in its own half (Blue west, Red east), at least this far from enemies. */
export const SPAWN = {
  minEnemyDist: 14,
  candidates: 24,
} as const;

export interface ScoreRow {
  id: string;
  name: string;
  bot: boolean;
  team: Team;
  kills: number;
  deaths: number;
  score: number;
  /** Kill Confirmed tags / Domination captures. */
  objective: number;
  ping: number;
}

export interface DomPointState {
  id: "A" | "B" | "C";
  pos: Vec3;
  /** Owning team, or -1 if neutral. */
  owner: Team;
  /** -1..1: capture progress toward Blue (−) or Red (+). */
  progress: number;
  contested: boolean;
}

export interface TagState {
  id: string;
  pos: Vec3;
  /** Team of the player who died. */
  team: Team;
}

export interface MatchInfo {
  code: string;
  mode: ModeId;
  private: boolean;
  phase: "playing" | "ended";
  /** Seconds left in the match (or until the next one, while ended). */
  timeLeft: number;
  teamScores: [number, number];
  points?: DomPointState[];
  tags?: TagState[];
}

export interface MatchSummary {
  mode: ModeId;
  /** Winning team, or the winning player's id in FFA, or null for a draw. */
  winnerTeam: Team | null;
  winnerId: string | null;
  winnerName: string;
  teamScores: [number, number];
  rows: ScoreRow[];
  nextIn: number;
}

export interface Profile {
  name: string;
  kills: number;
  deaths: number;
  wins: number;
  matches: number;
  headshots: number;
}

export type PlayRequest =
  | { kind: "quick"; mode?: ModeId }
  | { kind: "create"; mode: ModeId; private: boolean; bots: boolean }
  | { kind: "join"; code: string }
  | { kind: "practice" };
