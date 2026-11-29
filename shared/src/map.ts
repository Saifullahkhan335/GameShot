import type { Vec3 } from "./index";

// "Compound" — the arena, shared so the server can do collision, line of sight and
// path-finding for bots, and the client builds the same geometry to render.
//
// Everything is axis-aligned boxes. Builders below turn walls-with-openings, floors with
// stair holes and stairs into boxes. Coordinates: x = east, z = south, y = up (metres).

export type BlockKind =
  | "perimeter"
  | "wall"
  | "floor"
  | "roof"
  | "stairs"
  | "cover"
  | "crate"
  | "container";

export interface Block {
  min: Vec3;
  max: Vec3;
  kind: BlockKind;
  /** Optional colour override (hex), e.g. per building. */
  color?: number;
}

/** Visual-only floor areas (interiors, paths). No collision. */
export interface FloorArea {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  color: number;
}

/** Half the arena's width: the playable area is [-ARENA_HALF, ARENA_HALF] on x and z. */
export const ARENA_HALF = 48;

const blocks: Block[] = [];
const floors: FloorArea[] = [];

function box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, kind: BlockKind, color?: number) {
  if (x1 - x0 < 1e-3 || y1 - y0 < 1e-3 || z1 - z0 < 1e-3) return;
  blocks.push({ min: [x0, y0, z0], max: [x1, y1, z1], kind, color });
}

// --- Builders -------------------------------------------------------------

/** A gap in a wall. `at` is the centre along the wall (absolute coordinate); heights are relative to the wall base. */
interface Opening {
  at: number;
  width: number;
  bottom: number;
  top: number;
}
const door = (at: number, width = 2.4, height = 2.6): Opening => ({ at, width, bottom: 0, top: height });
const window_ = (at: number, width = 2, bottom = 1.1, top = 2.3): Opening => ({ at, width, bottom, top });

/**
 * A straight wall running along `axis` from `from` to `to`, occupying [t0, t1] on the other axis,
 * between heights y0..y1, with openings cut out.
 */
function wall(
  axis: "x" | "z",
  from: number,
  to: number,
  t0: number,
  t1: number,
  y0: number,
  y1: number,
  openings: Opening[] = [],
  kind: BlockKind = "wall",
  color?: number,
) {
  const piece = (a: number, b: number, lo: number, hi: number) => {
    if (axis === "x") box(a, b, lo, hi, t0, t1, kind, color);
    else box(t0, t1, lo, hi, a, b, kind, color);
  };
  let cursor = from;
  for (const o of [...openings].sort((p, q) => p.at - q.at)) {
    const a = Math.max(from, o.at - o.width / 2);
    const b = Math.min(to, o.at + o.width / 2);
    piece(cursor, a, y0, y1);
    piece(a, b, y0, y0 + o.bottom); // sill under a window
    piece(a, b, y0 + o.top, y1); // lintel above
    cursor = b;
  }
  piece(cursor, to, y0, y1);
}

interface BuildingSpec {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  y0?: number;
  height: number;
  /** Wall thickness. */
  t?: number;
  roof?: boolean;
  color?: number;
  floorColor?: number;
  // Openings per side. North/south walls run along x (`at` = x); west/east along z (`at` = z).
  n?: Opening[];
  s?: Opening[];
  w?: Opening[];
  e?: Opening[];
}

function building(b: BuildingSpec) {
  const t = b.t ?? 0.4;
  const y0 = b.y0 ?? 0;
  const y1 = y0 + b.height;
  wall("x", b.x0, b.x1, b.z0, b.z0 + t, y0, y1, b.n, "wall", b.color);
  wall("x", b.x0, b.x1, b.z1 - t, b.z1, y0, y1, b.s, "wall", b.color);
  wall("z", b.z0 + t, b.z1 - t, b.x0, b.x0 + t, y0, y1, b.w, "wall", b.color);
  wall("z", b.z0 + t, b.z1 - t, b.x1 - t, b.x1, y0, y1, b.e, "wall", b.color);
  if (b.roof !== false) box(b.x0 - 0.2, b.x1 + 0.2, y1, y1 + 0.3, b.z0 - 0.2, b.z1 + 0.2, "roof");
  if (y0 === 0 && b.floorColor !== undefined) floors.push({ x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1, color: b.floorColor });
}

