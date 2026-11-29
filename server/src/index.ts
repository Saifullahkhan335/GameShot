import { randomUUID } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import {
  MODE_ORDER,
  SERVER_PORT,
  TICK_RATE,
  isModeId,
  type ClientMessage,
  type ModeId,
  type PlayRequest,
  type ServerMessage,
} from "@game/shared";
import { Room, type Client } from "./room";
import { createStore } from "./persistence";

// Game server: accepts WebSocket connections, runs the lobby (quick join, private rooms
// with codes) and ticks every room. Match rules live in room.ts, AI in bots.ts, saved
// stats behind the StatsStore interface in persistence.ts.

const port = Number(process.env.PORT ?? SERVER_PORT);
/** `BOTS=0` turns bot fill off for quick-join rooms. */
const botsDefault = process.env.BOTS !== "0";
const wss = new WebSocketServer({ port });
const store = createStore();
const rooms = new Map<string, Room>();
const sockets = new Map<WebSocket, Client>();

// Room codes: 5 letters/digits without look-alikes (no O/0, I/1).
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newCode() {
  for (;;) {
    let code = "";
    for (let i = 0; i < 5; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    if (!rooms.has(code)) return code;
  }
}

function createRoom(mode: ModeId, isPrivate: boolean, bots: boolean) {
  const room = new Room(newCode(), mode, isPrivate, bots, store);
  rooms.set(room.code, room);
  console.log(`room ${room.code} (${mode}${isPrivate ? ", private" : ""}) created`);
  return room;
}

/** Quick play: the fullest public room (of the wanted mode) that has space and isn't between matches. */
function quickJoin(mode?: ModeId) {
  const open = [...rooms.values()].filter((r) => !r.isPrivate && r.joinable && (!mode || r.mode === mode));
  open.sort((a, b) => Number(a.phase === "ended") - Number(b.phase === "ended") || b.humanCount - a.humanCount);
  return open[0] ?? createRoom(mode ?? MODE_ORDER[Math.floor(Math.random() * 2)]!, false, botsDefault);
}

function leave(client: Client) {
  const room = client.room;
  if (!room) return;
  room.remove(client);
  if (room.humanCount === 0) {
    rooms.delete(room.code);
    console.log(`room ${room.code} closed`);
  }
}

function play(client: Client, req: PlayRequest) {
  let room: Room | undefined;
  if (req.kind === "quick") room = quickJoin(isModeId(req.mode) ? req.mode : undefined);
  else if (req.kind === "create") {
    if (!isModeId(req.mode)) return client.send({ t: "error", message: "Unknown game mode." });
    room = createRoom(req.mode, req.private === true, req.bots !== false);
  } else if (req.kind === "join") {
    const code = String(req.code ?? "").trim().toUpperCase();
    room = rooms.get(code);
    if (!room) return client.send({ t: "error", message: `No room with code ${code || "(empty)"}.` });
    if (!room.joinable) return client.send({ t: "error", message: "That room is full." });
  } else return;
  if (client.room === room) return;
  leave(client);
  room.add(client);
}

const cleanName = (v: unknown) =>
  typeof v === "string" ? v.replace(/[^\p{L}\p{N} _.-]/gu, "").trim().slice(0, 16) : "";

wss.on("connection", (ws) => {
  const id = randomUUID().slice(0, 8);
  let alive = true;
  const client: Client = {
    id,
    name: `Player ${id.slice(0, 4)}`,
    ping: 0,
    room: null,
    send(msg: ServerMessage) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    },
  };
  sockets.set(ws, client);
  void store.getProfile(client.name).then((profile) => client.send({ t: "welcome", id, profile }));
  console.log(`+ ${id} (${sockets.size} online)`);

  // Measure round-trip time with WebSocket ping frames (used for lag compensation)
  let pingSent = 0;
  ws.on("pong", () => {
    alive = true;
    client.ping = Math.round(performance.now() - pingSent);
  });
  const pinger = setInterval(() => {
    if (!alive) return ws.terminate();
    alive = false;
    pingSent = performance.now();
    ws.ping();
  }, 2000);

  ws.on("message", (raw) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object") return;
    switch (msg.t) {
      case "hello": {
        const name = cleanName(msg.name);
        if (name) client.name = name;
        void store.getProfile(client.name).then((profile) => client.send({ t: "profile", profile }));
        break;
      }
      case "play":
        if (msg.req && typeof msg.req === "object") play(client, msg.req);
        break;
      case "leave":
        leave(client);
        client.send({ t: "left" });
        break;
      case "ping":
        client.send({ t: "pong", time: msg.time });
        break;
      default:
        client.room?.onMessage(client, msg);
    }
  });

  ws.on("close", () => {
    clearInterval(pinger);
    leave(client);
    sockets.delete(ws);
    console.log(`- ${id} (${sockets.size} online)`);
  });
});

let lastTick = performance.now() / 1000;
setInterval(() => {
  const now = performance.now() / 1000;
  const dt = Math.min(0.1, now - lastTick);
  lastTick = now;
  for (const room of rooms.values()) room.tick(dt);
}, 1000 / TICK_RATE);

const shutdown = () => void store.flush().finally(() => process.exit(0));
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

console.log(`Game server listening on ws://localhost:${port}`);
