import { MODES, MODE_ORDER, type ModeId, type PlayRequest, type Profile } from "@game/shared";

// Lobby controls inside the main menu card (#m-extra): game mode for Quick Play,
// create a room (private / bots), join by code, offline practice, and saved stats.

const STORAGE_KEY = "fps.lobby";

interface LobbyPrefs {
  mode: ModeId | "any";
  private: boolean;
  bots: boolean;
}

function load(): LobbyPrefs {
  const d: LobbyPrefs = { mode: "any", private: true, bots: true };
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<LobbyPrefs>;
    if (s.mode === "any" || (s.mode && MODE_ORDER.includes(s.mode))) d.mode = s.mode;
    if (typeof s.private === "boolean") d.private = s.private;
    if (typeof s.bots === "boolean") d.bots = s.bots;
  } catch {
    // keep defaults
  }
  return d;
}

export class Lobby {
  prefs = load();
  private root: HTMLElement;
  private playBtn: HTMLElement | null;

  constructor(private onPlay: (req: PlayRequest) => void) {
    this.root = document.querySelector<HTMLElement>("#m-extra")!;
    this.playBtn = document.querySelector<HTMLElement>('.main-card [data-action="play"]');
    const modes = [["any", "Any"], ...MODE_ORDER.map((m) => [m, MODES[m].short])]
      .map(([id, label]) => `<button data-lb-mode="${id}">${label}</button>`)
      .join("");
    this.root.className = "lobby";
    this.root.innerHTML = `
      <div class="field"><span>Mode</span><div class="seg" id="lb-mode">${modes}</div></div>
      <p class="lb-desc" id="lb-desc"></p>
      <div class="lb-create">
        <button class="btn" data-lb="create">Create room</button>
        <label><input type="checkbox" id="lb-private" /> Private</label>
        <label><input type="checkbox" id="lb-bots" /> Bots</label>
      </div>
      <div class="lb-join">
        <input id="lb-code" maxlength="5" placeholder="Room code" autocomplete="off" spellcheck="false" />
        <button class="btn" data-lb="join">Join</button>
      </div>
      <button class="btn ghost" data-lb="practice">Practice offline (shooting range)</button>
      <p class="lb-profile" id="lb-profile"></p>`;

    // Mode picker goes above the big Play button, which quick-joins that mode
    if (this.playBtn) this.playBtn.before(this.$("#lb-mode").parentElement!, this.$("#lb-desc"));

    const priv = this.$<HTMLInputElement>("#lb-private");
    const bots = this.$<HTMLInputElement>("#lb-bots");
    priv.checked = this.prefs.private;
    bots.checked = this.prefs.bots;
    priv.addEventListener("change", () => this.save({ private: priv.checked }));
    bots.addEventListener("change", () => this.save({ bots: bots.checked }));
    const code = this.$<HTMLInputElement>("#lb-code");
    code.addEventListener("input", () => (code.value = code.value.toUpperCase().replace(/[^A-Z0-9]/g, "")));
    code.addEventListener("keydown", (e) => {
      if (e.key === "Enter") this.join();
    });

    (this.root.closest<HTMLElement>(".card") ?? this.root).addEventListener("click", (e) => {
      const t = e.target as HTMLElement;
      const mode = t.closest<HTMLElement>("[data-lb-mode]")?.dataset.lbMode;
      if (mode) return this.save({ mode: mode as LobbyPrefs["mode"] });
      const action = t.closest<HTMLElement>("[data-lb]")?.dataset.lb;
      if (action === "create") {
        const m = this.prefs.mode === "any" ? "tdm" : this.prefs.mode;
        this.onPlay({ kind: "create", mode: m, private: this.prefs.private, bots: this.prefs.bots });
      } else if (action === "join") this.join();
      else if (action === "practice") this.onPlay({ kind: "practice" });
    });
    this.render();
  }

  /** What the big Play button does: quick-join the chosen mode. */
  quickRequest(): PlayRequest {
    return { kind: "quick", mode: this.prefs.mode === "any" ? undefined : this.prefs.mode };
  }

  setProfile(p: Profile) {
    const kd = p.deaths ? (p.kills / p.deaths).toFixed(2) : String(p.kills);
    this.$("#lb-profile").textContent = p.matches
      ? `${p.name}: ${p.kills} kills · K/D ${kd} · ${p.wins} wins in ${p.matches} matches`
      : "";
  }

  setOnline(online: boolean) {
    for (const el of this.root.querySelectorAll<HTMLButtonElement>('[data-lb="create"], [data-lb="join"]')) el.disabled = !online;
  }

  private join() {
    const code = this.$<HTMLInputElement>("#lb-code").value.trim();
    if (code.length < 5) return this.$<HTMLInputElement>("#lb-code").focus();
    this.onPlay({ kind: "join", code });
  }

  private save(p: Partial<LobbyPrefs>) {
    Object.assign(this.prefs, p);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.prefs));
    this.render();
  }

  private render() {
    for (const b of this.root.querySelectorAll<HTMLElement>("[data-lb-mode]"))
      b.classList.toggle("on", b.dataset.lbMode === this.prefs.mode);
    const m = this.prefs.mode;
    this.$("#lb-desc").textContent = m === "any" ? "Quick play drops you into the busiest public match." : MODES[m].description;
    if (this.playBtn) this.playBtn.textContent = m === "any" ? "Quick play" : `Quick play · ${MODES[m].short}`;
  }

  private $<T extends HTMLElement = HTMLElement>(sel: string) {
    return (this.root.querySelector<T>(sel) ?? document.querySelector<T>(sel))!;
  }
}