/** A floor slab with an optional rectangular hole (for stairs). */
function slab(
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  y0: number,
  y1: number,
  hole?: { x0: number; x1: number; z0: number; z1: number },
) {
  if (!hole) return box(x0, x1, y0, y1, z0, z1, "floor");
  box(x0, x1, y0, y1, z0, hole.z0, "floor");
  box(x0, x1, y0, y1, hole.z1, z1, "floor");
  box(x0, hole.x0, y0, y1, hole.z0, hole.z1, "floor");
  box(hole.x1, x1, y0, y1, hole.z0, hole.z1, "floor");
}

/** Solid stairs climbing toward +x. Each step must rise ≤ the player's step height. */
function stairsEast(x0: number, z0: number, z1: number, steps: number, depth: number, rise: number) {
  for (let i = 0; i < steps; i++) {
    box(x0 + i * depth, x0 + (i + 1) * depth, 0, (i + 1) * (rise / steps), z0, z1, "stairs");
  }
}

const crate = (x: number, z: number, w: number, d: number, h: number, y0 = 0) =>
  box(x - w / 2, x + w / 2, y0, y0 + h, z - d / 2, z + d / 2, "crate");
const barrier = (x0: number, x1: number, z0: number, z1: number, h = 1.2) => box(x0, x1, 0, h, z0, z1, "cover");
const container = (x0: number, x1: number, z0: number, z1: number, color: number, y0 = 0) =>
  box(x0, x1, y0, y0 + 2.6, z0, z1, "container", color);

// --- Layout ---------------------------------------------------------------

const H = ARENA_HALF;

// Perimeter
box(-H, H, 0, 8, -H, -H + 1, "perimeter");
box(-H, H, 0, 8, H - 1, H, "perimeter");
box(-H, -H + 1, 0, 8, -H + 1, H - 1, "perimeter");
box(H - 1, H, 0, 8, -H + 1, H - 1, "perimeter");

// Warehouse (centre): big hall, four entrances, high windows, crates inside
building({
  x0: -11, x1: 11, z0: -7, z1: 7, height: 5.5, t: 0.5, color: 0x8c8f94, floorColor: 0x6f7174,
  n: [door(-6, 3, 3.2), door(6, 3, 3.2), window_(0, 4, 3.8, 4.8)],
  s: [door(-6, 3, 3.2), door(6, 3, 3.2), window_(0, 4, 3.8, 4.8)],
  w: [door(0, 3, 3.2)],
  e: [door(0, 3, 3.2)],
});
box(-0.4, 0.4, 0, 2.6, -3.5, 3.5, "wall", 0x6d5a45); // shelving down the middle
crate(-6, -2, 2, 2, 2);
crate(-6, -2, 1.4, 1.4, 1.2, 2);
crate(-3.5, 3, 1.6, 1.6, 1.6);
crate(5, 2.5, 3, 1.5, 2.2);
crate(7, -3.5, 1.6, 1.6, 1.6);

// West hall: a long covered corridor with side doors, windows and staggered cover
building({
  x0: -45, x1: -38, z0: -32, z1: 32, height: 4, color: 0x7a6f62, floorColor: 0x5d5850,
  n: [door(-41.5, 4.6, 3)],
  s: [door(-41.5, 4.6, 3)],
  w: [window_(-20), window_(20)],
  e: [door(-18), door(0), door(18), window_(-27), window_(-9), window_(9), window_(27)],
});
barrier(-44.6, -42, -8.4, -7.6);
barrier(-41, -38.4, 7.6, 8.4);
barrier(-44.6, -42, 22, 22.8);
barrier(-41, -38.4, -22.8, -22);

// Office (north-east): two storeys, stairs inside along the north wall
const OFFICE = { x0: 21, x1: 39, z0: -37, z1: -23 };
building({
  ...OFFICE, height: 3.7, roof: false, color: 0x5f7a8c, floorColor: 0x7b746a,
  s: [door(26), door(34)],
  w: [door(-30)],
  n: [window_(32, 2.4)],
  e: [window_(-30)],
});
building({
  ...OFFICE, y0: 3.7, height: 3.2, color: 0x5f7a8c,
  n: [window_(25, 2, 1, 2.2), window_(33, 2, 1, 2.2)],
  s: [window_(25, 2, 1, 2.2), window_(30, 2, 1, 2.2), window_(35, 2, 1, 2.2)],
  w: [window_(-30, 2.4, 1, 2.2)],
  e: [window_(-30, 2.4, 1, 2.2)],
});
const STAIR_HOLE = { x0: 23.5, x1: 28.6, z0: -36.6, z1: -34.3 };
slab(21.4, 38.6, -36.6, -23.4, 3.4, 3.7, STAIR_HOLE);
stairsEast(23.6, -36.6, -34.4, 11, 0.45, 3.7);
box(STAIR_HOLE.x0, STAIR_HOLE.x1, 3.7, 4.7, -34.3, -34.15, "cover"); // railing beside the stair hole
crate(34, -28, 3, 1.2, 1); // desks
crate(36.5, -34.5, 1.6, 1.6, 1.6);
crate(33, -27, 3, 1.2, 1, 3.7);
crate(25, -27, 1.6, 1.6, 1.2, 3.7);

