import * as THREE from "three";
import {
  DOM,
  MODES,
  TEAM_NAMES,
  type MatchInfo,
  type ScoreRow,
  type ServerMessage,
  type Team,
} from "@game/shared";
import "../match.css";

// In-match UI for online play: the objective bar (timer, scores, flags), the Tab
// scoreboard, chat (Enter = everyone, Y = team), centre notices, and 3D markers for
// Domination flags and Kill Confirmed tags. Builds its own DOM inside #hud.

type ChatMsg = Extract<ServerMessage, { t: "chat" }>;

const el = (tag: string, cls = "", parent?: HTMLElement) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  parent?.appendChild(e);
  return e;
};
const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const teamClass = (t: Team) => (t === 0 ? "blue" : t === 1 ? "red" : "");

export class MatchHud {
  private root: HTMLElement;
  private bar: HTMLElement;
  private code: HTMLElement;
  private board: HTMLElement;
  private chatLog: HTMLElement;
  private chatForm: HTMLFormElement;
  private chatInput: HTMLInputElement;
  private chatMode: HTMLElement;
  private notice: HTMLElement;
  private noticeTimer = 0;

  info: MatchInfo | null = null;
  rows: ScoreRow[] = [];
  selfId: string | null = null;
  selfTeam: Team = -1;
  chatOpen = false;
  private teamChat = false;
  /** Called with the text when the player sends a chat line. */
  onChat?: (text: string, team: boolean) => void;
  /** Chat opened/closed (the game stops reading keys while it's open). */
  onChatToggle?: (open: boolean) => void;
  private local = { timeLeft: 0, at: 0 };

