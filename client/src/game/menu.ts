import { WEAPONS, type WeaponDef, type WeaponId } from "@game/shared";

// Menu screens drawn over the game: main menu, loadout, settings, pause and match results.
// Menu only handles the UI and saved settings; main.ts owns the game state and calls in here.

export const PRIMARIES: WeaponId[] = ["rifle", "smg", "shotgun", "sniper"];
export const SECONDARIES: WeaponId[] = ["pistol"];
/** Match lengths offered, in minutes (0 = no time limit). */
export const MATCH_LENGTHS = [3, 5, 10, 0];

export interface Settings {
  name: string;
  primary: WeaponId;
  secondary: WeaponId;
  matchMinutes: number;
  /** Mouse sensitivity multiplier (1 = default). */
  sensitivity: number;
  /** Master volume 0..1. */
  volume: number;
  /** Field of view in degrees (hip). */
  fov: number;
  /** Extra sensitivity multiplier while aiming down sights (1 = same feel as hip). */
  adsSensitivity: number;
}

export interface MatchStats {
  kills: number;
  deaths: number;
  headshots: number;
  shots: number;
  hits: number;
  /** Seconds played. */
  time: number;
}

/** Optional extras for the results screen (e.g. from a server match end). */
export interface ResultsExtra {
  /** Heading, e.g. "Blue team wins". */
  title?: string;
  /** Scoreboard rows, best first. */
  rows?: { name: string; kills: number; deaths: number; score: number; team?: string; you?: boolean }[];
  /** Seconds until the next match starts (counts down on screen). */
  nextIn?: number;
}

export interface MenuCallbacks {
  /** Play / Play again pressed (a user gesture, so pointer lock and audio may start). */
  start(): void;
  resume(): void;
  /** Leave the match and go back to the main menu. */
  quit(): void;
  /** Settings or loadout changed. */
  change(settings: Settings): void;
}

type Screen = "main" | "loadout" | "settings" | "pause" | "results";

const STORAGE_KEY = "fps.settings";
const DEFAULTS: Settings = {
  name: "",
  primary: "rifle",
  secondary: "pistol",
  matchMinutes: 5,
  sensitivity: 1,
  volume: 0.8,
  fov: 75,
  adsSensitivity: 1,
};

const BLURBS: Record<WeaponId, string> = {
  rifle: "All-rounder. Full auto and steady at range.",
  smg: "Fastest fire rate and quick to move with. Loses damage at range.",
  shotgun: "Deletes anyone up close. Useless far away.",
  sniper: "One shot to the head. Scope with right click.",
  pistol: "Quick sidearm for when the mag runs dry.",
};

const ESC = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function formatTime(sec: number) {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// Stat bars, each 0..1 relative to the best weapon in that stat.
function stats(def: WeaponDef) {
  const all = Object.values(WEAPONS);
  const dmg = (d: WeaponDef) => d.damage * d.pellets;
  const rate = (d: WeaponDef) => 1 / d.fireInterval;
  const reach = (d: WeaponDef) => (d.falloff ? d.falloff.end : Math.min(d.range, 150));
  const control = (d: WeaponDef) => 1 / (d.recoilPitch + d.hipSpread);
  const rel = (f: (d: WeaponDef) => number) => f(def) / Math.max(...all.map(f));
  return [
    ["Damage", rel(dmg)],
    ["Fire rate", rel(rate)],
    ["Range", rel(reach)],
    ["Control", rel(control)],
  ] as const;
}

function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<Settings>;
    const s = { ...DEFAULTS, ...saved };
    if (!PRIMARIES.includes(s.primary)) s.primary = DEFAULTS.primary;
    if (!SECONDARIES.includes(s.secondary)) s.secondary = DEFAULTS.secondary;
    if (!MATCH_LENGTHS.includes(s.matchMinutes)) s.matchMinutes = DEFAULTS.matchMinutes;
    s.sensitivity = Math.min(3, Math.max(0.2, Number(s.sensitivity) || 1));
    s.volume = Math.min(1, Math.max(0, Number(s.volume)));
    s.fov = Math.min(110, Math.max(60, Math.round(Number(s.fov) || 75)));
    s.adsSensitivity = Math.min(2, Math.max(0.3, Number(s.adsSensitivity) || 1));
    s.name = String(s.name ?? "").slice(0, 16);
    return s;
  } catch {
    return { ...DEFAULTS };
  }
}

