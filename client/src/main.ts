import * as THREE from "three";
import {
  MODES,
  OFFLINE_SPAWN,
  PLAYER,
  PRACTICE_TARGETS,
  TEAM_NAMES,
  type MatchSummary,
  type PlayRequest,
  type Vec3,
  type WeaponDef,
} from "@game/shared";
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
import { Menu, type MatchStats, type Settings } from "./game/menu";
import { MatchHud, ObjectiveMarkers } from "./game/match";
import { Lobby } from "./game/lobby";

const BASE_FOV = 75; // default; the player's own FOV comes from menu settings

const canvas = document.querySelector<HTMLCanvasElement>("#game")!;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.autoClear = false;

const camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.05, 500);
const world = createWorld();
const player = new Player(camera);
const remotes = new RemotePlayers(world.scene);
const targets = new Targets(world.scene, PRACTICE_TARGETS);
const viewmodel = new Viewmodel();
const effects = new Effects(world.scene);
const sfx = new Sfx();
const hud = new Hud();
const matchHud = new MatchHud(document.querySelector<HTMLElement>("#hud")!);
const markers = new ObjectiveMarkers(world.scene);

const input = new Input(canvas, (locked) => onLockChange(locked));

const toVec3 = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();

// --- Shooting -------------------------------------------------------------

const raycaster = new THREE.Raycaster();
const normal = new THREE.Vector3();

let shotHitMarked = false; // one hitmarker per shot, however many pellets land

