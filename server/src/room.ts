import {
  DOM,
  DOM_POINTS,
  KC,
  MATCH,
  MODES,
  MOVE,
  PLAYER,
  SPAWN,
  TEAM_NAMES,
  WEAPONS,
  eyeOf,
  falloffAt,
  isWeaponId,
  newMoveState,
  randomOpenSpot,
  segmentHit,
  stepMovement,
  type ClientMessage,
  type DomPointState,
  type MatchInfo,
  type MatchSummary,
  type ModeId,
  type MoveInput,
  type MoveState,
  type PlayerState,
  type ScoreRow,
  type ServerMessage,
  type TagState,
  type Team,
  type Vec3,
  type WeaponId,
} from "@game/shared";
import { Bots, type GameApi } from "./bots";
import type { StatsStore } from "./persistence";

// One match instance: its players, bots, mode rules, timer and scores. The server can run
// many rooms at once; `index.ts` routes connections into them (quick join, codes).
//
// Movement is server-authoritative: clients send fixed-tick inputs, the room steps the
// shared movement sim and returns the result for the client to reconcile against.
// Hits are claimed by the shooter and checked here against recent positions (lag
// compensation), walls and range before any damage is applied.

/** A connected browser. Lives as long as the socket; may be in one room at a time. */
export interface Client {
  id: string;
  name: string;
  /** Round-trip time in ms. */
  ping: number;
  send(msg: ServerMessage): void;
  room: Room | null;
}

interface Member {
  client: Client;
  state: PlayerState;
  move: MoveState;
  ack: number;
  /** Inputs the client may still send (stops speed hacks: refills at the sim rate). */
  inputBudget: number;
  lastShotAt: number;
  shotPellets: number;
  protectedUntil: number;
  chatTimes: number[];
  /** On a menu screen: left out of the fight until they come back. */
  paused: boolean;
}

interface Stats {
  kills: number;
  deaths: number;
  score: number;
  objective: number;
  headshots: number;
}

interface Tag extends TagState {
  expires: number;
}

interface Sample {
  t: number;
  pos: Vec3;
  height: number;
}

