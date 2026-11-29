import * as THREE from "three";
import { createWorld } from "./game/world";
import { Input } from "./game/input";
import { Player } from "./game/player";
import { Network } from "./game/network";
import { RemotePlayers } from "./game/remotePlayers";

const canvas = document.querySelector<HTMLCanvasElement>("#game")!;
const overlay = document.querySelector<HTMLDivElement>("#overlay")!;
const crosshair = document.querySelector<HTMLDivElement>("#crosshair")!;
const healthEl = document.querySelector<HTMLDivElement>("#health")!;
const statusEl = document.querySelector<HTMLDivElement>("#status")!;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;

const camera = new THREE.PerspectiveCamera(75, 1, 0.05, 300);
const world = createWorld();
const player = new Player(camera, world.colliders);
const remotes = new RemotePlayers(world.scene);

const input = new Input(canvas, (locked) => overlay.classList.toggle("hidden", locked));
overlay.addEventListener("click", () => input.lock());

const net = new Network(
  (msg) => {
    if (msg.t === "snapshot") remotes.applySnapshot(msg.players, net.id);
    else if (msg.t === "respawn" && msg.id === net.id) {
      player.setPosition(...msg.pos);
      healthEl.textContent = "100";
    } else if (msg.t === "hit" && msg.target === net.id) {
      healthEl.textContent = String(msg.health);
    }
  },
  (status) => (statusEl.textContent = status),
);

// Hitscan shooting: ray from the camera through the crosshair.
const raycaster = new THREE.Raycaster();
const center = new THREE.Vector2(0, 0);
function shoot() {
  raycaster.setFromCamera(center, camera);
  const hits = raycaster.intersectObjects([...world.solids, ...remotes.meshes], false);
  const first = hits[0];
  const hitId = (first?.object.userData.playerId as string | undefined) ?? null;
  if (hitId) {
    crosshair.classList.add("hit");
    setTimeout(() => crosshair.classList.remove("hit"), 120);
  }
  const o = raycaster.ray.origin;
  const d = raycaster.ray.direction;
  net.send({ t: "shoot", origin: [o.x, o.y, o.z], dir: [d.x, d.y, d.z], hitId });
}

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener("resize", resize);
resize();

const SEND_INTERVAL = 1 / 30;
let sendTimer = 0;
const clock = new THREE.Clock();

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  player.update(dt, input);
  if (input.consumeClick()) shoot();
  remotes.update(dt);

  sendTimer += dt;
  if (sendTimer >= SEND_INTERVAL) {
    sendTimer = 0;
    const p = player.position;
    net.send({ t: "input", pos: [p.x, p.y, p.z], yaw: player.yaw, pitch: player.pitch });
  }

  renderer.render(world.scene, camera);
});