function fire(def: WeaponDef, dir: THREE.Vector3, pellet: number) {
  if (pellet === 0) shotHitMarked = false;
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
      headshot = isHeadshot(hit.point.y, obj.getWorldPosition(tmpB).y, PLAYER.height * obj.scale.y);
      const friendly = isPlayer && remotes.isFriend(obj.userData.playerId as string);
      if (friendly) headshot = false;
      if (!shotHitMarked && !friendly) match.hits++;
      if (!friendly && (!shotHitMarked || headshot)) {
        hud.hit(headshot);
        sfx.hitmarker(headshot);
        shotHitMarked = true;
      }
      effects.blood(hit.point);
      if (isPlayer) {
        if (!friendly) {
          hitId = obj.userData.playerId as string;
          remotes.flash(hitId);
        }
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
  if (pellet === 0) {
    viewmodel.flash();
    sfx.shot(def.id);
  }

  if (room) net.send({ t: "shoot", weapon: def.id, origin: toVec3(origin), end: toVec3(end), hitId, headshot, pellet });
}

const weapons = new WeaponSystem(camera, {
  onFire: fire,
  onEvent(event, def) {
    if (event === "fire") match.shots++;
    else if (event === "reloadStart") sfx.reload(def.reloadTime);
    else if (event === "reloadEnd") sfx.click(1.4, 0.4);
    else if (event === "empty") sfx.click(1.8, 0.3);
    else if (event === "switch") sfx.click(0.9, 0.3);
  },
});

// --- Networking -----------------------------------------------------------

const net = new Network(
  (msg) => {
    switch (msg.t) {
      case "welcome":
        lobby.setProfile(msg.profile);
        sendHello();
        break;
      case "profile":
        lobby.setProfile(msg.profile);
        break;
      case "joined":
        room = msg.match.code;
        selfTeam = msg.team;
        remotes.selfTeam = markers.selfTeam = matchHud.selfTeam = msg.team;
        matchHud.selfId = net.id;
        matchHud.setInfo(msg.match);
        matchHud.setVisible(true);
        document.body.classList.add("online");
        player.online = true;
        remotes.clear();
        break;
      case "left":
        break;
      case "error":
        if (!room) leaveMatch(false);
        menu.setHint(msg.message);
        break;
      case "snapshot": {
        if (!room) break;
        remotes.applySnapshot(msg.players, net.id);
        if (msg.you) player.reconcile(msg.ack, msg.you);
        matchHud.setInfo(msg.match);
        markers.apply(msg.match);
        const me = msg.players.find((p) => p.id === net.id);
        if (me) hud.setHealth(me.health);
        break;
      }
      case "scores":
        matchHud.setRows(msg.rows);
        break;
      case "chat":
        matchHud.chat(msg);
        break;
      case "event":
        matchHud.event(msg.text, msg.tone);
        break;
      case "matchStart":
        matchHud.setInfo(msg.match);
        match = newStats();
        if (state === "ended") pause(); // results were up: Resume drops you into the new match
        break;
      case "matchEnd":
        if (room) showServerResults(msg.summary);
        break;
      case "respawn":
        if (msg.id === net.id) {
          player.setPosition(...msg.pos, Math.atan2(msg.pos[0], msg.pos[2]));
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
        if (!msg.pellet) sfx.shot(msg.weapon, 1 / (1 + dist / 15), pan);
        break;
      }
      case "kill":
        if (state === "playing" || state === "paused") {
          if (msg.killer === net.id && msg.victim !== net.id) {
            match.kills++;
            if (msg.headshot) match.headshots++;
          }
          if (msg.victim === net.id) match.deaths++;
        }
        hud.kill(msg, net.id);
        if (msg.killer === net.id) sfx.kill();
        break;
    }
  },
  (status) => {
    hud.setStatus(status);
    lobby.setOnline(status === "online");
    if (status !== "online" && room) {
      // Lost the server: the room is gone
      leaveRoom();
      if (state !== "menu") leaveMatch(false);
      menu.setHint("Disconnected from the server");
    }
    menu.setStatus(status === "online" ? "Online · bots are in the arena" : "Offline · practice range only");
  },
);

// --- Match flow: main menu → playing ⇄ paused → results ---------------------

type GameState = "menu" | "playing" | "paused" | "ended";
let state: GameState = "menu";
/** Seconds left in the match, or null for no time limit. */
let timeLeft: number | null = null;
const newStats = (): MatchStats => ({ kills: 0, deaths: 0, headshots: 0, shots: 0, hits: 0, time: 0 });
let match = newStats();

/** Online room code while in a match, or null for offline practice. */
let room: string | null = null;
let selfTeam = -1;

const menu = new Menu({
  start: () => startMatch(),
  resume() {
    sfx.unlock();
    requestLock();
  },
  quit: () => leaveMatch(false),
  change: applySettings,
});
applySettings(menu.settings);
const lobby = new Lobby((req) => startMatch(req));
lobby.setOnline(false);

function sendHello() {
  net.send({ t: "hello", name: menu.settings.name || "Player" });
}

matchHud.onChat = (text, team) => net.send({ t: "chat", text, team });
matchHud.onChatToggle = (open) => {
  input.blocked = open;
  if (open) input.releaseAll();
};
// Tab is the scoreboard, not focus navigation, while playing
addEventListener("keydown", (e) => {
  if (e.code === "Tab" && state === "playing") e.preventDefault();
});

function leaveRoom() {
  if (room) net.send({ t: "leave" });
  room = null;
  selfTeam = -1;
  remotes.selfTeam = markers.selfTeam = matchHud.selfTeam = -1;
  player.online = false;
  player.resetNetwork();
  remotes.clear();
  markers.clear();
  matchHud.setVisible(false);
  matchHud.info = null;
  document.body.classList.remove("online");
}

function showServerResults(sum: MatchSummary) {
  const mode = MODES[sum.mode];
  let title = sum.winnerName === "Draw" ? "Draw" : `${sum.winnerName} wins`;
  if (mode.teams && sum.winnerTeam !== null) title = sum.winnerTeam === selfTeam ? "Victory" : "Defeat";
  else if (!mode.teams && sum.winnerId === net.id) title = "Victory — you win!";
  if (mode.teams) title += ` · ${sum.teamScores[0]} – ${sum.teamScores[1]}`;
  if (document.pointerLockElement) document.exitPointerLock();
  matchHud.closeChat();
  state = "ended";
  net.send({ t: "pause", paused: true });
  menu.showResults(match, {
    title,
    nextIn: sum.nextIn,
    rows: sum.rows.map((r) => ({
      name: r.name + (r.bot ? " (bot)" : ""),
      kills: r.kills,
      deaths: r.deaths,
      score: r.score,
      team: r.team === -1 ? undefined : TEAM_NAMES[r.team],
      you: r.id === net.id,
    })),
  });
}

function applySettings(s: Settings) {
  sfx.setVolume(s.volume);
  weapons.setLoadout([s.primary, s.secondary]);
  hud.setLoadout(weapons.loadout);
}

function requestLock() {
  input.lock().catch(() => {
    // Chrome refuses pointer lock for about a second after Esc. Stay on the pause screen.
    if (state === "playing") pause();
    menu.setHint("Click Resume again to continue");
  });
}

function startMatch(req?: PlayRequest) {
  sfx.unlock();
  // "Play again" on the results screen while still in a room: stay for the next match
  if (!req && room) {
    state = "playing";
    menu.show(null);
    net.send({ t: "pause", paused: false });
    requestLock();
    return;
  }
  req ??= lobby.quickRequest();
  if (req.kind !== "practice" && !net.connected) {
    menu.setHint("Server offline: starting practice instead");
    req = { kind: "practice" };
  }
  match = newStats();
  weapons.reset();
  hud.setHealth(100);
  if (req.kind === "practice") {
    leaveRoom();
    timeLeft = menu.settings.matchMinutes ? menu.settings.matchMinutes * 60 : null;
    player.setPosition(...OFFLINE_SPAWN, 0);
  } else {
    timeLeft = null;
    sendHello();
    net.send({ t: "play", req });
  }
  state = "playing";
  menu.show(null);
  hud.setVisible(true);
  requestLock();
}

function pause() {
  state = "paused";
  matchHud.closeChat();
  matchHud.showBoard(false);
  if (room) net.send({ t: "pause", paused: true });
  menu.showPause(match, timeLeft);
}

/** End the match: show the results screen, or go straight back to the main menu. */
function leaveMatch(showResults: boolean) {
  state = showResults ? "ended" : "menu";
  if (!showResults) leaveRoom();
  if (document.pointerLockElement) document.exitPointerLock();
  hud.setVisible(false);
  if (showResults) menu.showResults(match);
  else menu.show("main");
}

function onLockChange(locked: boolean) {
  if (locked && (state === "playing" || state === "paused")) {
    if (state === "paused" && room) net.send({ t: "pause", paused: false });
    state = "playing";
    menu.show(null);
  } else if (!locked && state === "playing") {
    pause();
  }
}

// Dev-only handle for debugging in the console and automated tests.
if (import.meta.env.DEV)
  Object.assign(window, {
    __game: {
      player, weapons, input, net, camera, remotes, scene: world.scene, menu, matchHud, lobby,
      getState: () => ({ state, timeLeft, match, room, selfTeam }),
    },
  });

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
  const s = menu.settings;
  const baseFov = s.fov || BASE_FOV;
  const fov = THREE.MathUtils.lerp(baseFov, Math.min(def.adsFov, baseFov), weapons.ads);
  if (camera.fov !== fov) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  const sensMul =
    (halfTan(fov) / halfTan(baseFov)) * s.sensitivity * THREE.MathUtils.lerp(1, s.adsSensitivity, weapons.ads);

  if (state === "playing") {
    if (input.pressed("KeyP")) document.exitPointerLock(); // P pauses too (Esc is handled by the browser)
    if (room && !matchHud.chatOpen) {
      if (input.pressed("Enter")) matchHud.openChat(false);
      else if (input.pressed("KeyY")) matchHud.openChat(true);
    }
    matchHud.showBoard(!!room && input.key("Tab"));
    const noSprint = weapons.ads > 0.1 || input.button(0);
    player.update(dt, input, weapons.speedMultiplier, sensMul, noSprint);
    weapons.update(dt, input, player);
    viewmodel.update(dt, weapons, player);
    match.time += dt;
    if (timeLeft !== null && !room) {
      timeLeft -= dt;
      if (timeLeft <= 0) {
        timeLeft = 0;
        leaveMatch(true);
      }
    }
  } else if (state === "menu" || state === "ended") {
    // Slow look around the map behind the menu
    player.yaw += dt * 0.06;
    player.pitch = 0;
    player.syncCamera();
  }
  hud.setMatch(timeLeft, match.kills, match.deaths);
  matchHud.update();
  markers.update(dt);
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

  // Movement inputs to the server, batched at 30 Hz (each is one 60 Hz sim tick)
  sendTimer += dt;
  if (sendTimer >= SEND_INTERVAL) {
    sendTimer = 0;
    const inputs = player.takeInputs();
    if (room && inputs.length) net.send({ t: "input", inputs });
  }

  renderer.clear();
  renderer.render(world.scene, camera);
  if (state === "playing" || state === "paused") {
    renderer.clearDepth();
    renderer.render(viewmodel.scene, viewmodel.camera);
  }

  input.endFrame();
});
