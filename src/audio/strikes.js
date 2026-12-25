// The sound of being attacked, and of having been.
//
//   const sfx = new StrikeAudio(engine);
//   sfx.play('swell', { pan, seconds });   // one-shots, from encounter.js
//   sfx.frame(dt, { dread, heart, hull, power, buoy });
//
// The structure is contrast. The hush takes the score and most of the ship away
// for three seconds, which is the loudest thing in this file and is made of
// nothing; the swell comes up from under hearing with its partials a semitone
// apart; and the lunge is allowed to be loud because the rest of the game is not.
//
// Everything routes through the engine's own buses and ducks, so the options
// screen and the limiter both apply. Nothing here throws without a context.

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export class StrikeAudio {
  constructor(engine) {
    this.e = engine;
    this._beat = 0; this._alarm = 0; this._buoy = 0; this._spark = 0;
    this.played = [];
  }

  get ok() { return !!(this.e && this.e.started && this.e.ctx && this.e.enabled); }

  /** Soft clipper, so a stack of saws becomes a throat rather than an organ. */
  _drive(amount = 6) {
    const k = `_ws${amount}`;
    if (this[k]) return this[k];
    const n = 1024, c = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(x * amount) / Math.tanh(amount); }
    return (this[k] = c);
  }

  /**
   * A body of sound: detuned oscillators and noise through one driven, swept
   * filter with its own envelope. `env` is [seconds, level] points.
   */
  _throat({ freqs, to = 1, type = 'sawtooth', noise = 0.3, env, cut, cutTo, q = 1.2, drive = 6, pan = 0, panTo = pan, gain = 0.5, rough = 0, bus = 'sfx' }) {
    if (!this.ok) return;
    const ctx = this.e.ctx, t = ctx.currentTime + 0.01, T = env[env.length - 1][0];
    const mix = ctx.createGain(); mix.gain.value = 1 / Math.max(1, freqs.length * 0.6);
    const stop = [];
    freqs.forEach((f, i) => {
      const o = ctx.createOscillator(); o.type = type; o.detune.value = (i - freqs.length / 2) * 9;
      o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(Math.max(8, f * to), t + T);
      if (rough) {
        const m = ctx.createOscillator(), g = ctx.createGain();
        m.frequency.value = 17 + i * 6.3; g.gain.value = f * rough; m.connect(g); g.connect(o.frequency); m.start(t); stop.push(m);
      }
      o.connect(mix); o.start(t); stop.push(o);
    });
    if (noise > 0) {
      const s = ctx.createBufferSource(); s.buffer = this.e.noiseBuffer(); s.loop = true;
      const g = ctx.createGain(); g.gain.value = noise * freqs.length; s.connect(g); g.connect(mix); s.start(t); stop.push(s);
    }
    const ws = ctx.createWaveShaper(); ws.curve = this._drive(drive);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = q;
    lp.frequency.setValueAtTime(cut, t); lp.frequency.exponentialRampToValueAtTime(Math.max(30, cutTo || cut), t + T);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    for (const [s, l] of env) g.gain.exponentialRampToValueAtTime(Math.max(0.0001, l * gain), t + Math.max(s, 0.001));
    const p = ctx.createStereoPanner(); p.pan.setValueAtTime(pan, t); p.pan.linearRampToValueAtTime(panTo, t + T);
    mix.connect(ws); ws.connect(lp); lp.connect(g); g.connect(p); p.connect(this.e.buses[bus]);
    for (const s of stop) s.stop(t + T + 0.05);
  }

  play(kind, o = {}) {
    this.played.push(kind); if (this.played.length > 64) this.played.shift();
    if (!this.ok) return;
    const e = this.e, pan = o.pan || 0, k = clamp01(o.near ?? 1), t = e.time;
    switch (kind) {
      case 'hush':
        e.setDuck('music', 'hush', 0.94, { attack: 0.5, release: 0.12 });
        e.setDuck('sfx', 'hush', 0.60, { attack: 0.7, release: 0.10 });
        break;

      case 'swell': {
        const T = o.seconds || 1.7;
        e.setDuck('music', 'hush', 0); e.setDuck('sfx', 'hush', 0);
        this._throat({ freqs: [27, 28.6, 41, 43.4], to: 1.9, noise: 0.5, cut: 70, cutTo: 520, q: 3, env: [[T * 0.6, 0.18], [T, 0.9], [T + 0.25, 0.0001]], pan: pan * 0.7, gain: 0.55 * k + 0.2, rough: 0.05 });
        this._throat({ freqs: [311, 329.6, 466], to: 1.35, type: 'sine', noise: 0, cut: 900, cutTo: 2600, drive: 2, env: [[T * 0.7, 0.05], [T, 0.32], [T + 0.12, 0.0001]], pan, gain: 0.35 });
        break;
      }

      case 'lunge':
        e.duck('music', 0.25, 2.2, 1.6);
        this._throat({ freqs: [58, 61.5, 87, 116.5, 123], to: 0.55, noise: 0.9, cut: 2600, cutTo: 160, q: 2.2, drive: 12, env: [[0.05, 1], [0.9, 0.7], [2.6, 0.35], [3.8, 0.0001]], pan, panTo: -pan * 0.8, gain: 0.8 * k + 0.15, rough: 0.16 });
        this._throat({ freqs: [640, 1013, 1520], to: 0.35, noise: 0.4, cut: 5200, cutTo: 500, drive: 9, env: [[0.03, 0.6], [0.5, 0.3], [1.3, 0.0001]], pan, gain: 0.34 * k, rough: 0.30 });
        break;

      case 'near':
        e.noise({ gain: 0.95 * k, attack: 0.05, decay: 1.5, filter: 'bandpass', freq: 1500, sweepTo: 90, q: 0.7, pan });
        this._throat({ freqs: [34, 36], to: 0.6, noise: 0.8, cut: 320, cutTo: 50, env: [[0.04, 1], [1.6, 0.0001]], pan: -pan * 0.4, gain: 0.8 * k });
        break;

      case 'hit':
        e.duck('music', 0.08, 1.4, 2.4);
        this._throat({ freqs: [52, 38, 71], to: 0.4, noise: 1.2, cut: 3800, cutTo: 60, drive: 14, env: [[0.008, 1], [0.35, 0.7], [1.8, 0.0001]], pan: pan * 0.3, gain: 0.95 });
        [173, 262, 411, 697, 1093, 1741].forEach((f, i) => e.tone({ freq: f * (1 + 0.013 * i), type: i & 1 ? 'triangle' : 'square', gain: 0.10 / (1 + i * 0.35), attack: 0.002, decay: 1.5 - i * 0.17, pan: pan * 0.5 }));
        this.play('glass', { pan });
        break;

      case 'ram':
        this._throat({ freqs: [74, 96], to: 0.5, noise: 1.0, cut: 3000, cutTo: 110, drive: 12, env: [[0.005, 1], [0.22, 0.6], [1.0, 0.0001]], pan, gain: 0.9 });
        [331, 542, 907].forEach((f, i) => e.tone({ freq: f, type: 'triangle', gain: 0.16, attack: 0.002, decay: 0.9 - i * 0.15, pan }));
        break;

      case 'glass':
        for (let i = 0; i < 9; i++) e.noise({ gain: 0.20 * (1 - i / 12), attack: 0.001, decay: 0.03 + 0.05 * ((i * 7) % 5) / 5, filter: 'highpass', freq: 3200 + ((i * 1373) % 4000), pan: ((i * 0.37) % 1) * 1.2 - 0.6, when: t + 0.02 + i * i * 0.011 });
        break;

      case 'dive':
        this._throat({ freqs: [46, 49], to: 0.5, noise: 0.5, cut: 260, cutTo: 50, env: [[0.6, 0.6], [3.2, 0.0001]], pan, gain: 0.6 * k });
        // The part of it a laptop can play.
        this._throat({ freqs: [208, 219, 312], to: 0.42, noise: 0.35, cut: 1100, cutTo: 160, drive: 5, env: [[0.5, 0.5], [2.4, 0.0001]], pan, gain: 0.22 * k });
        break;

      case 'screech':   // a Wake Hunter winding up
        this._throat({ freqs: [900, 947, 1390], to: 1.7, type: 'square', noise: 0.15, cut: 2600, cutTo: 5200, q: 4, drive: 5, env: [[0.55, 0.5], [0.75, 0.0001]], pan, gain: 0.20 * k + 0.04, rough: 0.12 });
        break;

      case 'dark':
        e.setDuck('music', 'dark', 0.85, { attack: 0.8, release: 0.3 });
        this._throat({ freqs: [320, 322.5, 640], to: 0.12, type: 'sine', noise: 0, cut: 2200, cutTo: 200, drive: 2, env: [[0.03, 0.6], [1.5, 0.0001]], gain: 0.3 });
        for (let i = 0; i < 14; i++) e.noise({ gain: 0.03 + 0.012 * i, attack: 0.001, decay: 0.05, filter: 'highpass', freq: 4200, pan: ((i * 0.61) % 1) * 2 - 1, when: t + 2.7 * (1 - Math.pow(1 - i / 14, 0.55)) });
        break;

      case 'discharge':
        e.setDuck('music', 'dark', 0);
        e.duck('music', 0.05, 1.2, 3);
        this._throat({ freqs: [100, 200, 301], to: 0.7, type: 'square', noise: 2, cut: 9000, cutTo: 300, drive: 16, env: [[0.002, 1], [0.12, 0.5], [0.22, 0.9], [0.9, 0.0001]], gain: 0.85, rough: 0.5 });
        this.play('powerdown');
        break;

      case 'powerdown':
        this._throat({ freqs: [420, 211], to: 0.08, noise: 0.05, cut: 1600, cutTo: 80, drive: 3, env: [[0.02, 0.5], [2.4, 0.0001]], gain: 0.3 });
        break;

      case 'buoy':
        e.noise({ gain: 0.35, attack: 0.002, decay: 0.18, filter: 'lowpass', freq: 500, sweepTo: 120 });
        e.tone({ freq: 90, type: 'triangle', gain: 0.35, attack: 0.002, decay: 0.3, glideTo: 45, glideTime: 0.25 });
        break;

      case 'swallowed':
        this._throat({ freqs: [44, 47], to: 0.5, noise: 0.9, cut: 700, cutTo: 60, env: [[0.01, 1], [1.2, 0.0001]], pan, gain: 0.7 * k });
        break;

      case 'taken':
        e.setDuck('music', 'taken', 0.95, { attack: 0.2, release: 1.5 });
        this._throat({ freqs: [31, 33, 46.5], to: 0.45, noise: 1.0, cut: 900, cutTo: 40, drive: 14, env: [[0.02, 1], [1.4, 0.7], [3.6, 0.0001]], gain: 0.95, rough: 0.2 });
        for (let i = 0; i < 6; i++) this.e.tone({ freq: 118 - i * 11, type: 'sawtooth', gain: 0.16, attack: 0.02, decay: 0.5, glideTo: 50, glideTime: 0.4, when: t + 0.5 + i * 0.32 });
        break;

      case 'release':
        for (const k2 of ['hush', 'dark', 'taken']) { e.setDuck('music', k2, 0); e.setDuck('sfx', k2, 0); }
        break;
    }
  }

  /** Continuous things: the pilot, the alarm, the buoy, the wiring. */
  frame(dt, { heart = 0, bpm = 60, hull = 1, power = 1, buoy = 0, buoyPan = 0, alarm = 0 } = {}) {
    if (!this.ok) return;
    const e = this.e;
    this._beat += dt * bpm / 60;
    if (this._beat >= 1) {
      this._beat -= 1;
      if (heart > 0.12) {
        const g = 0.5 * heart * heart;
        e.tone({ freq: 56, glideTo: 34, glideTime: 0.1, gain: g, attack: 0.008, decay: 0.16 });
        e.tone({ freq: 48, glideTo: 30, glideTime: 0.1, gain: g * 0.7, attack: 0.008, decay: 0.2, when: e.time + 0.19 });
        // The knock on the ribs. The two above are under 60 Hz, which is most of
        // a heart and none of a laptop.
        e.noise({ gain: g * 3.6, attack: 0.004, decay: 0.09, filter: 'bandpass', freq: 300, q: 1.1 });
        e.noise({ gain: g * 2.4, attack: 0.004, decay: 0.11, filter: 'bandpass', freq: 240, q: 1.1, when: e.time + 0.19 });
      }
    }
    if (alarm > 0) {
      this._alarm -= dt;
      if (this._alarm <= 0) {
        this._alarm = 0.62 - 0.2 * alarm;
        e.tone({ freq: 880, type: 'square', bus: 'ui', gain: 0.045, attack: 0.004, decay: 0.09 });
        e.tone({ freq: 698, type: 'square', bus: 'ui', gain: 0.045, attack: 0.004, decay: 0.11, when: e.time + 0.13 });
      }
    }
    if (buoy > 0) {
      this._buoy -= dt;
      if (this._buoy <= 0) {
        this._buoy = 0.8;
        e.tone({ freq: 1180, type: 'square', gain: 0.10 * buoy, attack: 0.002, decay: 0.12, pan: buoyPan });
        e.tone({ freq: 590, type: 'sawtooth', gain: 0.06 * buoy, attack: 0.002, decay: 0.22, pan: buoyPan });
      }
    }
    const frail = Math.max(1 - power, hull < 0.4 ? 0.4 : 0);
    if (frail > 0.2) {
      this._spark -= dt * frail;
      if (this._spark <= 0) {
        this._spark = 0.25 + ((this._beat * 7.7) % 1) * 1.1;
        e.noise({ gain: 0.06, attack: 0.001, decay: 0.05, filter: 'highpass', freq: 3800, pan: ((this._beat * 13.1) % 1) * 1.4 - 0.7 });
      }
    }
  }
}
