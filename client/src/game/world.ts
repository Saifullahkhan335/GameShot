import * as THREE from "three";
import { MAP_BLOCKS } from "@game/shared";

// Builds the arena from the shared map layout (`shared/src/map.ts`).
// Colliders are axis-aligned boxes, which the player controller uses for collision.

export interface World {
  scene: THREE.Scene;
  colliders: THREE.Box3[];
  solids: THREE.Object3D[]; // meshes bullets can hit
}

const COLORS = { wall: 0x5c6370, cover: 0xb08a5a };

export function createWorld(): World {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87a6c4);
  scene.fog = new THREE.Fog(0x87a6c4, 40, 120);

  scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x3a3328, 1.2));
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(20, 40, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40 });
  scene.add(sun);

  const colliders: THREE.Box3[] = [];
  const solids: THREE.Object3D[] = [];

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 80),
    new THREE.MeshStandardMaterial({ color: 0x4f5b47 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  solids.push(floor);

  const materials = {
    wall: new THREE.MeshStandardMaterial({ color: COLORS.wall }),
    cover: new THREE.MeshStandardMaterial({ color: COLORS.cover }),
  };
  for (const b of MAP_BLOCKS) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d), materials[b.kind]);
    mesh.position.set(b.x, b.h / 2, b.z);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    solids.push(mesh);
    colliders.push(new THREE.Box3().setFromObject(mesh));
  }

  return { scene, colliders, solids };
}
