import {
  ARENA_HALF,
  BOT,
  BOT_NAMES,
  PLAYER,
  findPath,
  randomOpenSpot,
  walkableLine,
  resolveCircle,
  segmentHit,
  type PlayerState,
  type ServerMessage,
  type Team,
  type Vec3,
  type WeaponId,
} from "@game/shared";

// Server-side bots. They wander (or head for the mode's objective), spot enemies they can
// see, keep a fighting distance while strafing, and fire inaccurate bursts. One `Bots`
// per room; the room tells them who is an enemy and where to go.

const BOT_WEAPON: WeaponId = "rifle"; // used for tracer/sound on clients
const EYE = 1.5;
const CHEST = 1.2;

export interface GameApi {
  /** Everyone alive in the room, humans and bots. */
  combatants(): PlayerState[];
  /** Humans only (bots spawn away from them). */
  humans(): PlayerState[];
  isEnemy(a: PlayerState, b: PlayerState): boolean;
  /** Where a bot with nothing to shoot should head (a flag, a dropped tag), or null to wander. */
  objective(bot: PlayerState): Vec3 | null;
  spawnFor(state: PlayerState): Vec3;
  /** Whether a human moved noticeably since the last tick (harder to hit). */
  isMoving(id: string): boolean;
  broadcast(msg: ServerMessage): void;
  damage(attacker: PlayerState, victimId: string, damage: number, weapon: WeaponId, headshot: boolean): void;
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const randRange = (r: readonly [number, number]) => rand(r[0], r[1]);
const dist2d = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[2] - b[2]);
/** Yaw that faces direction (dx, dz); matches the client camera convention (forward = -Z). */
const yawTo = (dx: number, dz: number) => Math.atan2(-dx, -dz);
const angleDiff = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

class Bot {
  state: PlayerState;
  alive = true;
  respawnAt = 0;

  private targetId: string | null = null;
  private seenAt = 0;
  private spottedAt = 0;
  private reaction = 0;
  private lastSeen: Vec3 | null = null;
  private provokedBy: string | null = null;

  private wanderTo: Vec3 = randomOpenSpot();
  private path: Vec3[] = [];
  private pathGoal: Vec3 | null = null;
  private repathAt = 0;
  private strafeDir = 1;
  private strafeUntil = 0;
  private stuckFor = 0;

  private burstLeft = 0;
  private nextShotAt = 0;

  constructor(id: string, name: string, team: Team, private game: GameApi) {
    this.state = {
      id, name, bot: true, team, pos: randomOpenSpot(), yaw: Math.random() * Math.PI * 2, pitch: 0,
      health: PLAYER.maxHealth, height: PLAYER.height,
    };
    this.state.pos = game.spawnFor(this.state);
  }

  /** Called when someone damages this bot: it turns on them even if it couldn't see them. */
  hurtBy(attacker: PlayerState, now: number) {
    const attackerId = attacker.id;
    this.provokedBy = attackerId;
    this.lastSeen = [...attacker.pos]; // go looking for them if they're out of sight
    if (this.targetId !== attackerId) {
      this.targetId = attackerId;
      this.spottedAt = now;
      this.reaction = BOT.reactionTime[0] * 0.5; // react faster when shot
    }
  }

  die(now: number) {
    this.alive = false;
    this.respawnAt = now + BOT.respawnDelay;
    this.targetId = null;
    this.provokedBy = null;
    this.lastSeen = null;
    this.burstLeft = 0;
  }

