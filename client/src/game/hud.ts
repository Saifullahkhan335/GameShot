import { PLAYER, WEAPONS, WEAPON_ORDER, type WeaponId } from "@game/shared";

// DOM HUD: crosshair, hit markers, ammo, health, reload bar, scope, kill feed.

const $ = <T extends HTMLElement = HTMLDivElement>(sel: string) => document.querySelector<T>(sel)!;

function restartAnimation(el: HTMLElement, cls: string) {
  el.classList.remove(cls);
  void el.offsetWidth; // reflow so the animation plays again
  el.classList.add(cls);
}

export class Hud {
  private crosshair = $("#crosshair");
  private hitmarker = $("#hitmarker");
  private damage = $("#damage");
  private scope = $("#scope");
  private reload = $("#reload");
  private health = $("#health");
  private healthValue = $("#health-value");
  private mag = $("#mag");
  private magSize = $("#mag-size");
  private slots = $("#slots");
  private killfeed = $("#killfeed");
  private status = $("#status");
  private lastWeapon: WeaponId | null = null;

  constructor() {
    this.slots.innerHTML = WEAPON_ORDER.map(
      (id, i) => `<span data-id="${id}"><b>${i + 1}</b>${WEAPONS[id].name}</span>`,
    ).join("");
  }

  update(state: {
    weapon: WeaponId;
    ammo: number;
    spreadPx: number;
    ads: number;
    reloadProgress: number | null;
  }) {
    const def = WEAPONS[state.weapon];
    if (state.weapon !== this.lastWeapon) {
      this.lastWeapon = state.weapon;
      for (const el of this.slots.children) el.classList.toggle("active", (el as HTMLElement).dataset.id === state.weapon);
      this.magSize.textContent = `/ ${def.magSize}`;
    }
    this.mag.textContent = String(state.ammo);
    this.mag.classList.toggle("low", state.ammo <= Math.ceil(def.magSize * 0.25));

    this.crosshair.style.setProperty("--gap", `${Math.max(3, state.spreadPx).toFixed(1)}px`);
    this.crosshair.classList.toggle("hidden", state.ads > 0.5);
    this.scope.classList.toggle("show", def.scoped && state.ads > 0.85);

    this.reload.classList.toggle("show", state.reloadProgress !== null);
    if (state.reloadProgress !== null) this.reload.style.setProperty("--p", state.reloadProgress.toFixed(3));
  }

  setHealth(hp: number) {
    this.healthValue.textContent = String(hp);
    this.health.classList.toggle("low", hp <= PLAYER.maxHealth * 0.3);
  }

  hit(headshot: boolean) {
    this.hitmarker.classList.toggle("head", headshot);
    restartAnimation(this.hitmarker, "show");
  }

  hurt() {
    restartAnimation(this.damage, "show");
  }

  setStatus(text: string) {
    this.status.textContent = text;
  }

  kill(
    k: { killer: string; victim: string; killerName: string; victimName: string; weapon: WeaponId; headshot: boolean },
    selfId: string | null,
  ) {
    const row = document.createElement("div");
    const name = (id: string, label: string) => {
      if (id === selfId) return `<span class="you">You</span>`;
      const span = document.createElement("span");
      span.className = id.startsWith("bot-") ? "bot" : "";
      span.textContent = label; // names are server-provided; never inject as HTML
      return span.outerHTML;
    };
    const tag = k.headshot ? ` <span class="head">HEADSHOT</span>` : "";
    row.innerHTML = `${name(k.killer, k.killerName)} [${WEAPONS[k.weapon].name}] ${name(k.victim, k.victimName)}${tag}`;
    this.killfeed.prepend(row);
    while (this.killfeed.children.length > 5) this.killfeed.lastElementChild!.remove();
    setTimeout(() => row.remove(), 6000);
  }
}
