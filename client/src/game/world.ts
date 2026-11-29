import * as THREE from "three";

// Placeholder arena: a floor, boundary walls and some cover blocks.
// Colliders are axis-aligned boxes, which the player controller uses for collision.

export interface World {
  scene: THREE.Scene;
  colliders: THREE.Box3[];
  solids: THREE.Object3D[]; // meshes bullets can hit
}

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

  const addBlock = (x: number, z: number, w: number, h: number, d: number, color = 0x8a8f98) => {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ color }),
    );
    mesh.position.set(x, h / 2, z);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    solids.push(mesh);
    colliders.push(new THREE.Box3().setFromObject(mesh));
  };

  // Boundary walls
  const S = 40;
  addBlock(0, -S, 80, 6, 1, 0x5c6370);
  addBlock(0, S, 80, 6, 1, 0x5c6370);
  addBlock(-S, 0, 1, 6, 80, 0x5c6370);
  addBlock(S, 0, 1, 6, 80, 0x5c6370);

  // Cover
  const cover: [number, number, number, number, number][] = [
    [0, 0, 6, 3, 6], [-12, -10, 2, 2, 8], [12, 10, 2, 2, 8], [-12, 12, 8, 1.2, 2],
    [12, -12, 8, 1.2, 2], [20, 0, 3, 4, 3], [-20, 0, 3, 4, 3], [0, 22, 10, 2.5, 2],
    [0, -22, 10, 2.5, 2], [-26, -26, 4, 1, 4], [26, 26, 4, 1, 4],
  ];
  for (const [x, z, w, h, d] of cover) addBlock(x, z, w, h, d, 0xb08a5a);

  return { scene, colliders, solids };
}