  update(dt: number, now: number) {
    if (!this.alive) {
      if (now >= this.respawnAt) this.respawn();
      return;
    }
    const me = this.state;
    const eye: Vec3 = [me.pos[0], me.pos[1] + EYE, me.pos[2]];

    // --- Perception: nearest enemy we can see ---
    let visible: PlayerState | null = null;
    let visibleDist = Infinity;
    for (const h of this.game.combatants()) {
      if (h.id === me.id || !this.game.isEnemy(me, h)) continue;
      const d = dist2d(me.pos, h.pos);
      if (d > BOT.viewRange || d >= visibleDist) continue;
      const dx = h.pos[0] - me.pos[0];
      const dz = h.pos[2] - me.pos[2];
      const inView =
        Math.abs(angleDiff(yawTo(dx, dz), me.yaw)) < BOT.viewHalfAngle ||
        h.id === this.targetId ||
        h.id === this.provokedBy ||
        d < 4; // always sense someone right next to us
      if (!inView) continue;
      if (segmentHit(eye, [h.pos[0], h.pos[1] + Math.min(CHEST, h.height - 0.4), h.pos[2]]) !== null) continue;
      visible = h;
      visibleDist = d;
    }

    if (visible) {
      if (visible.id !== this.targetId) {
        this.targetId = visible.id;
        this.spottedAt = now;
        this.reaction = randRange(BOT.reactionTime);
      }
      this.seenAt = now;
      this.lastSeen = [...visible.pos];
    } else if (this.targetId && now - this.seenAt > 4) {
      this.targetId = null;
      this.provokedBy = null;
    }

    // --- Movement ---
    let mx = 0;
    let mz = 0;
    let speed = BOT.walkSpeed;
    if (visible) {
      const dx = visible.pos[0] - me.pos[0];
      const dz = visible.pos[2] - me.pos[2];
      const d = Math.hypot(dx, dz) || 1;
      const fx = dx / d;
      const fz = dz / d;
      me.yaw = yawTo(dx, dz);
      me.pitch = Math.atan2(visible.pos[1] - me.pos[1], d);

      const [near, far] = BOT.engageRange;
      if (now >= this.strafeUntil) {
        this.strafeDir = Math.random() < 0.5 ? -1 : 1;
        this.strafeUntil = now + rand(0.7, 1.8);
      }
      // Forward/back toward the preferred range (closing in follows a path, so low cover
      // between us doesn't stop us), plus side-to-side strafing.
      let ax = 0;
      let az = 0;
      if (d > far) [ax, az] = this.steer(visible.pos, now) ?? [fx, fz];
      else if (d < near) [ax, az] = [-fx, -fz];
      mx = ax + -fz * this.strafeDir * 0.9;
      mz = az + fx * this.strafeDir * 0.9;
      speed *= 0.8;
    } else {
      const objective = this.lastSeen ? null : this.game.objective(me);
      const goal = this.lastSeen ?? objective ?? this.wanderTo;
      const dir = dist2d(me.pos, goal) < (objective ? 0.8 : 1.5) ? null : this.steer(goal, now);
      if (!dir) {
        if (this.lastSeen) this.lastSeen = null;
        else if (objective) {
          // Standing on the objective: look around
          me.yaw += dt * 0.8;
        }
        else this.wanderTo = randomOpenSpot();
        this.clearPath();
      } else {
        [mx, mz] = dir;
        // turn smoothly toward where we're walking
        const want = yawTo(mx, mz);
        me.yaw += Math.max(-6 * dt, Math.min(6 * dt, angleDiff(want, me.yaw)));
        me.pitch = 0;
      }
    }

    const len = Math.hypot(mx, mz);
    if (len > 0) {
      const before: Vec3 = [...me.pos];
      me.pos[0] += (mx / len) * speed * dt;
      me.pos[2] += (mz / len) * speed * dt;
      resolveCircle(me.pos, PLAYER.radius + 0.05, PLAYER.height);
      const lim = ARENA_HALF - 1;
      me.pos[0] = Math.max(-lim, Math.min(lim, me.pos[0]));
      me.pos[2] = Math.max(-lim, Math.min(lim, me.pos[2]));

      // Stuck against cover? Try another direction.
      const moved = dist2d(before, me.pos);
      this.stuckFor = moved < speed * dt * 0.25 ? this.stuckFor + dt : 0;
      if (this.stuckFor > 0.6) {
        this.stuckFor = 0;
        this.strafeDir *= -1;
        this.lastSeen = null;
        this.wanderTo = randomOpenSpot();
        this.clearPath();
      }
    }

    // --- Shooting ---
    if (visible && now - this.spottedAt >= this.reaction) {
      if (this.burstLeft === 0 && now >= this.nextShotAt) this.burstLeft = Math.round(randRange(BOT.burst));
      if (this.burstLeft > 0 && now >= this.nextShotAt) {
        this.burstLeft--;
        this.nextShotAt = now + (this.burstLeft > 0 ? BOT.fireInterval : randRange(BOT.burstPause));
        this.shoot(visible, visibleDist, len > 0);
      }
    } else if (!visible) {
      this.burstLeft = 0;
    }
  }

