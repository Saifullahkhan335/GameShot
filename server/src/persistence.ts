import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { Profile } from "@game/shared";

// Persistence layer: player profiles (lifetime stats), kept apart from the game server
// behind the `StatsStore` interface. The default `FileStore` writes a JSON file; a cloud
// backend (Postgres, Firestore, DynamoDB, Redis…) only needs to implement the same
// three async methods and be returned from `createStore()`.

export interface MatchResult {
  name: string;
  kills: number;
  deaths: number;
  headshots: number;
  won: boolean;
}

export interface StatsStore {
  getProfile(name: string): Promise<Profile>;
  recordMatch(results: MatchResult[]): Promise<void>;
  flush(): Promise<void>;
}

const emptyProfile = (name: string): Profile => ({ name, kills: 0, deaths: 0, wins: 0, matches: 0, headshots: 0 });
/** Profiles are keyed by display name (no accounts yet). */
const key = (name: string) => name.trim().toLowerCase();

export class FileStore implements StatsStore {
  private profiles = new Map<string, Profile>();
  private dirty = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(private path: string) {
    try {
      const data = JSON.parse(readFileSync(path, "utf8")) as Profile[];
      for (const p of data) this.profiles.set(key(p.name), p);
    } catch {
      // first run, or unreadable file: start empty
    }
  }

  async getProfile(name: string) {
    return { ...(this.profiles.get(key(name)) ?? emptyProfile(name)) };
  }

  async recordMatch(results: MatchResult[]) {
    for (const r of results) {
      const p = this.profiles.get(key(r.name)) ?? emptyProfile(r.name);
      p.name = r.name;
      p.kills += r.kills;
      p.deaths += r.deaths;
      p.headshots += r.headshots;
      p.matches += 1;
      if (r.won) p.wins += 1;
      this.profiles.set(key(r.name), p);
    }
    this.dirty = true;
    this.timer ??= setTimeout(() => void this.flush(), 2000);
  }

  async flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.dirty) return;
    this.dirty = false;
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify([...this.profiles.values()], null, 1));
    renameSync(tmp, this.path); // atomic replace
  }
}

/** In-memory store (tests, or `STATS=memory`). */
export class MemoryStore extends FileStore {
  constructor() {
    super("/dev/null");
  }
  override async flush() {}
}

export function createStore(): StatsStore {
  if (process.env.STATS === "memory") return new MemoryStore();
  return new FileStore(resolve(process.env.STATS_FILE ?? "data/stats.json"));
}
