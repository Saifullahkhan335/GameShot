# Browser FPS

An original, fast-paced multiplayer first-person shooter that runs in the browser
(same genre as games like Deadshot.io; our own name, art, maps and mechanics).

## Stack
- **pnpm workspaces** monorepo, TypeScript everywhere.
- `client/` – Vite + Three.js. Entry `client/src/main.ts`; game modules in `client/src/game/`.
- `server/` – Node + `ws` WebSocket server, run with `tsx`. Entry `server/src/index.ts`.
- `shared/` – network protocol types and gameplay constants imported by both (`@game/shared`).
  Change the protocol here first, then update client and server.

## Commands
- `pnpm install` – install everything
- `pnpm dev` – client (http://localhost:5173) + server (ws://localhost:8787) together
- `pnpm typecheck` – type-check all packages
- `pnpm build` – production build of the client to `client/dist`

## Architecture
- **Movement is server-authoritative with client prediction.** `shared/src/movement.ts` (`stepMovement`, `MOVE`)
  is a fixed 60 Hz sim (walk/sprint/crouch speeds, accel, friction, Quake-style air strafing, gravity, jump,
  crouch height, slide boost/friction, step-up, AABB collision vs `MAP_BOXES`). Client (`player.ts`) applies each
  tick's `MoveInput` locally, batches them to the server at 30 Hz, keeps them until acked. Each snapshot carries
  `ack` + `you` (server `MoveState`); the client rewinds to it, replays unacked inputs, and blends any error out
  visually. The server caps inputs at real time (`inputBudget`) so speed hacks don't work. Yaw/pitch come from the client.
  Change `stepMovement` only in ways both sides run identically (no randomness, no wall-clock time).
- Controls: auto-sprint when running forward (not aiming/firing); Shift or C crouches, and crouching at sprint speed slides;
  jumping out of a slide keeps the momentum.
- **Hits**: the shooter raycasts and claims `hitId`; `Room.validateHit` checks muzzle near the server eye, range, no wall
  in between (`segmentHit`), and the hit point inside the target in its last `ping + 250 ms` of position history
  (lag compensation). Head claims must be in the top 0.32 m (+slack) of the body's current height (crouch-aware).
- Remote players are interpolated toward the latest snapshot; teleports (respawns) snap. Teammates are light blue, enemies red.

## Server (`server/src/`)
- `index.ts`: WebSocket connections + lobby. `play` requests: quick join (fullest public room of the mode, else a new
  one), create (private/public, bots on/off) with a 5-letter code, join by code. Ping via WS ping frames.
- `room.ts`: one match. Members, bots (`Bots` per room, fill to `MATCH.fillTo`, teams kept even), scores, timer,
  objectives, chat (rate-limited, team chat), spawns (best of N candidates: far from enemies, own half in team
  modes, near teammates), instant respawn + `MATCH.spawnProtection`. Paused players (`pause` message, i.e. in a menu)
  are out of the fight; unpausing respawns them. Match end → `matchEnd` summary, `MATCH.intermission` s, next match.
  `MATCH_TIME=20` env shortens matches for testing.
- `persistence.ts`: `StatsStore` interface (lifetime profile per name: kills, deaths, wins, matches, headshots).
  Default `FileStore` writes `server/data/stats.json` (`STATS_FILE`); `STATS=memory` for tests. A cloud DB plugs in
  by implementing the same interface in `createStore()`.
- Modes (`shared/src/modes.ts`, `MODES`): FFA, TDM, Kill Confirmed (`KC`: dropped tags, enemy tag confirms = team
  point, own tag denies), Domination (`DOM`, `DOM_POINTS` A/B/C: capture by standing in the radius, faster with more
  players, contested if both teams; held flags score every `scoreInterval`). Bots head for flags/tags via `objective()`.

## Client UI
- `menu.ts` (main/loadout/settings/pause/results screens) + `lobby.ts` (mode picker, Quick play, create room,
  join by code, offline practice, saved stats) inside the main card.
- `match.ts`: `MatchHud` (top bar timer/team scores/flags, Tab scoreboard, chat: Enter all / Y team, centre events)
  and `ObjectiveMarkers` (flag rings/beams/letters, spinning tags). Offline practice keeps the client timer in main.ts.

## Weapons
- Stats live in `shared/src/weapons.ts` (`WEAPONS`); the server takes damage and fire rate from there.
- Five weapons (keys 1-5): rifle, pistol, sniper, SMG, shotgun. `pellets` > 1 fires several rays per shot; each is
  its own `shoot` message with a `pellet` index (server allows up to `pellets` per fire interval; sound/flash/hitmarker
  only once per shot). Optional `falloff` scales damage by distance (`falloffAt`, applied on the server).
- `client/src/game/weapons.ts`: ammo, reload, switching, ADS, spread/bloom, recoil (kicks the real view, then settles back).
- `viewmodel.ts`: the held gun, drawn in its own scene after the world (depth cleared). Box placeholder models;
  `hip`/`ads` positions per weapon (ADS puts the front sight tip on screen centre).
- `effects.ts` tracers/bullet holes/puffs, `audio.ts` procedural Web Audio sounds, `hud.ts` DOM HUD,
  `targets.ts` local practice dummies + headshot zone (top 0.32 m of the capsule).
- In dev builds `window.__game` exposes player/weapons/input/net/camera for debugging and browser tests.

## Map ("Compound", `shared/src/map.ts`)
- 96×96 m, built from axis-aligned boxes with builder helpers: `building()` (walls with `door()`/`window_()`
  openings, optional roof), `slab()` (floor with a stair hole), `stairsEast()`, `crate()`, `barrier()`, `container()`.
- Areas: central warehouse, west hall (long covered corridor), two-storey office NE (stairs inside along its
  north wall), two houses SE, ruins SW, shooting range NW (practice dummies + offline spawn), containers.
- The player steps up anything ≤ 0.45 m (`STEP_HEIGHT` in `player.ts`), which is how stairs work.
- Bots path-find on a 1 m ground-level nav grid (A* + string-pulling, `findPath`). They don't go upstairs, but
  shoot through windows. Only the largest connected area is walkable, so sealed pockets never get spawns.

## Bots (enemies)
- Server-side AI in `server/src/bots.ts`; tuning in `BOT` (`shared/src/index.ts`). `BOTS=0 pnpm dev` disables them.
- Uses the shared map (`shared/src/map.ts`: `MAP_BLOCKS`, `segmentHit` for line of sight, `resolveCircle` for collision).
  The client builds the arena from the same data, so edit the map there only.
- Behaviour: wander → spot a visible human (view cone, or anyone who shot it) → after a reaction delay, strafe at
  `engageRange` and fire bursts whose hit chance drops with distance and target movement. Respawn after 3 s, away from humans.
- Bots appear in snapshots with `bot: true` (red capsules); the client hits them like players (`hitId`).

## Roadmap (rough order)
1. Real gun models + recorded sounds; per-weapon spray patterns.
2. Server-authoritative movement with client prediction + reconciliation; server-side lag-compensated hit checks.
3. Rooms/matchmaking, kill feed, scoreboard, match timer.
4. Real map (glTF in `client/public/`), better collision (e.g. BVH via three-mesh-bvh).
5. Binary protocol, deploy (static client + Node server).

## Conventions
- Keep gameplay constants in `shared/src/index.ts` so client and server agree.
- Units: metres, seconds, radians. `Player.position` is the feet; camera at eye height.