  constructor(hud: HTMLElement) {
    this.root = el("div", "match", hud);
    this.bar = el("div", "match-bar", this.root);
    this.code = el("div", "match-code", this.root);
    this.board = el("div", "scoreboard", this.root);
    this.notice = el("div", "match-notice", this.root);
    const chat = el("div", "chat", this.root);
    this.chatLog = el("div", "chat-log", chat);
    this.chatForm = el("form", "chat-form", chat) as HTMLFormElement;
    this.chatMode = el("span", "chat-mode", this.chatForm);
    this.chatInput = el("input", "", this.chatForm) as HTMLInputElement;
    this.chatInput.maxLength = 140;
    this.chatInput.autocomplete = "off";
    this.chatInput.placeholder = "Say something…  (Enter to send, Esc to cancel)";
    this.chatForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const text = this.chatInput.value.trim();
      if (text) this.onChat?.(text, this.teamChat);
      this.closeChat();
    });
    this.chatInput.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.code === "Escape") this.closeChat();
    });
    this.setVisible(false);
  }

  setVisible(v: boolean) {
    this.root.classList.toggle("hidden", !v);
    if (!v) {
      this.closeChat();
      this.showBoard(false);
    }
  }

  // --- Chat ----------------------------------------------------------------

  openChat(team: boolean) {
    if (this.chatOpen) return;
    this.teamChat = team && this.info !== null && MODES[this.info.mode].teams;
    this.chatOpen = true;
    this.chatMode.textContent = this.teamChat ? "[Team]" : "[All]";
    this.chatMode.className = `chat-mode ${this.teamChat ? teamClass(this.selfTeam) : ""}`;
    this.root.classList.add("chatting");
    this.chatInput.value = "";
    // Focus after this key event so the opening key isn't typed
    setTimeout(() => this.chatInput.focus(), 0);
    this.onChatToggle?.(true);
  }

  closeChat() {
    if (!this.chatOpen) return;
    this.chatOpen = false;
    this.root.classList.remove("chatting");
    this.chatInput.blur();
    this.onChatToggle?.(false);
  }

  chat(msg: ChatMsg) {
    const line = el("div", msg.id ? "" : "system", this.chatLog);
    if (msg.id) {
      const who = el("span", `who ${teamClass(msg.team)}`, line);
      who.textContent = `${msg.teamOnly ? "[Team] " : ""}${msg.id === this.selfId ? "You" : msg.name}: `;
    }
    el("span", "", line).textContent = msg.text; // textContent: never inject player text as HTML
    while (this.chatLog.children.length > 8) this.chatLog.firstElementChild!.remove();
    setTimeout(() => line.classList.add("old"), 9000);
  }

  // --- Notices -------------------------------------------------------------

  event(text: string, tone: "good" | "bad" | "info" = "info") {
    this.notice.textContent = text;
    this.notice.className = `match-notice show ${tone}`;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => this.notice.classList.remove("show"), 1800);
  }

  // --- State ---------------------------------------------------------------

  setInfo(info: MatchInfo) {
    const first = !this.info || this.info.code !== info.code;
    this.info = info;
    this.local = { timeLeft: info.timeLeft, at: performance.now() };
    if (first) {
      this.code.textContent = `${MODES[info.mode].name} · Room ${info.code}${info.private ? " · private" : ""}`;
    }
  }

  setRows(rows: ScoreRow[]) {
    this.rows = rows;
    if (this.board.classList.contains("show")) this.renderBoard();
  }

  showBoard(show: boolean) {
    const was = this.board.classList.contains("show");
    this.board.classList.toggle("show", show);
    if (show && !was) this.renderBoard();
  }

  /** Per-frame: timer countdown between snapshots and the top bar. */
  update() {
    const info = this.info;
    if (!info) return;
    const left = Math.max(0, this.local.timeLeft - (performance.now() - this.local.at) / 1000);
    const mode = MODES[info.mode];
    const time = info.phase === "ended" ? `Next match ${Math.ceil(left)}` : fmtTime(left);

    let html = "";
    if (mode.teams) {
      const [b, r] = info.teamScores;
      const mine = (t: Team) => (t === this.selfTeam ? " mine" : "");
      html =
        `<span class="score blue${mine(0)}">${b}</span>` +
        `<span class="mid"><b>${time}</b><small>${mode.short} · to ${mode.scoreLimit}</small></span>` +
        `<span class="score red${mine(1)}">${r}</span>`;
    } else {
      const me = this.rows.find((r) => r.id === this.selfId);
      const leader = this.rows.reduce<ScoreRow | null>((a, r) => (!a || r.kills > a.kills ? r : a), null);
      html =
        `<span class="score mine">${me?.kills ?? 0}</span>` +
        `<span class="mid"><b>${time}</b><small>FFA · to ${mode.scoreLimit}</small></span>` +
        `<span class="score">${leader && leader.id !== this.selfId ? leader.kills : this.secondBest()}</span>`;
    }
    if (info.points?.length) {
      html += `<div class="flags">${info.points
        .map((p) => {
          const fill = Math.abs(p.progress) * 100;
          const side = p.progress < 0 ? "blue" : "red";
          return `<span class="flag ${teamClass(p.owner)}${p.contested ? " contested" : ""}" style="--fill:${fill}%" data-side="${side}">${p.id}</span>`;
        })
        .join("")}</div>`;
    }
    if (html !== this.bar.dataset.html) {
      this.bar.dataset.html = html;
      this.bar.innerHTML = html;
    }
  }

  private secondBest() {
    const others = this.rows.filter((r) => r.id !== this.selfId);
    return others.reduce((m, r) => Math.max(m, r.kills), 0);
  }

  private renderBoard() {
    const info = this.info;
    const mode = info ? MODES[info.mode] : null;
    const objLabel = info?.mode === "kc" ? "Tags" : info?.mode === "dom" ? "Caps" : "";
    const table = (rows: ScoreRow[], title: string, cls: string) => {
      const wrap = el("div", `board-team ${cls}`);
      el("h3", "", wrap).textContent = title;
      const t = el("table", "", wrap);
      t.innerHTML = `<tr><th></th><th>Name</th><th>Score</th><th>K</th><th>D</th>${objLabel ? `<th>${objLabel}</th>` : ""}<th>Ping</th></tr>`;
      rows.forEach((r, i) => {
        const tr = el("tr", r.id === this.selfId ? "me" : "", t);
        const cells = [String(i + 1), r.name + (r.bot ? " 🤖" : ""), String(r.score), String(r.kills), String(r.deaths)];
        if (objLabel) cells.push(String(r.objective));
        cells.push(r.bot ? "–" : String(r.ping));
        for (const c of cells) el("td", "", tr).textContent = c;
      });
      return wrap;
    };
    this.board.replaceChildren();
    const head = el("div", "board-head", this.board);
    head.textContent = info ? `${mode!.name} · Room ${info.code}` : "Scoreboard";
    if (mode?.teams) {
      for (const team of [0, 1] as const) {
        const rows = this.rows.filter((r) => r.team === team);
        const score = info!.teamScores[team];
        this.board.appendChild(table(rows, `${TEAM_NAMES[team]} — ${score}`, teamClass(team)));
      }
    } else {
      this.board.appendChild(table(this.rows, "Players", ""));
    }
  }
}

