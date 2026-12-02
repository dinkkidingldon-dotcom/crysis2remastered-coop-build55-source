// Synthesised sound effects (Web Audio). No audio files ship with the game.

export class Sfx {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.last = {};
    this.noise = null;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.55;
      const comp = this.ctx.createDynamicsCompressor();
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.master) this.master.gain.value = on ? 0.55 : 0;
  }

  throttle(name, gap) {
    const now = this.ctx.currentTime;
    if (this.last[name] && now - this.last[name] < gap) return false;
    this.last[name] = now;
    return true;
  }

  noiseHit({ t = 0, dur = 0.15, freq = 1200, q = 1, type = 'bandpass', vol = 0.4, sweep = 0, pan = 0 }) {
    const c = this.ctx, now = c.currentTime + t;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = c.createBiquadFilter();
    f.type = type; f.frequency.setValueAtTime(freq, now); f.Q.value = q;
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(40, freq * sweep), now + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    const p = c.createStereoPanner ? c.createStereoPanner() : null;
    src.connect(f); f.connect(g);
    if (p) { p.pan.value = pan; g.connect(p); p.connect(this.master); } else g.connect(this.master);
    src.start(now, Math.random() * 0.5);
    src.stop(now + dur + 0.05);
  }

  tone({ t = 0, dur = 0.12, freq = 440, to = 0, type = 'sine', vol = 0.2, pan = 0 }) {
    const c = this.ctx, now = c.currentTime + t;
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, now);
    if (to) o.frequency.exponentialRampToValueAtTime(to, now + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(vol, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    const p = c.createStereoPanner ? c.createStereoPanner() : null;
    o.connect(g);
    if (p) { p.pan.value = pan; g.connect(p); p.connect(this.master); } else g.connect(this.master);
    o.start(now);
    o.stop(now + dur + 0.05);
  }

  play(name, vol = 1, pan = 0) {
    if (!this.ctx || !this.enabled || vol < 0.03) return;
    switch (name) {
      case 'rifle': if (this.throttle(name, 0.05)) this.noiseHit({ dur: 0.08, freq: 2200, q: 0.8, vol: 0.18 * vol, pan }); break;
      case 'pistol': if (this.throttle(name, 0.08)) this.noiseHit({ dur: 0.06, freq: 2800, q: 1, vol: 0.12 * vol, pan }); break;
      case 'mg': if (this.throttle(name, 0.04)) this.noiseHit({ dur: 0.05, freq: 1800, q: 1.2, vol: 0.16 * vol, pan }); break;
      case 'flame': if (this.throttle(name, 0.12)) this.noiseHit({ dur: 0.25, freq: 600, q: 0.5, type: 'lowpass', vol: 0.2 * vol, pan }); break;
      case 'rocket': if (this.throttle(name, 0.1)) { this.noiseHit({ dur: 0.45, freq: 1500, sweep: 0.3, q: 0.7, vol: 0.2 * vol, pan }); } break;
      case 'cannon': if (this.throttle(name, 0.08)) { this.noiseHit({ dur: 0.3, freq: 700, type: 'lowpass', vol: 0.35 * vol, pan }); this.tone({ dur: 0.25, freq: 120, to: 50, vol: 0.3 * vol, pan }); } break;
      case 'artillery': if (this.throttle(name, 0.1)) { this.noiseHit({ dur: 0.5, freq: 500, type: 'lowpass', vol: 0.4 * vol, pan }); this.tone({ dur: 0.4, freq: 90, to: 35, vol: 0.35 * vol, pan }); } break;
      case 'bite': if (this.throttle(name, 0.07)) this.noiseHit({ dur: 0.07, freq: 900, q: 3, vol: 0.12 * vol, pan }); break;
      case 'smash': if (this.throttle(name, 0.1)) { this.tone({ dur: 0.18, freq: 140, to: 60, type: 'triangle', vol: 0.3 * vol, pan }); this.noiseHit({ dur: 0.12, freq: 400, type: 'lowpass', vol: 0.25 * vol, pan }); } break;
      case 'spit': if (this.throttle(name, 0.08)) { this.tone({ dur: 0.12, freq: 500, to: 180, type: 'sine', vol: 0.12 * vol, pan }); this.noiseHit({ dur: 0.1, freq: 1200, q: 4, vol: 0.08 * vol, pan }); } break;
      case 'explosion': if (this.throttle(name, 0.06)) { this.noiseHit({ dur: 0.7, freq: 500, type: 'lowpass', sweep: 0.3, vol: 0.5 * vol, pan }); this.tone({ dur: 0.5, freq: 70, to: 30, vol: 0.4 * vol, pan }); } break;
      case 'big': if (this.throttle(name, 0.15)) { this.noiseHit({ dur: 1.3, freq: 400, type: 'lowpass', sweep: 0.2, vol: 0.7 * vol, pan }); this.tone({ dur: 1, freq: 55, to: 25, vol: 0.5 * vol, pan }); } break;
      case 'burst': if (this.throttle(name, 0.1)) { this.noiseHit({ dur: 0.6, freq: 800, type: 'lowpass', sweep: 0.4, vol: 0.45 * vol, pan }); this.tone({ dur: 0.4, freq: 200, to: 60, type: 'sawtooth', vol: 0.12 * vol, pan }); } break;
      case 'rise': if (this.throttle(name, 0.3)) { this.tone({ dur: 0.6, freq: 110, to: 70, type: 'sawtooth', vol: 0.08 * vol, pan }); this.tone({ dur: 0.6, freq: 160, to: 95, type: 'sine', vol: 0.12 * vol, pan }); } break;
      case 'click': this.tone({ dur: 0.05, freq: 900, vol: 0.12 }); break;
      case 'ack': if (this.throttle(name, 0.15)) { this.tone({ dur: 0.06, freq: 660, vol: 0.12 }); this.tone({ t: 0.07, dur: 0.07, freq: 880, vol: 0.12 }); } break;
      case 'ready': this.tone({ dur: 0.09, freq: 523, vol: 0.14 }); this.tone({ t: 0.09, dur: 0.09, freq: 659, vol: 0.14 }); this.tone({ t: 0.18, dur: 0.16, freq: 784, vol: 0.14 }); break;
      case 'built': this.tone({ dur: 0.3, freq: 392, vol: 0.12, type: 'triangle' }); this.tone({ t: 0.12, dur: 0.4, freq: 587, vol: 0.12, type: 'triangle' }); break;
      case 'error': if (this.throttle(name, 0.3)) this.tone({ dur: 0.16, freq: 160, type: 'square', vol: 0.08 }); break;
      case 'alert': if (this.throttle(name, 2)) { for (let i = 0; i < 2; i++) { this.tone({ t: i * 0.32, dur: 0.15, freq: 880, type: 'square', vol: 0.07 }); this.tone({ t: i * 0.32 + 0.16, dur: 0.15, freq: 660, type: 'square', vol: 0.07 }); } } break;
      case 'victory': [523, 659, 784, 1046].forEach((f, i) => this.tone({ t: i * 0.15, dur: 0.4, freq: f, type: 'triangle', vol: 0.15 })); break;
      case 'defeat': [392, 330, 262, 196].forEach((f, i) => this.tone({ t: i * 0.22, dur: 0.5, freq: f, type: 'sawtooth', vol: 0.08 })); break;
      default:
    }
  }
}