const HISTORY_SECONDS = 1;
const dist2d = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const dist3d = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const nowSec = () => performance.now() / 1000;
const num = (v: unknown, lo: number, hi: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : 0;
const emptyStats = (): Stats => ({ kills: 0, deaths: 0, score: 0, objective: 0, headshots: 0 });

export class Room {
  readonly members = new Map<string, Member>();
  readonly bots: Bots;
  private stats = new Map<string, Stats>();
  private names = new Map<string, { name: string; team: Team; bot: boolean }>();
  private history = new Map<string, Sample[]>();

  phase: "playing" | "ended" = "playing";
  private endsAt = 0;
  private nextAt = 0;
  private teamScores: [number, number] = [0, 0];
  private points: DomPointState[] = [];
  private domTimer = 0;
  private tags = new Map<string, Tag>();
  private tagSeq = 0;
  private scoresTimer = 0;
  private lastSummary: MatchSummary | null = null;

  constructor(
    readonly code: string,
    readonly mode: ModeId,
    readonly isPrivate: boolean,
    private botsEnabled: boolean,
    private store: StatsStore,
  ) {
    const api: GameApi = {
      combatants: () => this.combatants(),
      humans: () => [...this.members.values()].map((m) => m.state),
      isEnemy: (a, b) => this.isEnemy(a, b),
      objective: (bot) => this.objectiveFor(bot),
      spawnFor: (s) => this.spawnFor(s),
      isMoving: (id) => {
        const m = this.members.get(id);
        return m ? Math.hypot(m.move.vel[0], m.move.vel[2]) > 2 : true;
      },
      broadcast: (msg) => this.broadcast(msg),
      damage: (a, v, amount, w, h) => this.damage(a, v, amount, w, h),
    };
    this.bots = new Bots(api);
    this.startMatch();
  }

  get def() {
    return MODES[this.mode];
  }
  get humanCount() {
    return this.members.size;
  }
  get joinable() {
    return this.members.size < MATCH.maxPlayers;
  }

  // --- Membership ----------------------------------------------------------

  add(client: Client) {
    const team = this.pickTeam();
    const state: PlayerState = {
      id: client.id, name: client.name, bot: false, team, pos: [0, 0, 0], yaw: 0, pitch: 0,
      health: PLAYER.maxHealth, height: PLAYER.height,
    };
    state.pos = this.spawnFor(state);
    const m: Member = {
      client, state, move: newMoveState(state.pos), ack: 0, inputBudget: 10,
      lastShotAt: 0, shotPellets: 0, protectedUntil: nowSec() + MATCH.spawnProtection, chatTimes: [], paused: false,
    };
    this.members.set(client.id, m);
    this.stats.set(client.id, emptyStats());
    this.names.set(client.id, { name: client.name, team, bot: false });
    client.room = this;
    state.yaw = this.faceCentre(state.pos);
    client.send({ t: "joined", match: this.info(), team });
    client.send({ t: "respawn", id: client.id, pos: state.pos });
    this.system(`${client.name} joined${this.def.teams ? ` ${TEAM_NAMES[team as 0 | 1]}` : ""}`);
    this.rebalanceBots();
    this.sendScores();
  }

  remove(client: Client) {
    if (!this.members.delete(client.id)) return;
    client.room = null;
    this.stats.delete(client.id);
    this.names.delete(client.id);
    this.history.delete(client.id);
    this.system(`${client.name} left`);
    this.rebalanceBots();
    this.sendScores();
  }

  private pickTeam(): Team {
    if (!this.def.teams) return -1;
    const humans = [0, 0];
    for (const m of this.members.values()) humans[m.state.team as 0 | 1]!++;
    if (humans[0] !== humans[1]) return humans[0]! < humans[1]! ? 0 : 1;
    return this.teamScores[0] <= this.teamScores[1] ? 0 : 1; // help the losing side
  }

  /** Keep the room topped up with bots, and teams even. */
  private rebalanceBots() {
    const humans = this.members.size;
    const target = this.botsEnabled && humans > 0 ? Math.max(0, MATCH.fillTo - humans) : 0;
    const changed: string[] = [];
    if (!this.def.teams) {
      while (this.bots.count < target) changed.push(this.addBot(-1));
      while (this.bots.count > target) this.dropBot(this.bots.remove());
    } else {
      const total = humans + target;
      for (const team of [0, 1] as const) {
        const humansOn = [...this.members.values()].filter((m) => m.state.team === team).length;
        const want = Math.max(0, (team === 0 ? Math.ceil(total / 2) : Math.floor(total / 2)) - humansOn);
        while (this.bots.countOn(team) < want) changed.push(this.addBot(team));
        while (this.bots.countOn(team) > want) this.dropBot(this.bots.remove(team));
      }
    }
  }

  private addBot(team: Team) {
    const s = this.bots.add(team);
    this.stats.set(s.id, emptyStats());
    this.names.set(s.id, { name: s.name, team, bot: true });
    return s.id;
  }

  private dropBot(id: string | null) {
    if (!id) return;
    this.stats.delete(id);
    this.names.delete(id);
    this.history.delete(id);
  }

  // --- Messages ------------------------------------------------------------

  onMessage(client: Client, msg: ClientMessage) {
    const m = this.members.get(client.id);
    if (!m) return;
    switch (msg.t) {
      case "input":
        this.applyInputs(m, msg.inputs);
        break;
      case "shoot":
        this.onShoot(m, msg);
        break;
      case "chat":
        this.onChat(m, msg.text, msg.team === true);
        break;
      case "pause": {
        const paused = msg.paused === true;
        if (paused === m.paused) break;
        m.paused = paused;
        if (!paused) this.respawn(m); // no pausing out of a losing fight
        break;
      }
    }
  }

  private applyInputs(m: Member, inputs: unknown) {
    if (!Array.isArray(inputs)) return;
    for (const raw of inputs.slice(0, 30) as Partial<MoveInput>[]) {
      if (!raw || typeof raw.seq !== "number" || raw.seq <= m.ack) continue;
      m.ack = raw.seq;
      if (m.inputBudget < 1) continue; // sending faster than real time: drop
      m.inputBudget--;
      const inp: MoveInput = {
        seq: raw.seq,
        fwd: num(raw.fwd, -1, 1),
        side: num(raw.side, -1, 1),
        jump: raw.jump === true,
        crouch: raw.crouch === true,
        yaw: num(raw.yaw, -1e6, 1e6),
        pitch: num(raw.pitch, -1.56, 1.56),
        speedMul: num(raw.speedMul, 0.4, 1),
        noSprint: raw.noSprint === true,
      };
      m.state.yaw = inp.yaw;
      m.state.pitch = inp.pitch;
      if (this.phase === "ended" || m.paused) continue; // frozen between matches / in a menu
      stepMovement(m.move, inp);
    }
    m.state.pos = [...m.move.pos];
    m.state.height = m.move.height;
  }

  private onShoot(m: Member, msg: Extract<ClientMessage, { t: "shoot" }>) {
    if (m.paused) return;
    const isVec3 = (v: unknown): v is Vec3 =>
      Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));
    if (!isWeaponId(msg.weapon) || !isVec3(msg.origin) || !isVec3(msg.end)) return;
    const def = WEAPONS[msg.weapon];
    const pellet = typeof msg.pellet === "number" && msg.pellet > 0 ? 1 : 0;
    // Fire-rate check, with slack for network jitter. Extra pellets of the shot that
    // was just accepted pass, up to the weapon's pellet count.
    const now = performance.now();
    if (now - m.lastShotAt < def.fireInterval * 1000 * 0.75) {
      if (!pellet || m.shotPellets >= def.pellets) return;
      m.shotPellets++;
    } else {
      m.lastShotAt = now;
      m.shotPellets = 1;
    }
    m.protectedUntil = 0; // firing ends spawn protection

    // The shot must come from (roughly) where the server has the shooter's eyes.
    if (dist3d(msg.origin, eyeOf(m.move)) > 3) return;
    this.broadcast({ t: "shot", id: m.state.id, weapon: def.id, origin: msg.origin, end: msg.end, pellet }, m.client.id);

    if (typeof msg.hitId !== "string" || this.phase !== "playing") return;
    const verdict = this.validateHit(m, msg.origin, msg.end, msg.hitId, msg.headshot === true, def.range);
    if (!verdict) return;
    const dist = dist3d(msg.origin, msg.end);
    const amount = def.damage * (verdict.headshot ? def.headshotMultiplier : 1) * falloffAt(def, dist);
    this.damage(m.state, msg.hitId, Math.max(1, Math.round(amount)), def.id, verdict.headshot);
  }

  /**
   * Server-side hit check: in range, no wall between the muzzle and the hit point, and the
   * hit point inside the target's body at some moment in the last `ping + 250 ms` (what the
   * shooter could have been seeing). Head hits must be in the top of the body.
   */
  private validateHit(m: Member, origin: Vec3, end: Vec3, targetId: string, headshot: boolean, range: number) {
    const len = dist3d(origin, end);
    if (len > range + 1) return null;
    const wall = segmentHit(origin, end);
    if (wall !== null && wall * len < len - 0.35) return null;
    const samples = this.history.get(targetId);
    if (!samples?.length) return null;
    const window = Math.min(1, (m.client.ping + 250) / 1000);
    const since = nowSec() - window;
    let body = false;
    let head = false;
    for (const s of samples) {
      if (s.t < since) continue;
      if (dist2d(end, s.pos) > MOVE.radius + 0.6) continue;
      const y = end[1] - s.pos[1];
      if (y < -0.3 || y > s.height + 0.3) continue;
      body = true;
      if (y >= s.height - 0.32 - 0.15) head = true;
    }
    if (!body) return null;
    return { headshot: headshot && head };
  }

  private onChat(m: Member, text: unknown, teamOnly: boolean) {
    if (typeof text !== "string") return;
    const clean = text.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 140);
    if (!clean) return;
    const now = nowSec();
    m.chatTimes = m.chatTimes.filter((t) => now - t < 5);
    if (m.chatTimes.length >= 5) {
      m.client.send({ t: "chat", id: null, name: "", team: -1, text: "Slow down: too many messages.", teamOnly: false });
      return;
    }
    m.chatTimes.push(now);
    const team = this.def.teams && teamOnly;
    const msg: ServerMessage = { t: "chat", id: m.state.id, name: m.state.name, team: m.state.team, text: clean, teamOnly: team };
    for (const other of this.members.values()) {
      if (!team || other.state.team === m.state.team) other.client.send(msg);
    }
  }

  private system(text: string) {
    this.broadcast({ t: "chat", id: null, name: "", team: -1, text, teamOnly: false });
  }

  // --- Combat ----------------------------------------------------------------

  private combatants(): PlayerState[] {
    const active = [...this.members.values()].filter((m) => !m.paused).map((m) => m.state);
    return [...active, ...this.bots.alive];
  }

  private isEnemy(a: PlayerState, b: PlayerState) {
    if (a.id === b.id) return false;
    if (this.def.teams) return a.team !== b.team;
    return true;
  }

  private damage(attacker: PlayerState, victimId: string, amount: number, weapon: WeaponId, headshot: boolean) {
    if (this.phase !== "playing") return;
    const member = this.members.get(victimId);
    const bot = member ? undefined : this.bots.find(victimId);
    const victim = member?.state ?? bot?.state;
    if (!victim || !this.isEnemy(attacker, victim)) return;
    if (member && (member.paused || member.protectedUntil > nowSec())) return;

    victim.health = Math.max(0, victim.health - amount);
    this.broadcast({ t: "hit", shooter: attacker.id, target: victim.id, health: victim.health, damage: amount, headshot });
    if (bot) bot.hurtBy(attacker, nowSec());
    if (victim.health > 0) return;

    this.broadcast({
      t: "kill", killer: attacker.id, victim: victim.id, killerName: attacker.name, victimName: victim.name, weapon, headshot,
    });
    const ks = this.stats.get(attacker.id);
    const vs = this.stats.get(victim.id);
    if (ks) {
      ks.kills++;
      ks.score += MATCH.killScore;
      if (headshot) ks.headshots++;
    }
    if (vs) vs.deaths++;
    if (this.mode === "tdm" && attacker.team !== -1) this.teamScores[attacker.team]++;
    if (this.mode === "kc") this.dropTag(victim);

    if (bot) bot.die(nowSec());
    else if (member) this.respawn(member);
    this.sendScores();
    this.checkEnd();
  }

  /** Instant respawn somewhere safe, with a moment of protection. */
  private respawn(m: Member) {
    const pos = this.spawnFor(m.state);
    m.state.health = PLAYER.maxHealth;
    m.state.pos = pos;
    m.state.height = PLAYER.height;
    m.move = newMoveState(pos);
    m.protectedUntil = nowSec() + MATCH.spawnProtection;
    this.history.delete(m.state.id);
    m.state.yaw = this.faceCentre(pos);
    m.client.send({ t: "respawn", id: m.state.id, pos });
  }

  private faceCentre(pos: Vec3) {
    return Math.atan2(pos[0], pos[2]); // yaw that looks toward the map centre (forward = -Z)
  }

  /**
   * Balanced spawns: try a handful of open spots (your own half in team modes) and take the
   * one farthest from the nearest enemy, preferring spots near teammates.
   */
  private spawnFor(s: PlayerState): Vec3 {
    const enemies = this.combatants().filter((o) => o.id !== s.id && this.isEnemy(s, o));
    const friends = this.def.teams ? this.combatants().filter((o) => o.id !== s.id && o.team === s.team) : [];
    let best: Vec3 = randomOpenSpot();
    let bestScore = -Infinity;
    for (let i = 0, tried = 0; i < SPAWN.candidates && tried < 300; tried++) {
      const spot = randomOpenSpot();
      if (this.def.teams && (s.team === 0 ? spot[0] > -6 : spot[0] < 6) && tried < 200) continue;
      i++;
      const nearestEnemy = Math.min(60, ...enemies.map((e) => dist2d(e.pos, spot)));
      const nearestFriend = friends.length ? Math.min(...friends.map((f) => dist2d(f.pos, spot))) : 0;
      let score = Math.min(nearestEnemy, 40);
      if (nearestEnemy < SPAWN.minEnemyDist) score -= 100;
      if (friends.length) score -= Math.max(0, nearestFriend - 15) * 0.3;
      // Don't spawn on an enemy-held flag
      if (this.points.some((p) => p.owner !== s.team && p.owner !== -1 && dist2d(p.pos, spot) < DOM.radius + 4)) score -= 50;
      score += Math.random() * 3;
      if (score > bestScore) {
        bestScore = score;
        best = spot;
      }
    }
    return best;
  }

  // --- Objectives --------------------------------------------------------------

  private dropTag(victim: PlayerState) {
    const id = `tag-${++this.tagSeq}`;
    this.tags.set(id, { id, pos: [victim.pos[0], victim.pos[1], victim.pos[2]], team: victim.team, expires: nowSec() + KC.tagLife });
  }

  private updateTags(now: number) {
    for (const [id, tag] of this.tags) {
      if (now > tag.expires) {
        this.tags.delete(id);
        continue;
      }
      for (const c of this.combatants()) {
        if (dist2d(c.pos, tag.pos) > KC.pickupRadius || Math.abs(c.pos[1] - tag.pos[1]) > 2) continue;
        this.tags.delete(id);
        const st = this.stats.get(c.id);
        const member = this.members.get(c.id);
        if (c.team !== tag.team && c.team !== -1) {
          this.teamScores[c.team]++;
          if (st) {
            st.objective++;
            st.score += KC.confirmScore;
          }
          member?.client.send({ t: "event", text: `Kill confirmed +${KC.confirmScore}`, tone: "good" });
          this.checkEnd();
        } else {
          if (st) st.score += KC.denyScore;
          member?.client.send({ t: "event", text: `Kill denied +${KC.denyScore}`, tone: "info" });
        }
        this.sendScores();
        break;
      }
    }
  }

  private updatePoints(dt: number) {
    const people = this.combatants();
    for (const p of this.points) {
      const counts = [0, 0];
      const cappers: string[][] = [[], []];
      for (const c of people) {
        if (c.team === -1 || dist2d(c.pos, p.pos) > DOM.radius || Math.abs(c.pos[1] - p.pos[1]) > 2.5) continue;
        counts[c.team]!++;
        cappers[c.team]!.push(c.id);
      }
      p.contested = counts[0]! > 0 && counts[1]! > 0;
      if (p.contested) continue;
      const team: Team = counts[0]! > 0 ? 0 : counts[1]! > 0 ? 1 : -1;
      if (team === -1) {
        // Nobody here: drift back to the owner's side (or to neutral)
        const rest = p.owner === -1 ? 0 : p.owner === 0 ? -1 : 1;
        p.progress += Math.sign(rest - p.progress) * Math.min(Math.abs(rest - p.progress), (dt / DOM.captureTime) * 0.5);
        continue;
      }
      const dir = team === 0 ? -1 : 1;
      const rate = Math.min(3, counts[team]!) / DOM.captureTime;
      const before = p.progress;
      p.progress = Math.max(-1, Math.min(1, p.progress + dir * rate * dt));
      // Crossing the middle takes the point off its owner
      if (p.owner !== -1 && p.owner !== team && Math.sign(before) !== Math.sign(p.progress) && before !== 0) {
        p.owner = -1;
        this.broadcast({ t: "event", text: `${p.id} neutralized`, tone: "info" });
      }
      if (Math.abs(p.progress) === 1 && p.owner !== team) {
        p.owner = team;
        this.broadcast({ t: "event", text: `${TEAM_NAMES[team]} captured ${p.id}`, tone: "info" });
        for (const id of cappers[team]!) {
          const st = this.stats.get(id);
          if (st) {
            st.objective++;
            st.score += DOM.captureScore;
          }
        }
        this.sendScores();
      }
    }
    this.domTimer += dt;
    if (this.domTimer >= DOM.scoreInterval) {
      this.domTimer -= DOM.scoreInterval;
      for (const p of this.points) if (p.owner !== -1) this.teamScores[p.owner] += DOM.scorePerPoint;
      this.checkEnd();
    }
  }

  private objectiveFor(bot: PlayerState): Vec3 | null {
    if (this.mode === "dom") {
      const wanted = this.points.filter((p) => p.owner !== bot.team || p.contested || Math.abs(p.progress) < 1);
      if (!wanted.length) return null;
      // Spread bots out: hash their id to a preferred point, nearest one as fallback
      const pick = wanted[(bot.id.charCodeAt(bot.id.length - 1) + this.tagSeq) % wanted.length]!;
      return pick.pos;
    }
    if (this.mode === "kc") {
      let best: Tag | null = null;
      let bestD = 25;
      for (const t of this.tags.values()) {
        const d = dist2d(t.pos, bot.pos);
        if (d < bestD) [best, bestD] = [t, d];
      }
      return best?.pos ?? null;
    }
    return null;
  }

  // --- Match flow --------------------------------------------------------------

  private startMatch() {
    const now = nowSec();
    this.phase = "playing";
    this.endsAt = now + (Number(process.env.MATCH_TIME) || this.def.timeLimit); // MATCH_TIME=20 for quick tests
    this.teamScores = [0, 0];
    this.tags.clear();
    this.domTimer = 0;
    this.points = this.mode === "dom" ? DOM_POINTS.map((p) => ({ id: p.id, pos: p.pos, owner: -1, progress: 0, contested: false })) : [];
    for (const st of this.stats.values()) Object.assign(st, emptyStats());
    this.bots.respawnAll();
    for (const m of this.members.values()) this.respawn(m);
    this.broadcast({ t: "matchStart", match: this.info() });
    this.sendScores();
  }

  private checkEnd() {
    if (this.phase !== "playing") return;
    const limit = this.def.scoreLimit;
    const timeUp = nowSec() >= this.endsAt;
    const reached = this.def.teams
      ? this.teamScores.some((s) => s >= limit)
      : [...this.stats.values()].some((s) => s.kills >= limit);
    if (timeUp || reached) this.endMatch();
  }

  private endMatch() {
    this.phase = "ended";
    this.nextAt = nowSec() + MATCH.intermission;
    const rows = this.rows();
    let winnerTeam: Team | null = null;
    let winnerId: string | null = null;
    let winnerName = "Draw";
    if (this.def.teams) {
      const [b, r] = this.teamScores;
      if (b !== r) {
        winnerTeam = b > r ? 0 : 1;
        winnerName = `${TEAM_NAMES[winnerTeam]} team`;
      }
    } else if (rows[0] && (rows.length < 2 || rows[0].kills > rows[1]!.kills || rows[0].score > rows[1]!.score)) {
      winnerId = rows[0].id;
      winnerName = rows[0].name;
    }
    const summary: MatchSummary = {
      mode: this.mode, winnerTeam, winnerId, winnerName, teamScores: [...this.teamScores], rows, nextIn: MATCH.intermission,
    };
    this.lastSummary = summary;
    this.broadcast({ t: "matchEnd", summary });

    // Save lifetime stats for the humans who played
    const results = [...this.members.values()].map((m) => {
      const st = this.stats.get(m.state.id) ?? emptyStats();
      const won = this.def.teams ? winnerTeam === m.state.team : winnerId === m.state.id;
      return { name: m.state.name, kills: st.kills, deaths: st.deaths, headshots: st.headshots, won };
    });
    void this.store.recordMatch(results).then(async () => {
      for (const m of this.members.values()) m.client.send({ t: "profile", profile: await this.store.getProfile(m.state.name) });
    });
  }

  private rows(): ScoreRow[] {
    const rows: ScoreRow[] = [];
    for (const [id, st] of this.stats) {
      const n = this.names.get(id);
      if (!n) continue;
      const team = this.members.get(id)?.state.team ?? n.team;
      rows.push({
        id, name: n.name, bot: n.bot, team, kills: st.kills, deaths: st.deaths, score: st.score, objective: st.objective,
        ping: this.members.get(id)?.client.ping ?? 0,
      });
    }
    return rows.sort((a, b) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths);
  }

  private sendScores() {
    this.broadcast({ t: "scores", rows: this.rows() });
  }

  info(): MatchInfo {
    const now = nowSec();
    return {
      code: this.code,
      mode: this.mode,
      private: this.isPrivate,
      phase: this.phase,
      timeLeft: Math.max(0, Math.ceil((this.phase === "playing" ? this.endsAt : this.nextAt) - now)),
      teamScores: [...this.teamScores],
      points: this.mode === "dom" ? this.points.map((p) => ({ ...p })) : undefined,
      tags: this.mode === "kc" ? [...this.tags.values()].map(({ id, pos, team }) => ({ id, pos, team })) : undefined,
    };
  }

  get summary() {
    return this.lastSummary;
  }

  // --- Tick ----------------------------------------------------------------------

  tick(dt: number) {
    const now = nowSec();
    for (const m of this.members.values()) m.inputBudget = Math.min(30, m.inputBudget + dt / (1 / 60));

    if (this.phase === "playing") {
      if (this.members.size > 0) this.bots.update(dt, now);
      if (this.mode === "kc") this.updateTags(now);
      if (this.mode === "dom") this.updatePoints(dt);
      this.checkEnd();
    } else if (now >= this.nextAt) {
      this.startMatch();
    }

    // Position history for lag-compensated hit checks
    for (const c of this.combatants()) {
      let h = this.history.get(c.id);
      if (!h) this.history.set(c.id, (h = []));
      h.push({ t: now, pos: [...c.pos], height: c.height });
      while (h.length && now - h[0]!.t > HISTORY_SECONDS) h.shift();
    }

    this.scoresTimer += dt;
    if (this.scoresTimer >= 2) {
      this.scoresTimer = 0;
      this.sendScores(); // refresh pings
    }

    const players = this.combatants();
    const match = this.info();
    for (const m of this.members.values()) {
      m.client.send({ t: "snapshot", players, ack: m.ack, you: m.move, match });
    }
  }

  broadcast(msg: ServerMessage, exceptId?: string) {
    for (const m of this.members.values()) if (m.client.id !== exceptId) m.client.send(msg);
  }
}
