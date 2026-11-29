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

## Current architecture (prototype)
- Client-authoritative: each client simulates its own movement and reports position at 30 Hz;
  the server relays 20 Hz snapshots. Hit detection is a client raycast; the server applies damage.
- Remote players are interpolated toward the latest snapshot.
- Collision is AABB vs. axis-aligned boxes in `client/src/game/world.ts`.

## Weapons
- Stats live in `shared/src/weapons.ts` (`WEAPONS`); the server takes damage and fire rate from there.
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
