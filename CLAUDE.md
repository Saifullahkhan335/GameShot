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

## Roadmap (rough order)
1. Weapons module (fire rate, recoil, ammo/reload, ADS), viewmodel, hit markers, sound.
2. Server-authoritative movement with client prediction + reconciliation; server-side lag-compensated hit checks.
3. Rooms/matchmaking, kill feed, scoreboard, match timer.
4. Real map (glTF in `client/public/`), better collision (e.g. BVH via three-mesh-bvh).
5. Binary protocol, deploy (static client + Node server).

## Conventions
- Keep gameplay constants in `shared/src/index.ts` so client and server agree.
- Units: metres, seconds, radians. `Player.position` is the feet; camera at eye height.
