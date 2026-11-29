import * as THREE from "three";
import { ARENA_HALF, MAP_BLOCKS, MAP_FLOORS, type BlockKind } from "@game/shared";

// Builds the arena from the shared map (`shared/src/map.ts`).
// Colliders are axis-aligned boxes, which the player controller uses for collision.

export interface World {
  scene: THREE.Scene;
  colliders: THREE.Box3[];
  solids: THREE.Object3D[]; // meshes bullets can hit
}

const KIND_COLORS: Record<BlockKind, number> = {
  perimeter: 0x4a505a,
  wall: 0x8c8f94,
  floor: 0x7b746a,
  roof: 0x8a8d92, // light underside so ceilings aren't black
  stairs: 0x857b6e,
  cover: 0x9a9a92,
  crate: 0xa87b4f,
  container: 0x8a3b2e,
};

/** Subtle tiled texture so movement and distance read clearly. */
function tileTexture(base: string, line: string, tiles: number) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = base;
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = line;
  g.lineWidth = 2;
  g.strokeRect(1, 1, 126, 126);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(tiles, tiles);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createWorld(): World {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87a6c4);
  scene.fog = new THREE.Fog(0x87a6c4, 50, 140);

  scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x9a8c74, 1.5));
  scene.add(new THREE.AmbientLight(0xffffff, 0.45)); // fill light for interiors
  const sun = new THREE.DirectionalLight(0xfff4e0, 2.2);
  sun.position.set(30, 60, 20);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  sun.shadow.bias = -0.0005;
  const S = ARENA_HALF + 6;
  Object.assign(sun.shadow.camera, { left: -S, right: S, top: S, bottom: -S, far: 200 });
  scene.add(sun);

  const colliders: THREE.Box3[] = [];
  const solids: THREE.Object3D[] = [];

  const size = ARENA_HALF * 2;
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshStandardMaterial({ map: tileTexture("#56604c", "#4c5543", size / 2) }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  solids.push(floor);

  // Interior floors: visual only, a hair above the ground
  for (const f of MAP_FLOORS) {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(f.x1 - f.x0, f.z1 - f.z0),
      new THREE.MeshStandardMaterial({ color: f.color }),
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set((f.x0 + f.x1) / 2, 0.01, (f.z0 + f.z1) / 2);
    mesh.receiveShadow = true;
    mesh.raycast = () => {}; // bullets hit the ground plane instead
    scene.add(mesh);
  }

  const materials = new Map<number, THREE.MeshStandardMaterial>();
  const material = (color: number) => {
    let m = materials.get(color);
    if (!m) materials.set(color, (m = new THREE.MeshStandardMaterial({ color, roughness: 0.85 })));
    return m;
  };

  for (const b of MAP_BLOCKS) {
    const w = b.max[0] - b.min[0];
    const h = b.max[1] - b.min[1];
    const d = b.max[2] - b.min[2];
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material(b.color ?? KIND_COLORS[b.kind]));
    mesh.position.set(b.min[0] + w / 2, b.min[1] + h / 2, b.min[2] + d / 2);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.updateMatrixWorld();
    scene.add(mesh);
    solids.push(mesh);
    colliders.push(new THREE.Box3(new THREE.Vector3(...b.min), new THREE.Vector3(...b.max)));
  }

  return { scene, colliders, solids };
}
