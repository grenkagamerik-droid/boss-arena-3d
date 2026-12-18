// Procedural audio via Web Audio API. No files, no samples — everything synthesized.
// Browsers require a user gesture to start audio; unlock() is wired to the first tap.

export function createAudio() {
  let ctx = null;
  let master = null;
  let comp = null;
  let unlocked = false;
  let muted = false;

  // persistent noise buffer (built once)
  let noiseBuf = null;

  function buildNoise() {
    const len = Math.floor(ctx.sampleRate * 1.0);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      // light low-pass shaping for a warmer whoosh
      last = last * 0.72 + white * 0.28;
      d[i] = last * 1.6;
    }
    noiseBuf = buf;
  }

  function unlock() {
    if (unlocked) {
      if (ctx && ctx.state === 'suspended') ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      ctx = new AC({ latencyHint: 'interactive' });
    } catch (e) {
      return;
    }
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.85;

    // gentle limiter so stacked hits don't clip on phone speakers
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 22;
    comp.ratio.value = 5;
    comp.attack.value = 0.003;
    comp.release.value = 0.22;

    master.connect(comp);
    comp.connect(ctx.destination);
    buildNoise();
    unlocked = true;
    if (ctx.state === 'suspended') ctx.resume();
  }

  function now() { return ctx ? ctx.currentTime : 0; }

  function setMuted(m) {
    muted = m;
    if (master) master.gain.value = m ? 0 : 0.85;
  }

  // ---- primitive voices --------------------------------------------------
  // Short tonal blip with exponential pitch + gain envelope.
  function blip(freq, dur, type, gain, pitchTo, when) {
    if (!ctx) return;
    const t = when || now();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (pitchTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, pitchTo), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.012, dur * 0.3));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  // Filtered noise burst — body impacts, whooshes, shockwaves.
  function noise(dur, filterType, freqStart, freqEnd, gain, when) {
    if (!ctx || !noiseBuf) return;
    const t = when || now();
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = filterType || 'bandpass';
    f.frequency.setValueAtTime(freqStart, t);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t + dur);
    f.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  // Sub-bass thump — the "weight" under every hit.
  function thump(freq, dur, gain, when) {
    if (!ctx) return;
    const t = when || now();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(24, freq * 0.35), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  // ---- game sounds -------------------------------------------------------
  const api = {
    unlock,
    setMuted,

    hit(combo) {
      if (!unlocked) return;
      const t = now();
      const pitch = 520 + combo * 90;
      thump(140, 0.16, 0.5, t);
      blip(pitch, 0.09, 'square', 0.14, pitch * 1.7, t);
      noise(0.09, 'bandpass', 2600, 900, 0.22, t);
    },

    ultHit() {
      if (!unlocked) return;
      const t = now();
      // deep booms + rising shimmer
      thump(90, 0.9, 0.9, t);
      thump(56, 1.4, 0.7, t + 0.03);
      noise(0.65, 'lowpass', 3400, 120, 0.5, t);
      for (let i = 0; i < 5; i++) {
        blip(320 + i * 220, 0.5, 'sawtooth', 0.06, 1200 + i * 400, t + 0.02 + i * 0.03);
      }
      // bright tail
      blip(1800, 0.7, 'triangle', 0.09, 3200, t + 0.06);
    },

    dash() {
      if (!unlocked) return;
      const t = now();
      noise(0.24, 'bandpass', 700, 3200, 0.3, t);
      blip(280, 0.14, 'sine', 0.1, 620, t);
    },

    ultCharge() {
      if (!unlocked) return;
      const t = now();
      // long descending "time stretching" tone + reversed-sounding swell
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const f = ctx.createBiquadFilter();
      o.type = 'sawtooth';
      f.type = 'lowpass';
      f.frequency.setValueAtTime(2400, t);
      f.frequency.exponentialRampToValueAtTime(300, t + 1.6);
      o.frequency.setValueAtTime(440, t);
      o.frequency.exponentialRampToValueAtTime(110, t + 1.8);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.16, t + 0.5);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.9);
      o.connect(f); f.connect(g); g.connect(master);
      o.start(t); o.stop(t + 2.0);
      noise(1.5, 'bandpass', 200, 2600, 0.1, t);
    },

    ultRelease() {
      if (!unlocked) return;
      const t = now();
      noise(0.5, 'highpass', 2000, 400, 0.28, t);
      blip(1200, 0.3, 'sine', 0.16, 180, t);
    },

    telegraph(kind) {
      if (!unlocked) return;
      const t = now();
      if (kind === 'meteors') {
        for (let i = 0; i < 3; i++) blip(660, 0.12, 'triangle', 0.09, 880, t + i * 0.09);
      } else if (kind === 'laser') {
        blip(880, 0.3, 'square', 0.07, 660, t);
        blip(440, 0.3, 'sine', 0.08, 330, t);
      } else {
        blip(300, 0.2, 'square', 0.08, 420, t);
        noise(0.25, 'bandpass', 500, 1400, 0.12, t);
      }
    },

    bossSlam() {
      if (!unlocked) return;
      const t = now();
      thump(70, 0.5, 0.75, t);
      noise(0.45, 'lowpass', 1800, 90, 0.45, t);
      blip(180, 0.3, 'sawtooth', 0.1, 90, t);
    },

    bossCharge() {
      if (!unlocked) return;
      const t = now();
      noise(0.3, 'bandpass', 400, 2400, 0.3, t);
      thump(110, 0.2, 0.4, t);
    },

    bossLaser() {
      if (!unlocked) return;
      const t = now();
      // buzzing laser sweep
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(180, t);
      o.frequency.exponentialRampToValueAtTime(420, t + 0.45);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g); g.connect(master);
      o.start(t); o.stop(t + 0.55);
      noise(0.5, 'bandpass', 1200, 2600, 0.16, t);
    },

    meteorImpact() {
      if (!unlocked) return;
      const t = now();
      thump(85, 0.4, 0.6, t);
      noise(0.34, 'lowpass', 2200, 140, 0.35, t);
    },

    bossStunned() {
      if (!unlocked) return;
      const t = now();
      // bright metallic chime + ripple
      for (let i = 0; i < 4; i++) blip(880 * (i + 1), 0.45, 'sine', 0.09, 880 * (i + 1) * 1.5, t + i * 0.03);
      noise(0.5, 'highpass', 1800, 5200, 0.16, t);
    },

    phaseChange(phase) {
      if (!unlocked) return;
      const t = now();
      thump(60, 0.7, 0.7, t);
      noise(0.6, 'bandpass', 300, 2800, 0.25, t);
      const base = phase === 3 ? 220 : 320;
      blip(base, 0.5, 'sawtooth', 0.12, base * 2.2, t);
    },

    hurt() {
      if (!unlocked) return;
      const t = now();
      thump(180, 0.18, 0.4, t);
      noise(0.16, 'bandpass', 1200, 300, 0.28, t);
      blip(220, 0.2, 'sawtooth', 0.1, 90, t);
    },

    dodge() {
      if (!unlocked) return;
      const t = now();
      noise(0.14, 'highpass', 3200, 1800, 0.16, t);
      blip(1400, 0.1, 'sine', 0.06, 2100, t);
    },

    victory() {
      if (!unlocked) return;
      const t = now();
      const notes = [523.25, 659.25, 783.99, 1046.5];
      for (let i = 0; i < notes.length; i++) {
        blip(notes[i], 0.5, 'triangle', 0.14, notes[i], t + i * 0.12);
      }
      thump(90, 0.8, 0.5, t);
      noise(0.9, 'bandpass', 1600, 400, 0.12, t + 0.2);
    },

    defeat() {
      if (!unlocked) return;
      const t = now();
      const notes = [392, 349.23, 293.66, 220];
      for (let i = 0; i < notes.length; i++) {
        blip(notes[i], 0.6, 'sine', 0.14, notes[i] * 0.98, t + i * 0.16);
      }
      thump(70, 0.9, 0.4, t + 0.2);
    },
  };

  return api;
}

export default createAudio;
