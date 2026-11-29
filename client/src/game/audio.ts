import type { WeaponId } from "@game/shared";

// Procedural sound effects with Web Audio — no audio files needed yet.
// Replace with recorded samples later; keep the same method names.

interface ShotSound {
  lowpass: number; // brightness of the crack
  decay: number; // tail length (s)
  thump: number; // start pitch of the low body (Hz)
  gain: number;
}

const SHOTS: Record<WeaponId, ShotSound> = {
  rifle: { lowpass: 3800, decay: 0.13, thump: 130, gain: 0.55 },
  pistol: { lowpass: 5000, decay: 0.09, thump: 170, gain: 0.5 },
  sniper: { lowpass: 2400, decay: 0.5, thump: 85, gain: 0.85 },
  smg: { lowpass: 4600, decay: 0.08, thump: 150, gain: 0.45 },
  shotgun: { lowpass: 2000, decay: 0.32, thump: 70, gain: 0.9 },
};

export class Sfx {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private volume = 0.6;

  /** Master volume, 0..1. */
  setVolume(v: number) {
    this.volume = 0.75 * v;
    if (this.ctx) this.master.gain.value = this.volume;
  }

  /** Must be called from a user gesture (browsers block audio until then). */
  unlock() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, len);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    void this.ctx.resume();
  }

  /**
   * @param volume 0..1 (use for distance falloff on other players' shots)
   * @param pan -1 (left) .. 1 (right)
   */
  shot(weapon: WeaponId, volume = 1, pan = 0) {
    const ctx = this.ctx;
    if (!ctx || volume <= 0.01) return;
    const s = SHOTS[weapon];
    const t = ctx.currentTime;
    const out = this.output(volume * s.gain, pan);

    // Crack: filtered noise burst
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(s.lowpass, t);
    lp.frequency.exponentialRampToValueAtTime(400, t + s.decay);
    const env = ctx.createGain();
    env.gain.setValueAtTime(1, t);
    env.gain.exponentialRampToValueAtTime(0.001, t + s.decay);
    src.connect(lp).connect(env).connect(out);
    src.start(t, Math.random() * 0.5, s.decay + 0.05);

    // Body: falling sine thump
    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(s.thump, t);
    osc.frequency.exponentialRampToValueAtTime(35, t + s.decay * 0.8);
    const oenv = ctx.createGain();
    oenv.gain.setValueAtTime(0.9, t);
    oenv.gain.exponentialRampToValueAtTime(0.001, t + s.decay * 0.9);
    osc.connect(oenv).connect(out);
    osc.start(t);
    osc.stop(t + s.decay);
  }

  /** Mechanical click. `pitch` 0.5..2 varies it (mag out / mag in / bolt). */
  click(pitch = 1, volume = 0.35, delay = 0) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 2500 * pitch;
    bp.Q.value = 3;
    const env = ctx.createGain();
    env.gain.setValueAtTime(volume, t);
    env.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    src.connect(bp).connect(env).connect(this.master);
    src.start(t, Math.random() * 0.5, 0.06);
  }

  reload(reloadTime: number) {
    this.click(0.7, 0.4); // mag out
    this.click(1.1, 0.45, reloadTime * 0.65); // mag in
  }

  /** Confirms you hit someone. */
  hitmarker(headshot: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = headshot ? "triangle" : "square";
    osc.frequency.value = headshot ? 1900 : 1300;
    const env = ctx.createGain();
    env.gain.setValueAtTime(headshot ? 0.25 : 0.12, t);
    env.gain.exponentialRampToValueAtTime(0.001, t + (headshot ? 0.18 : 0.05));
    osc.connect(env).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.2);
  }

  /** You got a kill: two rising tones. */
  kill() {
    const ctx = this.ctx;
    if (!ctx) return;
    [880, 1320].forEach((freq, i) => {
      const t = ctx.currentTime + i * 0.07;
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.value = freq;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.22, t);
      env.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(env).connect(this.master);
      osc.start(t);
      osc.stop(t + 0.18);
    });
  }

  /** You got hit. */
  hurt() {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(90, t);
    osc.frequency.exponentialRampToValueAtTime(40, t + 0.15);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.5, t);
    env.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    osc.connect(env).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.2);
  }

  private output(volume: number, pan: number) {
    const ctx = this.ctx!;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    gain.connect(panner).connect(this.master);
    return gain;
  }
}
