import type { Vec3 } from "./index";

// Arena layout, shared so the server can do collision and line of sight for bots.
// Every block is an axis-aligned box standing on the floor (y = 0).

export interface Block {
  x: number;
  z: number;
  w: number; // size along x
  h: number; // height
  d: number; // size along z
  kind: "wall" | "cover";
}

/** Half the arena's width; the playable area is roughly [-ARENA_HALF, ARENA_HALF] on x and z. */
export const ARENA_HALF = 40;

const wall = (x: number, z: number, w: number, d: number): Block => ({ x, z, w, h: 6, d, kind: "wall" });
const cover = (x: number, z: number, w: number, h: number, d: number): Block => ({ x, z, w, h, d, kind: "cover" });

export const MAP_BLOCKS: Block[] = [
  wall(0, -ARENA_HALF, 80, 1),
  wall(0, ARENA_HALF, 80, 1),
  wall(-ARENA_HALF, 0, 1, 80),
  wall(ARENA_HALF, 0, 1, 80),
  cover(0, 0, 6, 3, 6),
  cover(-12, -10, 2, 2, 8),
  cover(12, 10, 2, 2, 8),
  cover(-12, 12, 8, 1.2, 2),
  cover(12, -12, 8, 1.2, 2),
  cover(20, 0, 3, 4, 3),
  cover(-20, 0, 3, 4, 3),
  cover(0, 22, 10, 2.5, 2),
  cover(0, -22, 10, 2.5, 2),
  cover(-26, -26, 4, 1, 4),
  cover(26, 26, 4, 1, 4),
];

export interface Box {
  min: Vec3;
  max: Vec3;
}

export const MAP_BOXES: Box[] = MAP_BLOCKS.map((b) => ({
  min: [b.x - b.w / 2, 0, b.z - b.d / 2],
  max: [b.x + b.w / 2, b.h, b.z + b.d / 2],
}));

/**
 * First point where the segment a→b hits map geometry (or the floor), as a 0..1 fraction
 * along the segment, or null if the path is clear.
 */
export function segmentHit(a: Vec3, b: Vec3): number | null {
  const dir: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  let best: number | null = null;
  // Floor
  if (dir[1] < 0 && a[1] > 0) {
    const t = -a[1] / dir[1];
    if (t <= 1) best = t;
  }
  for (const box of MAP_BOXES) {
    let tmin = 0;
    let tmax = 1;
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
    if (hit && (best === null || tmin < best)) best = tmin;
  }
  return best;
}

/** Push a circle (on the XZ plane) out of any block it overlaps. Mutates `pos`. */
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

/** True if a standing body of `radius` at (x, z) would overlap a block. */
export function isBlocked(x: number, z: number, radius: number) {
  return MAP_BOXES.some(
    (b) => x + radius > b.min[0] && x - radius < b.max[0] && z + radius > b.min[2] && z - radius < b.max[2],
  );
}

/** A random open spot on the floor. */
export function randomOpenSpot(margin = 3, radius = 0.6): Vec3 {
  for (let i = 0; i < 50; i++) {
    const x = (Math.random() * 2 - 1) * (ARENA_HALF - margin);
    const z = (Math.random() * 2 - 1) * (ARENA_HALF - margin);
    if (!isBlocked(x, z, radius)) return [x, 0, z];
  }
  return [0, 0, 10];
}