// Houses (south-east)
building({
  x0: 23, x1: 33, z0: 21, z1: 30, height: 3.2, t: 0.35, color: 0xa0826d, floorColor: 0x8a6e55,
  w: [door(25.5)],
  s: [door(30), window_(26)],
  n: [window_(28)],
  e: [window_(25.5)],
});
crate(31, 23, 1.4, 1.4, 1.2);
building({
  x0: 8, x1: 17, z0: 33, z1: 42, height: 3.2, t: 0.35, color: 0x9c8b6e, floorColor: 0x8a6e55,
  n: [door(12.5)],
  w: [door(39)],
  e: [window_(37.5)],
  s: [window_(12.5)],
});

// Ruins (south-west): broken low walls you can't jump over
const RUIN = 0x8d8577;
wall("x", -30, -14, 20, 20.5, 0, 2.2, [door(-22.5, 3, 2.2)], "wall", RUIN);
wall("z", 20.5, 38, -30, -29.5, 0, 2.2, [door(28.5, 3, 2.2)], "wall", RUIN);
wall("x", -30, -16, 37.5, 38, 0, 2.2, [door(-24, 4, 2.2)], "wall", RUIN);
crate(-22, 27, 1, 1, 2.2);
crate(-18, 32, 2, 2, 1.6);
crate(-25.5, 33, 1.4, 1.4, 1.4);

// Shooting range (north-west), with practice dummies on the client
box(-34, -14, 0, 3, -44.5, -44, "wall", 0x6b6157);
barrier(-34, -33.5, -44, -38);
barrier(-14.5, -14, -44, -38);

// Containers between the warehouse and the office
container(13, 19, -21, -18.6, 0x8a3b2e);
container(13, 19, -21, -18.6, 0x2e5d8a, 2.6);
container(13, 19, -16, -13.6, 0x3f7a4a);
container(24, 26.4, -14, -8, 0x8a6a2e);

// Street cover
barrier(-4, 4, 13, 13.8);
barrier(-4, 4, -13.8, -13);
crate(-16, -12, 2, 2, 2);
crate(16, 6, 2, 2, 1.6);
crate(-16, 12, 2, 2, 2);
barrier(32.5, 35.5, 5.5, 6.5);
crate(-28, -6, 2, 2, 2);
crate(-28, 8, 1.6, 1.6, 1.6);
crate(36, 40, 2, 2, 2);
crate(40, -10, 1.6, 1.6, 1.6);
barrier(-10, -6, 39.6, 40.4);
crate(0, 30, 2, 2, 2);
crate(-6, -32, 2, 2, 2);
barrier(4, 8, -28.4, -27.6);

export const MAP_BLOCKS: readonly Block[] = blocks;
export const MAP_FLOORS: readonly FloorArea[] = floors;
/** Where solo practice dummies stand (in the range) and where offline play starts. */
export const PRACTICE_TARGETS: readonly [number, number][] = [[-30, -42], [-27, -42], [-24, -42], [-21, -42], [-18, -42]];
export const OFFLINE_SPAWN: Vec3 = [-24, 0, -32];

export type Box = Pick<Block, "min" | "max">;
export const MAP_BOXES: readonly Box[] = blocks;

// --- Queries --------------------------------------------------------------

/**
 * First point where the segment a→b hits map geometry (or the floor), as a 0..1 fraction
 * along the segment, or null if the path is clear.
 */
export function segmentHit(a: Vec3, b: Vec3): number | null {
  const dir: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  let best: number | null = null;
  if (dir[1] < 0 && a[1] > 0) {
    const t = -a[1] / dir[1];
    if (t <= 1) best = t;
  }
  for (const box of MAP_BOXES) {
    let tmin = 0;
    let tmax = best ?? 1;
    let hit = true;
    for (let i = 0; i < 3; i++) {
      const o = a[i]!;
      const d = dir[i]!;
      const lo = box.min[i]!;
      const hi = box.max[i]!;
      if (Math.abs(d) < 1e-9) {
        if (o < lo || o > hi) {
          hit = false;
          break;
        }
        continue;
      }
      let t1 = (lo - o) / d;
      let t2 = (hi - o) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) {
        hit = false;
        break;
      }
    }
    if (hit) best = tmin;
  }
  return best;
}