export class Menu {
  settings = loadSettings();
  private root: HTMLElement;
  private screen: Screen | null = "main";
  /** Where Back goes from the loadout/settings screens. */
  private returnTo: Screen = "main";
  private hintTimer = 0;
  private nextTimer = 0;

  constructor(private cb: MenuCallbacks) {
    this.root = document.querySelector<HTMLElement>("#menu")!;
    this.root.innerHTML = this.template();
    this.bind();
    this.renderLoadout();
    this.renderSettings();
    this.show("main");
  }

  get visible() {
    return this.screen !== null;
  }

  /** Show a screen, or hide the menu with null. */
  show(screen: Screen | null) {
    this.screen = screen;
    this.root.classList.toggle("hidden", screen === null);
    this.root.dataset.screen = screen ?? "";
    for (const el of this.root.querySelectorAll<HTMLElement>(".screen"))
      el.classList.toggle("active", el.dataset.screen === screen);
    this.setHint("");
    if (screen === "main") this.$<HTMLInputElement>("#m-name").value = this.settings.name;
    // Keep the primary action reachable from the keyboard
    this.root.querySelector<HTMLElement>(`.screen.active [data-autofocus]`)?.focus({ preventScroll: true });
  }

  showPause(stats: MatchStats, timeLeft: number | null) {
    this.$("#p-stats").innerHTML =
      `<span><b>${stats.kills}</b> kills</span><span><b>${stats.deaths}</b> deaths</span>` +
      `<span><b>${timeLeft === null ? "∞" : formatTime(timeLeft)}</b> left</span>`;
    this.show("pause");
  }

  showResults(stats: MatchStats, extra: ResultsExtra = {}) {
    const kd = stats.deaths ? (stats.kills / stats.deaths).toFixed(2) : stats.kills.toFixed(2);
    const acc = stats.shots ? Math.round((stats.hits / stats.shots) * 100) : 0;
    const cells: [string, string][] = [
      ["Kills", String(stats.kills)],
      ["Deaths", String(stats.deaths)],
      ["K/D", kd],
      ["Headshots", String(stats.headshots)],
      ["Accuracy", `${acc}%`],
      ["Time", formatTime(stats.time)],
    ];
    this.$("#r-stats").innerHTML = cells.map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`).join("");
    this.$("#r-title").textContent = extra.title ?? (stats.kills > stats.deaths ? "Well played" : "Match over");
    const rows = extra.rows ?? [];
    this.$("#r-board").innerHTML = rows.length
      ? `<tr><th>#</th><th>Player</th><th>K</th><th>D</th><th>Score</th></tr>` +
        rows
          .map(
            (r, i) =>
              `<tr class="${r.you ? "you" : ""}" ${r.team ? `data-team="${ESC(r.team)}"` : ""}><td>${i + 1}</td>` +
              `<td>${ESC(r.name)}</td><td>${r.kills}</td><td>${r.deaths}</td><td>${r.score}</td></tr>`,
          )
          .join("")
      : "";
    clearInterval(this.nextTimer);
    const next = this.$("#r-next");
    next.textContent = "";
    if (extra.nextIn !== undefined) {
      const until = performance.now() + extra.nextIn * 1000;
      const tick = () => {
        const left = (until - performance.now()) / 1000;
        next.textContent = left > 0 ? `Next match in ${Math.ceil(left)} s` : "Starting…";
        if (left <= 0) clearInterval(this.nextTimer);
      };
      tick();
      this.nextTimer = window.setInterval(tick, 250);
    }
    this.show("results");
  }

  /** A short message under the buttons of the current screen (e.g. "Click again to resume"). */
  setHint(text: string) {
    clearTimeout(this.hintTimer);
    for (const el of this.root.querySelectorAll<HTMLElement>(".hint")) el.textContent = text;
    if (text) this.hintTimer = window.setTimeout(() => this.setHint(""), 3000);
  }

  setStatus(text: string) {
    this.$("#m-status").textContent = text;
  }

  // --- internals -----------------------------------------------------------

  private $<T extends HTMLElement = HTMLElement>(sel: string) {
    return this.root.querySelector<T>(sel)!;
  }