  /** Direction (unit x, z) toward the next waypoint on a path to `goal`, or null if there's no way / we've arrived. */
  private steer(goal: Vec3, now: number): [number, number] | null {
    const me = this.state.pos;
    if (!this.pathGoal || dist2d(goal, this.pathGoal) > 1.5 || now >= this.repathAt) {
      this.path = findPath(me, goal) ?? [];
      this.pathGoal = [...goal];
      this.repathAt = now + 2;
    }
    while (this.path.length && dist2d(me, this.path[0]!) < 0.6) this.path.shift();
    if (this.path.length > 1 && walkableLine(me, this.path[1]!)) this.path.shift();
    const next = this.path[0];
    if (!next) return null;
    const dx = next[0] - me[0];
    const dz = next[2] - me[2];
    const d = Math.hypot(dx, dz) || 1;
    return [dx / d, dz / d];
  }

  private clearPath() {
    this.path = [];
    this.pathGoal = null;
  }

  private shoot(target: PlayerState, dist: number, selfMoving: boolean) {
    const me = this.state;
    const origin: Vec3 = [me.pos[0], me.pos[1] + EYE, me.pos[2]];
    const chest: Vec3 = [target.pos[0], target.pos[1] + Math.min(CHEST, target.height - 0.4), target.pos[2]];

    let chance = BOT.accuracy * Math.max(0.15, 1 - (dist / BOT.viewRange) * 0.85);
    if (this.game.isMoving(target.id)) chance *= 0.65;
    if (selfMoving) chance *= 0.85;
    const hit = Math.random() < chance;

    let end: Vec3 = chest;
    if (!hit) {
      // Miss: aim off to the side/above, then carry on until the bullet hits something
      const miss: Vec3 = [chest[0] + rand(-1.4, 1.4), chest[1] + rand(-0.6, 1.2), chest[2] + rand(-1.4, 1.4)];
      const far: Vec3 = [
        origin[0] + (miss[0] - origin[0]) * 3,
        origin[1] + (miss[1] - origin[1]) * 3,
        origin[2] + (miss[2] - origin[2]) * 3,
      ];
      const t = segmentHit(origin, far) ?? 1;
      end = [origin[0] + (far[0] - origin[0]) * t, origin[1] + (far[1] - origin[1]) * t, origin[2] + (far[2] - origin[2]) * t];
    }

    this.game.broadcast({ t: "shot", id: me.id, weapon: BOT_WEAPON, origin, end });
    if (hit) this.game.damage(me, target.id, BOT.damage, BOT_WEAPON, false);
  }

  private respawn() {
    const spot = this.game.spawnFor(this.state);
    Object.assign(this.state, { pos: spot, health: PLAYER.maxHealth, yaw: Math.random() * Math.PI * 2 });
    this.alive = true;
    this.wanderTo = randomOpenSpot();
    this.clearPath();
  }
}

export class Bots {
  private bots: Bot[] = [];
  private names = [...BOT_NAMES].sort(() => Math.random() - 0.5);
  private nextId = 1;

  constructor(private game: GameApi) {}

  get count() {
    return this.bots.length;
  }

  /** Bots on a team (or all, for -1). */
  countOn(team: Team) {
    return this.bots.filter((b) => b.state.team === team).length;
  }

  add(team: Team) {
    const n = this.nextId++;
    const bot = new Bot(`bot-${n}`, `Bot ${this.names[(n - 1) % this.names.length]}`, team, this.game);
    this.bots.push(bot);
    return bot.state;
  }

  /** Remove one bot (from `team` if given); returns its id. */
  remove(team?: Team) {
    let i = this.bots.length - 1;
    while (i >= 0 && team !== undefined && this.bots[i]!.state.team !== team) i--;
    if (i < 0) return null;
    return this.bots.splice(i, 1)[0]!.state.id;
  }

  all() {
    return this.bots.map((b) => b.state);
  }

  get alive() {
    return this.bots.filter((b) => b.alive).map((b) => b.state);
  }

  find(id: string) {
    return this.bots.find((b) => b.state.id === id && b.alive);
  }

  /** Put every bot back on a fresh spawn (new match). */
  respawnAll() {
    for (const b of this.bots) b.die(0);
  }

  update(dt: number, now: number) {
    for (const b of this.bots) b.update(dt, now);
  }
}