/** Push a circle (on the XZ plane) at height range [pos.y, pos.y + height] out of any block it overlaps. Mutates `pos`. */
export function resolveCircle(pos: Vec3, radius: number, height: number) {
  for (const box of MAP_BOXES) {
    if (pos[1] >= box.max[1] || pos[1] + height <= box.min[1]) continue;
    const cx = Math.max(box.min[0], Math.min(pos[0], box.max[0]));
    const cz = Math.max(box.min[2], Math.min(pos[2], box.max[2]));
    const dx = pos[0] - cx;
    const dz = pos[2] - cz;
    const dist2 = dx * dx + dz * dz;
    if (dist2 >= radius * radius) continue;
    if (dist2 > 1e-8) {
      const dist = Math.sqrt(dist2);
      pos[0] = cx + (dx / dist) * radius;
      pos[2] = cz + (dz / dist) * radius;
    } else {
      // Centre is inside the box: push out along the shallowest axis
      const pushes = [
        [box.min[0] - radius - pos[0], 0],
        [box.max[0] + radius - pos[0], 0],
        [0, box.min[2] - radius - pos[2]],
        [0, box.max[2] + radius - pos[2]],
      ] as const;
      const [px, pz] = pushes.reduce((a, b) => (Math.hypot(...a) < Math.hypot(...b) ? a : b));
      pos[0] += px;
      pos[2] += pz;
    }
  }
}

// --- Navigation grid (ground level) ---------------------------------------
// Bots walk on the ground floor only. A cell is walkable if a body of NAV_RADIUS standing
// at its centre wouldn't touch anything below head height.

export const NAV_CELL = 1;
const NAV_RADIUS = 0.5;
const BODY_HEIGHT = 1.8;
const GRID = Math.round((H * 2) / NAV_CELL);

const cellCenter = (i: number) => -H + (i + 0.5) * NAV_CELL;
const cellIndex = (v: number) => Math.max(0, Math.min(GRID - 1, Math.floor((v + H) / NAV_CELL)));

const walkable = new Uint8Array(GRID * GRID);
for (let iz = 0; iz < GRID; iz++) {
  for (let ix = 0; ix < GRID; ix++) {
    const x = cellCenter(ix);
    const z = cellCenter(iz);
    const r = NAV_RADIUS;
    const blocked = MAP_BOXES.some(
      (b) =>
        b.min[1] < BODY_HEIGHT &&
        x + r > b.min[0] && x - r < b.max[0] && z + r > b.min[2] && z - r < b.max[2],
    );
    walkable[iz * GRID + ix] = blocked ? 0 : 1;
  }
}

// Keep only the largest connected area, so nothing spawns or paths into a sealed pocket.
{
  const comp = new Int32Array(GRID * GRID).fill(-1);
  let bestId = -1;
  let bestSize = 0;
  let id = 0;
  for (let start = 0; start < walkable.length; start++) {
    if (!walkable[start] || comp[start] !== -1) continue;
    const stack = [start];
    comp[start] = id;
    let size = 0;
    while (stack.length) {
      const c = stack.pop()!;
      size++;
      const cx = c % GRID;
      const cz = (c - cx) / GRID;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= GRID || nz >= GRID) continue;
        const n = nz * GRID + nx;
        if (walkable[n] && comp[n] === -1) {
          comp[n] = id;
          stack.push(n);
        }
      }
    }
    if (size > bestSize) {
      bestSize = size;
      bestId = id;
    }
    id++;
  }
  for (let i = 0; i < walkable.length; i++) if (comp[i] !== bestId) walkable[i] = 0;
}

const reachableCells: number[] = [];
for (let i = 0; i < walkable.length; i++) if (walkable[i]) reachableCells.push(i);

const isWalkableAt = (x: number, z: number) => walkable[cellIndex(z) * GRID + cellIndex(x)] === 1;