  private save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    this.cb.change(this.settings);
  }

  private open(screen: "loadout" | "settings") {
    this.returnTo = this.screen === "pause" ? "pause" : "main";
    this.show(screen);
  }

  private bind() {
    this.root.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-action]");
      if (!btn) return;
      const action = btn.dataset.action!;
      if (action === "play") {
        this.settings.name = this.$<HTMLInputElement>("#m-name").value.trim().slice(0, 16);
        this.save();
        this.cb.start();
      } else if (action === "resume") this.cb.resume();
      else if (action === "quit") this.cb.quit();
      else if (action === "loadout" || action === "settings") this.open(action);
      else if (action === "back") this.show(this.returnTo);
      else if (action === "main") this.show("main");
      else if (action === "length") {
        this.settings.matchMinutes = Number(btn.dataset.value);
        this.save();
        this.renderLengths();
      } else if (action === "weapon") {
        const id = btn.dataset.id as WeaponId;
        if (PRIMARIES.includes(id)) this.settings.primary = id;
        else this.settings.secondary = id;
        this.save();
        this.renderLoadout();
      }
    });

    this.$<HTMLInputElement>("#m-name").addEventListener("change", (e) => {
      this.settings.name = (e.target as HTMLInputElement).value.trim().slice(0, 16);
      this.save();
    });
    // Enter in the name box starts the game
    this.$<HTMLInputElement>("#m-name").addEventListener("keydown", (e) => {
      if (e.key === "Enter") this.$<HTMLButtonElement>('[data-action="play"]').click();
    });

    const slider = (sel: string, apply: (v: number) => void) => {
      const el = this.$<HTMLInputElement>(sel);
      el.addEventListener("input", () => {
        apply(Number(el.value));
        this.renderSettings();
        this.save();
      });
    };
    slider("#s-sens", (v) => (this.settings.sensitivity = v));
    slider("#s-ads", (v) => (this.settings.adsSensitivity = v));
    slider("#s-fov", (v) => (this.settings.fov = v));
    slider("#s-vol", (v) => (this.settings.volume = v / 100));

    // Esc / Backspace on a sub-screen goes back (the pointer is free in menus, so this never fights the game)
    addEventListener("keydown", (e) => {
      if (this.screen !== "loadout" && this.screen !== "settings") return;
      if (e.key === "Escape" || (e.key === "Backspace" && !(e.target instanceof HTMLInputElement))) {
        e.preventDefault();
        this.show(this.returnTo);
      }
    });
  }

  private renderLengths() {
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-action="length"]'))
      b.classList.toggle("on", Number(b.dataset.value) === this.settings.matchMinutes);
  }

  private renderLoadout() {
    const card = (id: WeaponId) => {
      const def = WEAPONS[id];
      const selected = id === this.settings.primary || id === this.settings.secondary;
      const bars = stats(def)
        .map(([k, v]) => `<li><span>${k}</span><i style="--v:${v.toFixed(3)}"></i></li>`)
        .join("");
      return `<button class="weapon${selected ? " on" : ""}" data-action="weapon" data-id="${id}" aria-pressed="${selected}">
        <div class="w-head"><b>${ESC(def.name)}</b><span>${def.magSize} rds${def.auto ? " · auto" : ""}</span></div>
        <p>${BLURBS[id]}</p><ul>${bars}</ul></button>`;
    };
    this.$("#l-primary").innerHTML = PRIMARIES.map(card).join("");
    this.$("#l-secondary").innerHTML = SECONDARIES.map(card).join("");
    const summary = `${ESC(WEAPONS[this.settings.primary].name)} + ${ESC(WEAPONS[this.settings.secondary].name)}`;
    for (const el of this.root.querySelectorAll<HTMLElement>(".loadout-summary")) el.innerHTML = summary;
    this.renderLengths();
  }

  private renderSettings() {
    const { sensitivity, volume, fov, adsSensitivity } = this.settings;
    this.$<HTMLInputElement>("#s-sens").value = String(sensitivity);
    this.$<HTMLInputElement>("#s-ads").value = String(adsSensitivity);
    this.$<HTMLInputElement>("#s-fov").value = String(fov);
    this.$("#s-ads-v").textContent = `${adsSensitivity.toFixed(2)}×`;
    this.$("#s-fov-v").textContent = `${fov}°`;
    this.$<HTMLInputElement>("#s-vol").value = String(Math.round(volume * 100));
    this.$("#s-sens-v").textContent = `${sensitivity.toFixed(2)}×`;
    this.$("#s-vol-v").textContent = `${Math.round(volume * 100)}%`;
  }

  private template() {
    const lengths = MATCH_LENGTHS.map(
      (m) => `<button data-action="length" data-value="${m}">${m ? `${m} min` : "No limit"}</button>`,
    ).join("");
    const controls = [
      ["WASD", "Move"],
      ["Space", "Jump"],
      ["Shift / C", "Crouch · slide while sprinting"],
      ["Mouse", "Aim"],
      ["Left click", "Shoot"],
      ["Right click", "Aim down sights"],
      ["R", "Reload"],
      ["1 / 2 · Wheel · Q", "Switch weapon"],
      ["Esc / P", "Pause"],
      ["Tab", "Scoreboard"],
      ["Enter / Y", "Chat / team chat"],
    ]
      .map(([k, v]) => `<li><kbd>${k}</kbd><span>${v}</span></li>`)
      .join("");

    return `
      <section class="screen" data-screen="main">
        <div class="card main-card">
          <h1>Browser <em>FPS</em></h1>
          <p class="sub">Fast arena shooter. Drop in, frag bots, beat the clock.</p>
          <label class="field"><span>Callsign</span>
            <input id="m-name" maxlength="16" placeholder="Player" autocomplete="off" spellcheck="false" /></label>
          <div class="field"><span>Practice match length</span><div class="seg">${lengths}</div></div>
          <button class="btn primary" data-action="play" data-autofocus>Play</button>
          <div id="m-extra"></div>
          <div class="row">
            <button class="btn" data-action="loadout">Loadout <small class="loadout-summary"></small></button>
            <button class="btn" data-action="settings">Settings</button>
          </div>
          <p class="hint"></p>
          <p class="status" id="m-status">connecting…</p>
        </div>
        <div class="card controls"><h3>Controls</h3><ul>${controls}</ul></div>
      </section>

      <section class="screen" data-screen="loadout">
        <div class="card wide">
          <div class="title-row"><h2>Loadout</h2><button class="btn ghost" data-action="back">Back</button></div>
          <h3>Primary</h3><div class="weapons" id="l-primary"></div>
          <h3>Secondary</h3><div class="weapons" id="l-secondary"></div>
          <p class="note">Changes apply as soon as you go back into the game.</p>
        </div>
      </section>

      <section class="screen" data-screen="settings">
        <div class="card">
          <div class="title-row"><h2>Settings</h2><button class="btn ghost" data-action="back">Back</button></div>
          <label class="field slider"><span>Mouse sensitivity <b id="s-sens-v"></b></span>
            <input id="s-sens" type="range" min="0.2" max="3" step="0.05" /></label>
          <label class="field slider"><span>Aim-down-sights sensitivity <b id="s-ads-v"></b></span>
            <input id="s-ads" type="range" min="0.3" max="2" step="0.05" /></label>
          <label class="field slider"><span>Field of view <b id="s-fov-v"></b></span>
            <input id="s-fov" type="range" min="60" max="110" step="1" /></label>
          <label class="field slider"><span>Volume <b id="s-vol-v"></b></span>
            <input id="s-vol" type="range" min="0" max="100" step="1" /></label>
        </div>
      </section>

      <section class="screen" data-screen="pause">
        <div class="card">
          <h2>Paused</h2>
          <div class="pause-stats" id="p-stats"></div>
          <button class="btn primary" data-action="resume" data-autofocus>Resume</button>
          <button class="btn" data-action="loadout">Loadout <small class="loadout-summary"></small></button>
          <button class="btn" data-action="settings">Settings</button>
          <button class="btn danger" data-action="quit">Quit to main menu</button>
          <p class="hint"></p>
        </div>
      </section>

      <section class="screen" data-screen="results">
        <div class="card">
          <h2 id="r-title">Match over</h2>
          <div class="results" id="r-stats"></div>
          <table class="board" id="r-board"></table>
          <p class="next" id="r-next"></p>
          <button class="btn primary" data-action="play" data-autofocus>Play again</button>
          <div class="row">
            <button class="btn" data-action="loadout">Loadout <small class="loadout-summary"></small></button>
            <button class="btn" data-action="main">Main menu</button>
          </div>
          <p class="hint"></p>
        </div>
      </section>`;
  }
}
