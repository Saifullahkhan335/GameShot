import { randomUUID } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import {
  BOT,
  PLAYER,
  SERVER_PORT,
  TICK_RATE,
  WEAPONS,
  isWeaponId,
  randomOpenSpot,
  type ClientMessage,
  type PlayerState,
  type ServerMessage,
  type Vec3,
  type WeaponId,
} from "@game/shared";
import { Bots, type GameApi } from "./bots";

// Game server. Human clients report their own position (client-authoritative) and the
// server relays snapshots, applies damage and runs the enemy bots.

interface Human {
  ws: WebSocket;
  state: PlayerState;
  lastShotAt: number;
  prevPos: Vec3;
  moving: boolean;
}

const port = Number(process.env.PORT ?? SERVER_PORT);
const botCount = Number(process.env.BOTS ?? BOT.count);
const wss = new WebSocketServer({ port });
const humans = new Map<WebSocket, Human>();

const isVec3 = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));
const nowSec = () => performance.now() / 1000;

function send(ws: WebSocket, msg: ServerMessage) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
function broadcast(msg: ServerMessage, except?: WebSocket) {
  const data = JSON.stringify(msg);
  for (const ws of humans.keys()) if (ws !== except && ws.readyState === WebSocket.OPEN) ws.send(data);
}
/** A spawn spot at least 15 m from every living bot (best effort). */
function safeSpawn(): Vec3 {
  let spot = randomOpenSpot();
  for (let i = 0; i < 30; i++) {
    if (bots.alive.every((b) => Math.hypot(b.pos[0] - spot[0], b.pos[2] - spot[2]) > 15)) break;
    spot = randomOpenSpot();
  }
  return spot;
}
const findHuman = (id: string) => [...humans.values()].find((h) => h.state.id === id);

function damage(attacker: PlayerState, victimId: string, amount: number, weapon: WeaponId, headshot: boolean) {
  const human = findHuman(victimId);
  const bot = human ? undefined : bots.find(victimId);
  const victim = human?.state ?? bot?.state;
  if (!victim || victim.id === attacker.id) return;
  if (attacker.bot && victim.bot) return; // bots don't fight each other

  victim.health = Math.max(0, victim.health - amount);
  broadcast({ t: "hit", shooter: attacker.id, target: victim.id, health: victim.health, damage: amount, headshot });
  if (bot) bot.hurtBy(attacker, nowSec());
  if (victim.health > 0) return;

  broadcast({
    t: "kill",
    killer: attacker.id,
    victim: victim.id,
    killerName: attacker.name,
    victimName: victim.name,
    weapon,
    headshot,
  });
  if (bot) {
    bot.die(nowSec());
  } else if (human) {
    victim.health = PLAYER.maxHealth;
    victim.pos = safeSpawn();
    human.prevPos = [...victim.pos];
    send(human.ws, { t: "respawn", id: victim.id, pos: victim.pos });
  }
}

const game: GameApi = {
  humans: () => [...humans.values()].map((h) => h.state),
  isMoving: (id) => findHuman(id)?.moving ?? false,
  broadcast: (msg) => broadcast(msg),
  damage,
};
const bots = new Bots(game, botCount);

wss.on("connection", (ws) => {
  const id = randomUUID().slice(0, 8);
  const state: PlayerState = {
    id,
    name: `Player ${id.slice(0, 4)}`,
    bot: false,
    pos: safeSpawn(),
    yaw: 0,
    pitch: 0,
    health: PLAYER.maxHealth,
  };
  const human: Human = { ws, state, lastShotAt: 0, prevPos: [...state.pos], moving: false };
  humans.set(ws, human);
  send(ws, { t: "welcome", id });
  send(ws, { t: "respawn", id, pos: state.pos });
  console.log(`+ ${id} (${humans.size} online)`);

  ws.on("message", (raw) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (msg.t === "input") {
      if (!isVec3(msg.pos)) return;
      state.pos = msg.pos;
      state.yaw = msg.yaw;
      state.pitch = msg.pitch;
    } else if (msg.t === "shoot") {
      if (!isWeaponId(msg.weapon) || !isVec3(msg.origin) || !isVec3(msg.end)) return;
      const def = WEAPONS[msg.weapon];
      // Fire-rate check, with slack for network jitter.
      const now = performance.now();
      if (now - human.lastShotAt < def.fireInterval * 1000 * 0.75) return;
      human.lastShotAt = now;

      // Let everyone else see the tracer and hear the shot.
      broadcast({ t: "shot", id, weapon: def.id, origin: msg.origin, end: msg.end }, ws);

      if (typeof msg.hitId === "string") {
        const headshot = msg.headshot === true;
        damage(state, msg.hitId, Math.round(def.damage * (headshot ? def.headshotMultiplier : 1)), def.id, headshot);
      }
    }
  });

  ws.on("close", () => {
    humans.delete(ws);
    console.log(`- ${id} (${humans.size} online)`);
  });
});

let lastTick = nowSec();
setInterval(() => {
  const now = nowSec();
  const dt = Math.min(0.1, now - lastTick);
  lastTick = now;

  for (const h of humans.values()) {
    const p = h.state.pos;
    h.moving = Math.hypot(p[0] - h.prevPos[0], p[2] - h.prevPos[2]) > 2 * dt; // > 2 m/s
    h.prevPos = [...p];
  }
  // Bots only think while someone is playing
  if (humans.size > 0) bots.update(dt, now);

  broadcast({ t: "snapshot", players: [...game.humans(), ...bots.alive] });
}, 1000 / TICK_RATE);

console.log(`Game server listening on ws://localhost:${port} with ${botCount} bots`);
