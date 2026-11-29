import { randomUUID } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import {
  PLAYER,
  SERVER_PORT,
  TICK_RATE,
  type ClientMessage,
  type PlayerState,
  type ServerMessage,
  type Vec3,
} from "@game/shared";

// Minimal relay server. Clients report their own position (client-authoritative)
// and the server broadcasts snapshots. Move movement + hit validation here later
// to make it cheat-resistant.

const DAMAGE = 25;
const port = Number(process.env.PORT ?? SERVER_PORT);
const wss = new WebSocketServer({ port });
const players = new Map<WebSocket, PlayerState>();

const randomSpawn = (): Vec3 => [(Math.random() - 0.5) * 30, 0, (Math.random() - 0.5) * 30];

function send(ws: WebSocket, msg: ServerMessage) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
function broadcast(msg: ServerMessage) {
  const data = JSON.stringify(msg);
  for (const ws of players.keys()) if (ws.readyState === WebSocket.OPEN) ws.send(data);
}

wss.on("connection", (ws) => {
  const state: PlayerState = {
    id: randomUUID().slice(0, 8),
    pos: randomSpawn(),
    yaw: 0,
    pitch: 0,
    health: PLAYER.maxHealth,
  };
  players.set(ws, state);
  send(ws, { t: "welcome", id: state.id });
  send(ws, { t: "respawn", id: state.id, pos: state.pos });
  console.log(`+ ${state.id} (${players.size} online)`);

  ws.on("message", (raw) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (msg.t === "input") {
      state.pos = msg.pos;
      state.yaw = msg.yaw;
      state.pitch = msg.pitch;
    } else if (msg.t === "shoot" && msg.hitId) {
      const target = [...players.entries()].find(([, p]) => p.id === msg.hitId);
      if (!target || target[1].id === state.id) return;
      const [targetWs, victim] = target;
      victim.health -= DAMAGE;
      broadcast({ t: "hit", shooter: state.id, target: victim.id, health: Math.max(0, victim.health) });
      if (victim.health <= 0) {
        victim.health = PLAYER.maxHealth;
        victim.pos = randomSpawn();
        send(targetWs, { t: "respawn", id: victim.id, pos: victim.pos });
      }
    }
  });

  ws.on("close", () => {
    players.delete(ws);
    console.log(`- ${state.id} (${players.size} online)`);
  });
});

setInterval(() => {
  broadcast({ t: "snapshot", players: [...players.values()] });
}, 1000 / TICK_RATE);

console.log(`Game server listening on ws://localhost:${port}`);