/** Nearest walkable cell to a point (searching outward a few cells), or -1. */
function nearestWalkableCell(x: number, z: number): number {
  const cx = cellIndex(x);
  const cz = cellIndex(z);
  for (let r = 0; r <= 6; r++) {
    let best = -1;
    let bestD = Infinity;
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= GRID || nz >= GRID) continue;
        const n = nz * GRID + nx;
        if (!walkable[n]) continue;
        const d = (cellCenter(nx) - x) ** 2 + (cellCenter(nz) - z) ** 2;
        if (d < bestD) {
          bestD = d;
          best = n;
        }
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}

/** True if a bot could walk the straight line a→b (samples the nav grid). */
export function walkableLine(a: Vec3, b: Vec3) {
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const steps = Math.ceil(Math.hypot(dx, dz) / 0.25);
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    if (!isWalkableAt(a[0] + dx * t, a[2] + dz * t)) return false;
  }
  return true;
}

/**
 * Ground-level path from `from` to `to` (A* over the nav grid, then shortened by skipping
 * waypoints that are in a straight walkable line). Returns waypoints excluding the start,
 * or null if unreachable.
 */
export function findPath(from: Vec3, to: Vec3): Vec3[] | null {
  const start = nearestWalkableCell(from[0], from[2]);
  const goal = nearestWalkableCell(to[0], to[2]);
  if (start < 0 || goal < 0) return null;
  const goalPoint: Vec3 = isWalkableAt(to[0], to[2])
    ? [to[0], 0, to[2]]
    : [cellCenter(goal % GRID), 0, cellCenter(Math.floor(goal / GRID))];
  if (start === goal) return [goalPoint];

  const n = GRID * GRID;
  const g = new Float32Array(n).fill(Infinity);
  const came = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const gx = goal % GRID;
  const gz = (goal - gx) / GRID;
  const h = (c: number) => {
    const x = c % GRID;
    const z = (c - x) / GRID;
    const ax = Math.abs(x - gx);
    const az = Math.abs(z - gz);
    return Math.max(ax, az) + (Math.SQRT2 - 1) * Math.min(ax, az); // octile distance
  };

  // Binary min-heap of cells keyed by f = g + h
  const heap: number[] = [];
  const f = new Float32Array(n).fill(Infinity);
  const push = (c: number) => {
    heap.push(c);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (f[heap[p]!]! <= f[heap[i]!]!) break;
      [heap[p], heap[i]] = [heap[i]!, heap[p]!];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && f[heap[l]!]! < f[heap[m]!]!) m = l;
        if (r < heap.length && f[heap[r]!]! < f[heap[m]!]!) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i]!, heap[m]!];
        i = m;
      }
    }
    return top;
  };

  g[start] = 0;
  f[start] = h(start);
  push(start);
  let found = false;
  while (heap.length) {
    const c = pop();
    if (closed[c]) continue;
    if (c === goal) {
      found = true;
      break;
    }
    closed[c] = 1;
    const cx = c % GRID;
    const cz = (c - cx) / GRID;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= GRID || nz >= GRID) continue;
        const nIdx = nz * GRID + nx;
        if (!walkable[nIdx] || closed[nIdx]) continue;
        // No cutting corners diagonally past walls
        if (dx && dz && (!walkable[cz * GRID + nx] || !walkable[nz * GRID + cx])) continue;
        const cost = g[c]! + (dx && dz ? Math.SQRT2 : 1);
        if (cost < g[nIdx]!) {
          g[nIdx] = cost;
          f[nIdx] = cost + h(nIdx);
          came[nIdx] = c;
          push(nIdx);
        }
      }
    }
  }
  if (!found) return null;

  const cells: Vec3[] = [];
  for (let c = goal; c !== start && c !== -1; c = came[c]!) {
    cells.push([cellCenter(c % GRID), 0, cellCenter(Math.floor(c / GRID))]);
  }
  cells.reverse();
  cells[cells.length - 1] = goalPoint;

  // String-pull: from each point, jump to the farthest waypoint reachable in a straight line.
  const out: Vec3[] = [];
  let cur: Vec3 = [from[0], 0, from[2]];
  let i = 0;
  while (i < cells.length) {
    let j = cells.length - 1;
    while (j > i && !walkableLine(cur, cells[j]!)) j--;
    out.push(cells[j]!);
    cur = cells[j]!;
    i = j + 1;
  }
  return out;
}

/** A random walkable spot on the ground. */
export function randomOpenSpot(): Vec3 {
  const c = reachableCells[Math.floor(Math.random() * reachableCells.length)]!;
  const jitter = () => (Math.random() - 0.5) * 0.4;
  return [cellCenter(c % GRID) + jitter(), 0, cellCenter(Math.floor(c / GRID)) + jitter()];
}