/** 3D markers: Domination flags (ring + beam + letter) and Kill Confirmed tags. */
export class ObjectiveMarkers {
  private group = new THREE.Group();
  private flags = new Map<string, { ring: THREE.Mesh; beam: THREE.Mesh; label: THREE.Sprite }>();
  private tags = new Map<string, THREE.Mesh>();
  private tagGeo = new THREE.OctahedronGeometry(0.28, 0);
  private t = 0;
  selfTeam: Team = -1;

  constructor(scene: THREE.Scene) {
    this.group.name = "objectives";
    scene.add(this.group);
  }

  clear() {
    for (const f of this.flags.values()) this.group.remove(f.ring, f.beam, f.label);
    for (const m of this.tags.values()) this.group.remove(m);
    this.flags.clear();
    this.tags.clear();
  }

  private colorFor(team: Team) {
    if (team === -1) return new THREE.Color(0xf2f2f2);
    // Relative colours: yours are blue, theirs are red
    return new THREE.Color(team === this.selfTeam ? 0x3fb6e8 : 0xe2483d);
  }

  apply(info: MatchInfo) {
    // Flags
    const seen = new Set<string>();
    for (const p of info.points ?? []) {
      seen.add(p.id);
      let f = this.flags.get(p.id);
      if (!f) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(DOM.radius - 0.25, DOM.radius, 48),
          new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }),
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(p.pos[0], p.pos[1] + 0.03, p.pos[2]);
        const beam = new THREE.Mesh(
          new THREE.CylinderGeometry(0.25, 0.25, 30, 12, 1, true),
          new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.25, depthWrite: false }),
        );
        beam.position.set(p.pos[0], p.pos[1] + 15, p.pos[2]);
        const label = letterSprite(p.id);
        label.position.set(p.pos[0], p.pos[1] + 3.2, p.pos[2]);
        for (const o of [ring, beam, label]) o.raycast = () => {};
        this.group.add(ring, beam, label);
        f = { ring, beam, label };
        this.flags.set(p.id, f);
      }
      const c = this.colorFor(p.owner);
      (f.ring.material as THREE.MeshBasicMaterial).color.copy(c);
      (f.beam.material as THREE.MeshBasicMaterial).color.copy(c);
      f.label.material.color.copy(c);
    }
    for (const [id, f] of this.flags) {
      if (seen.has(id)) continue;
      this.group.remove(f.ring, f.beam, f.label);
      this.flags.delete(id);
    }

    // Tags
    const tagSeen = new Set<string>();
    for (const tag of info.tags ?? []) {
      tagSeen.add(tag.id);
      if (this.tags.has(tag.id)) continue;
      const mesh = new THREE.Mesh(
        this.tagGeo,
        new THREE.MeshStandardMaterial({ color: this.colorFor(tag.team), emissive: this.colorFor(tag.team), emissiveIntensity: 0.6 }),
      );
      mesh.position.set(tag.pos[0], tag.pos[1] + 0.9, tag.pos[2]);
      mesh.raycast = () => {};
      mesh.userData.baseY = mesh.position.y;
      this.group.add(mesh);
      this.tags.set(tag.id, mesh);
    }
    for (const [id, m] of this.tags) {
      if (tagSeen.has(id)) continue;
      this.group.remove(m);
      (m.material as THREE.Material).dispose();
      this.tags.delete(id);
    }
  }

  update(dt: number) {
    this.t += dt;
    for (const m of this.tags.values()) {
      m.rotation.y += dt * 2.5;
      m.position.y = m.userData.baseY + Math.sin(this.t * 3) * 0.12;
    }
    for (const f of this.flags.values()) f.label.position.y = f.ring.position.y + 3.2 + Math.sin(this.t * 2) * 0.1;
  }
}

function letterSprite(letter: string) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "rgba(0,0,0,0.45)";
  g.beginPath();
  g.arc(64, 64, 56, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = 8;
  g.strokeStyle = "#fff";
  g.stroke();
  g.fillStyle = "#fff";
  g.font = "bold 72px system-ui, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(letter, 64, 68);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sprite.scale.set(1.4, 1.4, 1);
  sprite.renderOrder = 10;
  return sprite;
}

