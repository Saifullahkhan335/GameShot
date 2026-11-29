# Browser FPS

Multiplayer browser first-person shooter prototype (Three.js + WebSockets).

```sh
pnpm install
pnpm dev
```

Open http://localhost:5173 in two tabs. Quick play joins a public match (Free-for-All, Team Deathmatch,
Kill Confirmed or Domination); Create room gives you a code a friend can join; Practice is the offline range.

WASD move (running forward sprints) · Space jump · Shift/C crouch, or slide while sprinting · mouse aim ·
left click shoot · right click aim · R reload · 1/2, wheel or Q switch weapon · Tab scoreboard ·
Enter chat (Y team chat) · Esc/P pause.

Lifetime stats are saved to `server/data/stats.json`.
