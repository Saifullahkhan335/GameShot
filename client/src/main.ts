import * as THREE from "three";
import type { Vec3, WeaponDef } from "@game/shared";
import { createWorld } from "./game/world";
import { Input } from "./game/input";
import { Player } from "./game/player";
import { Network } from "./game/network";
import { RemotePlayers } from "./game/remotePlayers";
import { WeaponSystem } from "./game/weapons";
import { Viewmodel } from "./game/viewmodel";
import { Effects } from "./game/effects";
import { Sfx } from "./game/audio";
import { Hud } from "./game/hud";
import { Targets, isHeadshot } from "./game/targets";

const BASE_FOV = 75;

const canvas = document.querySelector<HTMLCanvasElement>("#game")!;
const overlay = document.querySelector<HTMLDivElement>("#overlay")!;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.autoClear = false;

const camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.05, 500);
const world = createWorld();
const player = new Player(camera, world.colliders);
const remotes = new RemotePlayers(world.scene);
const targets = new Targets(world.scene, [[-6, -14], [-3, -14], [0, -14], [3, -14], [6, -14], [-30, 30], [30, -30]]);
const viewmodel = new Viewmodel();
const effects = new Effects(world.scene);
const sfx = new Sfx();
const hud = new Hud();

const input = new Input(canvas, (locked) => overlay.classList.toggle("hidden", locked));
overlay.addEventListener("click", () => {
  sfx.unlock();
  input.lock();
});

const toVec3 = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();

// --- Shooting -------------------------------------------------------------

const raycaster = new THREE.Raycaster();
const normal = new THREE.Vector3();

function fire(def: WeaponDef, dir: THREE.Vector3) {
  const origin = camera.position;
  raycaster.set(origin, dir);
  raycaster.far = def.range;
  const hit = raycaster.intersectObjects([...world.solids, ...remotes.meshes, ...targets.meshes], false)[0];
  const end = hit ? hit.point.clone() : origin.clone().addScaledVector(dir, def.range);

  let hitId: string | null = null;
  let headshot = false;
  if (hit) {
    const obj = hit.object;
    const isPlayer = typeof obj.userData.playerId === "string";
    if (isPlayer || obj.userData.dummy) {
      headshot = isHeadshot(hit.point.y, obj.getWorldPosition(tmpB).y);
      hud.hit(headshot);
      sfx.hitmarker(headshot);
      effects.blood(hit.point);
      if (isPlayer) {
        hitId = obj.userData.playerId as string;
        remotes.flash(hitId);
      } else targets.hit(obj);
    } else if (hit.face) {
      normal.copy(hit.face.normal).transformDirection(obj.matrixWorld);
      effects.impact(hit.point, normal);
    }
  }

  // Tracer from the barrel (or just under the eye when scoped)
  const start =
    def.scoped && weapons.ads > 0.85
      ? tmpA.set(0, -0.08, -0.3).applyMatrix4(camera.matrixWorld)
      : viewmodel.muzzleWorld(def.id, camera, tmpA);
  effects.tracer(start, end);
  viewmodel.flash();
  sfx.shot(def.id);

  net.send({ t: "shoot", weapon: def.id, origin: toVec3(origin), end: toVec3(end), hitId, headshot });
}

const weapons = new WeaponSystem(camera, {
  onFire: fire,
  onEvent(event, def) {
    if (event === "reloadStart") sfx.reload(def.reloadTime);
    else if (event === "reloadEnd") sfx.click(1.4, 0.4);
    else if (event === "empty") sfx.click(1.8, 0.3);
    else if (event === "switch") sfx.click(0.9, 0.3);
  },
});

// --- Networking -----------------------------------------------------------

const net = new Network(
  (msg) => {
    switch (msg.t) {
      case "snapshot":
        remotes.applySnapshot(msg.players, net.id);
        break;
      case "respawn":
        if (msg.id === net.id) {
          player.setPosition(...msg.pos);
          weapons.reset();
          hud.setHealth(100);
        }
        break;
      case "hit":
        if (msg.target === net.id) {
          hud.setHealth(msg.health);
          hud.hurt();
          sfx.hurt();
        }
        break;
      case "shot": {
        // Someone else fired: tracer + sound with distance falloff and stereo pan
        const from = tmpA.set(...msg.origin);
        from.y -= 0.15;
        // Shots aimed at us end at our chest, i.e. at the camera: stop the tracer short
        // so it doesn't smear across the whole screen.
        const to = tmpB.set(...msg.end);
        const toCam = to.distanceTo(camera.position);
        if (toCam < 2.5) to.lerp(from, Math.min(1, (2.5 - toCam) / Math.max(0.01, from.distanceTo(to))));
        effects.tracer(from, to, 0xffb070);
        const dist = camera.position.distanceTo(from);
        const local = from.clone().applyMatrix4(camera.matrixWorldInverse);
        const pan = local.x / Math.max(1, Math.hypot(local.x, local.z));
        sfx.shot(msg.weapon, 1 / (1 + dist / 15), pan);
        break;
      }
      case "kill":
        hud.kill(msg, net.id);
        if (msg.killer === net.id) sfx.kill();
        break;
    }
  },
  (status) => hud.setStatus(status),
);

// Dev-only handle for debugging in the console and automated tests.
if (import.meta.env.DEV) Object.assign(window, { __game: { player, weapons, input, net, camera, remotes } });

// --- Loop -----------------------------------------------------------------

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  viewmodel.setAspect(camera.aspect);
}
addEventListener("resize", resize);
resize();

const SEND_INTERVAL = 1 / 30;
let sendTimer = 0;
const clock = new THREE.Clock();
const halfTan = (fovDeg: number) => Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2);

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);

  // Zoom: FOV follows ADS; sensitivity scales with zoom so aim feels consistent
  const def = weapons.def;
  const fov = THREE.MathUtils.lerp(BASE_FOV, def.adsFov, weapons.ads);
  if (camera.fov !== fov) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  const sensMul = halfTan(fov) / halfTan(BASE_FOV);

  player.update(dt, input, weapons.speedMultiplier, sensMul);
  weapons.update(dt, input, player);
  viewmodel.update(dt, weapons, player);
  remotes.update(dt, camera);
  targets.update(dt);
  effects.update(dt);

  const spreadPx = (Math.tan(weapons.spread(player)) / halfTan(fov)) * (innerHeight / 2);
  hud.update({
    weapon: weapons.current,
    ammo: weapons.ammo[weapons.current],
    spreadPx,
    ads: weapons.ads,
    reloadProgress: weapons.reloadProgress,
  });

  sendTimer += dt;
  if (sendTimer >= SEND_INTERVAL) {
    sendTimer = 0;
    const p = player.position;
    net.send({ t: "input", pos: [p.x, p.y, p.z], yaw: player.yaw, pitch: player.pitch });
  }

  renderer.clear();
  renderer.render(world.scene, camera);
  renderer.clearDepth();
  renderer.render(viewmodel.scene, viewmodel.camera);

  input.endFrame();
});
