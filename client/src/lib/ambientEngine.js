// Small Web Audio synthesizer for story background sound. It makes every sound
// from noise buffers and oscillators, so there are no audio files to download
// and a new story label always gets a fitting sound. One graph plays at a time;
// changing the story fades the old bed out and the new one in.

import { layersForLabel } from './ambientRecipes.js';

const FADE = 0.9;
const MASTER_GAIN = 0.55;

const pick = (list) => list[Math.floor(Math.random() * list.length)];

function buildNoise(ctx, brown) {
  const length = Math.floor(ctx.sampleRate * 3);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i += 1) {
    const white = Math.random() * 2 - 1;
    if (brown) {
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    } else {
      data[i] = white;
    }
  }
  return buffer;
}

// Runs fn every so often between minMs and maxMs. The stop function sits in
// `timers` so a scene change cancels the loop.
function repeat(timers, minMs, maxMs, fn) {
  let handle = 0;
  let stopped = false;
  const arm = () => {
    if (stopped) return;
    handle = setTimeout(() => {
      if (stopped) return;
      fn();
      arm();
    }, minMs + Math.random() * Math.max(0, maxMs - minMs));
  };
  arm();
  timers.push(() => {
    stopped = true;
    clearTimeout(handle);
  });
}

// A looped noise bed through a filter. Optional LFO moves the gain or the
// filter frequency (sweeps, wind, waves). Returns a stop function.
function bed(ctx, dest, buffer, { type = 'bandpass', freq = 800, q = 0.7, gain = 0.2, lfoRate = 0, lfoDepth = 0, lfoFilter = false, attack = 0.6 }) {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = freq;
  filter.Q.value = q;
  const amp = ctx.createGain();
  const now = ctx.currentTime;
  amp.gain.setValueAtTime(0.0001, now);
  amp.gain.exponentialRampToValueAtTime(Math.max(gain, 0.0002), now + attack);
  src.connect(filter);
  filter.connect(amp);
  amp.connect(dest);
  let lfo = null;
  let lfoAmp = null;
  if (lfoRate > 0 && lfoDepth > 0) {
    lfo = ctx.createOscillator();
    lfo.frequency.value = lfoRate;
    lfoAmp = ctx.createGain();
    lfoAmp.gain.value = lfoFilter ? lfoDepth * freq : lfoDepth;
    lfo.connect(lfoAmp);
    if (lfoFilter) lfoAmp.connect(filter.frequency);
    else lfoAmp.connect(amp.gain);
    lfo.start();
  }
  src.start(now, Math.random() * 2);
  return () => {
    try { src.stop(); } catch { /* already stopped */ }
    try { lfo?.stop(); } catch { /* already stopped */ }
    try {
      src.disconnect();
      filter.disconnect();
      amp.disconnect();
      lfoAmp?.disconnect();
    } catch { /* already disconnected */ }
  };
}

// A steady oscillator tone (mains hum, drone, reed). Returns a stop function.
function tone(ctx, dest, { freq = 50, wave = 'sine', gain = 0.05, filterFreq = 0, filterType = 'lowpass', lfoRate = 0, lfoDepth = 0 }) {
  const osc = ctx.createOscillator();
  osc.type = wave;
  osc.frequency.value = freq;
  const amp = ctx.createGain();
  amp.gain.value = gain;
  let node = osc;
  if (filterFreq) {
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = filterFreq;
    osc.connect(filter);
    node = filter;
  }
  node.connect(amp);
  amp.connect(dest);
  osc.start();
  let lfo = null;
  let lfoAmp = null;
  if (lfoRate > 0 && lfoDepth > 0) {
    lfo = ctx.createOscillator();
    lfo.frequency.value = lfoRate;
    lfoAmp = ctx.createGain();
    lfoAmp.gain.value = lfoDepth;
    lfo.connect(lfoAmp);
    lfoAmp.connect(osc.frequency);
    lfo.start();
  }
  return () => {
    try { osc.stop(); } catch { /* already stopped */ }
    try { lfo?.stop(); } catch { /* already stopped */ }
    try {
      osc.disconnect();
      node.disconnect();
      amp.disconnect();
      lfoAmp?.disconnect();
    } catch { /* already disconnected */ }
  };
}

// One short pitched sound (bell, chirp, pluck, splash of tone). Cleans up after itself.
function blip(ctx, dest, { freq = 440, toFreq = null, wave = 'sine', dur = 0.15, gain = 0.1, attack = 0.01, filterFreq = 0 }) {
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  osc.type = wave;
  osc.frequency.setValueAtTime(freq, t);
  if (toFreq) osc.frequency.exponentialRampToValueAtTime(toFreq, t + dur);
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(Math.max(gain, 0.0002), t + attack);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  let node = osc;
  if (filterFreq) {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = filterFreq;
    osc.connect(filter);
    node = filter;
  }
  node.connect(amp);
  amp.connect(dest);
  osc.start(t);
  osc.stop(t + dur + 0.05);
  osc.onended = () => {
    try {
      osc.disconnect();
      node.disconnect();
      amp.disconnect();
    } catch { /* already disconnected */ }
  };
}

// One short filtered noise burst (rain drop, train clack, page turn, crackle).
function burst(ctx, dest, buffer, { type = 'bandpass', freq = 2000, q = 1, dur = 0.1, gain = 0.1, attack = 0.005 }) {
  const t = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = freq;
  filter.Q.value = q;
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.0001, t);
  amp.gain.exponentialRampToValueAtTime(Math.max(gain, 0.0002), t + attack);
  amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(filter);
  filter.connect(amp);
  amp.connect(dest);
  src.start(t, Math.random() * 2.5);
  src.stop(t + dur + 0.05);
  src.onended = () => {
    try {
      src.disconnect();
      filter.disconnect();
      amp.disconnect();
    } catch { /* already disconnected */ }
  };
}

function addLayer(layer, ctx, dest, buffers, timers, cleanups) {
  const keep = (stop) => cleanups.push(stop);
  const white = buffers.white;
  const brown = buffers.brown;

  switch (layer) {
    case 'rain':
      keep(bed(ctx, dest, white, { type: 'bandpass', freq: 1500, q: 0.5, gain: 0.2, lfoRate: 0.13, lfoDepth: 0.035 }));
      keep(bed(ctx, dest, white, { type: 'lowpass', freq: 420, q: 0.4, gain: 0.12 }));
      repeat(timers, 400, 1400, () => burst(ctx, dest, white, { type: 'bandpass', freq: 2600, q: 3, dur: 0.05, gain: 0.022 }));
      break;
    case 'train':
      keep(bed(ctx, dest, brown, { type: 'lowpass', freq: 200, q: 0.5, gain: 0.34, lfoRate: 0.1, lfoDepth: 0.06 }));
      keep(bed(ctx, dest, white, { type: 'bandpass', freq: 600, q: 0.6, gain: 0.03 }));
      repeat(timers, 900, 1400, () => {
        burst(ctx, dest, white, { type: 'lowpass', freq: 260, q: 0.8, dur: 0.09, gain: 0.28 });
        setTimeout(() => burst(ctx, dest, white, { type: 'lowpass', freq: 220, q: 0.8, dur: 0.09, gain: 0.2 }), 130);
      });
      break;
    case 'radio':
      keep(bed(ctx, dest, white, { type: 'lowpass', freq: 850, q: 0.7, gain: 0.07, lfoRate: 0.21, lfoDepth: 0.025 }));
      keep(tone(ctx, dest, { freq: 60, wave: 'sine', gain: 0.03 }));
      keep(tone(ctx, dest, { freq: 120, wave: 'sine', gain: 0.012 }));
      repeat(timers, 2200, 6000, () => burst(ctx, dest, white, { type: 'highpass', freq: 3500, q: 1, dur: 0.03, gain: 0.035 }));
      break;
    case 'city':
      keep(bed(ctx, dest, brown, { type: 'lowpass', freq: 240, q: 0.5, gain: 0.34, lfoRate: 0.08, lfoDepth: 0.08 }));
      repeat(timers, 5000, 11000, () => burst(ctx, dest, white, { type: 'bandpass', freq: 700, q: 0.8, dur: 1.6, attack: 0.6, gain: 0.045 }));
      break;
    case 'hum':
      keep(tone(ctx, dest, { freq: 50, wave: 'sine', gain: 0.055 }));
      keep(tone(ctx, dest, { freq: 100, wave: 'sine', gain: 0.02 }));
      keep(bed(ctx, dest, brown, { type: 'lowpass', freq: 180, q: 0.5, gain: 0.07 }));
      break;
    case 'buzz':
      keep(tone(ctx, dest, { freq: 50, wave: 'sawtooth', gain: 0.016, filterFreq: 420 }));
      keep(tone(ctx, dest, { freq: 100, wave: 'sawtooth', gain: 0.01, filterFreq: 700 }));
      keep(tone(ctx, dest, { freq: 50, wave: 'sine', gain: 0.04 }));
      break;
    case 'wind':
      keep(bed(ctx, dest, white, { type: 'bandpass', freq: 420, q: 0.5, gain: 0.22, lfoRate: 0.07, lfoDepth: 0.8, lfoFilter: true }));
      keep(bed(ctx, dest, brown, { type: 'lowpass', freq: 180, q: 0.5, gain: 0.14, lfoRate: 0.05, lfoDepth: 0.5, lfoFilter: true }));
      break;
    case 'crickets':
      repeat(timers, 500, 1200, () => {
        const base = pick([4000, 4300, 4600, 3800]);
        for (let i = 0; i < 3; i += 1) setTimeout(() => blip(ctx, dest, { freq: base, dur: 0.04, gain: 0.028 }), i * 55);
      });
      keep(bed(ctx, dest, white, { type: 'bandpass', freq: 5200, q: 2, gain: 0.012 }));
      break;
    case 'waves':
      keep(bed(ctx, dest, white, { type: 'lowpass', freq: 620, q: 0.4, gain: 0.22, lfoRate: 0.11, lfoDepth: 0.16 }));
      keep(bed(ctx, dest, white, { type: 'bandpass', freq: 1100, q: 0.6, gain: 0.06, lfoRate: 0.11, lfoDepth: 0.04 }));
      repeat(timers, 7000, 9500, () => burst(ctx, dest, white, { type: 'highpass', freq: 2500, q: 0.7, dur: 2.2, attack: 1, gain: 0.04 }));
      break;
    case 'page':
      repeat(timers, 5000, 12000, () => {
        burst(ctx, dest, white, { type: 'bandpass', freq: 2600, q: 0.8, dur: 0.28, attack: 0.08, gain: 0.09 });
        setTimeout(() => burst(ctx, dest, white, { type: 'bandpass', freq: 3200, q: 0.8, dur: 0.2, attack: 0.06, gain: 0.055 }), 190);
      });
      break;
    case 'rustle':
      repeat(timers, 900, 3200, () => burst(ctx, dest, white, { type: 'highpass', freq: 3800, q: 0.8, dur: 0.16, attack: 0.05, gain: 0.03 }));
      break;
    case 'clatter':
      repeat(timers, 1600, 4800, () => {
        burst(ctx, dest, white, { type: 'bandpass', freq: pick([2800, 3600, 4400]), q: 8, dur: 0.06, gain: 0.045 });
        setTimeout(() => burst(ctx, dest, white, { type: 'bandpass', freq: pick([2400, 3200]), q: 8, dur: 0.05, gain: 0.03 }), 120 + Math.random() * 220);
      });
      break;
    case 'bells':
      repeat(timers, 6000, 14000, () => {
        const f = pick([523.25, 587.33, 659.25, 783.99, 880]);
        blip(ctx, dest, { freq: f, dur: 2.8, attack: 0.02, gain: 0.085 });
        blip(ctx, dest, { freq: f * 2.01, dur: 1.5, attack: 0.02, gain: 0.028 });
      });
      break;
    case 'chime':
      repeat(timers, 3500, 8000, () => {
        const f = pick([880, 987.77, 1174.66, 1318.51, 1567.98]);
        blip(ctx, dest, { freq: f, dur: 1.6, attack: 0.015, gain: 0.04 });
        blip(ctx, dest, { freq: f * 1.5, dur: 1.1, attack: 0.015, gain: 0.018 });
      });
      break;
    case 'groans':
      repeat(timers, 7000, 15000, () => {
        blip(ctx, dest, { freq: pick([68, 72, 60]), toFreq: pick([36, 40, 33]), wave: 'sawtooth', dur: 2.4, attack: 0.5, gain: 0.09, filterFreq: 190 });
      });
      break;
    case 'creak':
      repeat(timers, 6000, 13000, () => {
        blip(ctx, dest, { freq: pick([180, 220, 150]), toFreq: pick([90, 110]), wave: 'sawtooth', dur: 0.7, attack: 0.15, gain: 0.04, filterFreq: 900 });
      });
      break;
    case 'alarm':
      repeat(timers, 3600, 4400, () => {
        blip(ctx, dest, { freq: 880, wave: 'square', dur: 0.16, attack: 0.01, gain: 0.026, filterFreq: 1400 });
        setTimeout(() => blip(ctx, dest, { freq: 660, wave: 'square', dur: 0.16, attack: 0.01, gain: 0.026, filterFreq: 1400 }), 210);
      });
      break;
    case 'fire':
      keep(bed(ctx, dest, brown, { type: 'lowpass', freq: 420, q: 0.5, gain: 0.1, lfoRate: 2.4, lfoDepth: 0.03 }));
      repeat(timers, 180, 950, () => burst(ctx, dest, white, { type: 'highpass', freq: 1800, q: 0.8, dur: 0.025, attack: 0.002, gain: 0.045 }));
      break;
    case 'steam':
      keep(bed(ctx, dest, white, { type: 'bandpass', freq: 4800, q: 0.8, gain: 0.022, lfoRate: 0.17, lfoDepth: 0.012 }));
      repeat(timers, 4500, 8500, () => burst(ctx, dest, white, { type: 'highpass', freq: 3000, q: 0.7, dur: 0.9, attack: 0.25, gain: 0.045 }));
      break;
    case 'guitar': {
      const chords = [
        [196, 246.94, 293.66, 392],
        [174.61, 220, 261.63, 349.23],
        [146.83, 196, 246.94, 329.63]
      ];
      repeat(timers, 2400, 4200, () => {
        const chord = pick(chords);
        chord.forEach((freq, i) => {
          setTimeout(() => blip(ctx, dest, { freq, wave: 'triangle', dur: 1.6, attack: 0.01, gain: 0.075, filterFreq: 1100 }), i * 260);
        });
      });
      break;
    }
    case 'reed':
      keep(tone(ctx, dest, { freq: 293.66, wave: 'sawtooth', gain: 0.026, filterFreq: 1100, lfoRate: 5.2, lfoDepth: 4 }));
      keep(tone(ctx, dest, { freq: 146.83, wave: 'triangle', gain: 0.03, filterFreq: 600 }));
      keep(bed(ctx, dest, brown, { type: 'lowpass', freq: 300, q: 0.5, gain: 0.05 }));
      break;
    case 'crowd':
      keep(bed(ctx, dest, white, { type: 'bandpass', freq: 480, q: 0.6, gain: 0.12, lfoRate: 0.23, lfoDepth: 0.045 }));
      keep(bed(ctx, dest, white, { type: 'bandpass', freq: 1050, q: 0.8, gain: 0.04, lfoRate: 0.37, lfoDepth: 0.02 }));
      break;
    case 'river':
      keep(bed(ctx, dest, white, { type: 'bandpass', freq: 950, q: 0.5, gain: 0.18, lfoRate: 0.4, lfoDepth: 0.18, lfoFilter: true }));
      keep(bed(ctx, dest, white, { type: 'highpass', freq: 2800, q: 0.5, gain: 0.03, lfoRate: 0.3, lfoDepth: 0.012 }));
      break;
    case 'birds':
      repeat(timers, 2600, 7000, () => {
        const base = pick([2200, 2600, 3000, 3400]);
        const count = 2 + Math.floor(Math.random() * 2);
        for (let i = 0; i < count; i += 1) {
          setTimeout(() => blip(ctx, dest, { freq: base, toFreq: base * (1.15 + Math.random() * 0.25), dur: 0.11, attack: 0.02, gain: 0.028 }), i * 150);
        }
      });
      break;
    case 'drum':
      repeat(timers, 950, 1150, () => {
        blip(ctx, dest, { freq: 110, toFreq: 52, dur: 0.3, gain: 0.18 });
        setTimeout(() => blip(ctx, dest, { freq: 96, toFreq: 50, dur: 0.24, gain: 0.11 }), 220);
      });
      break;
    case 'pad':
    default:
      keep(bed(ctx, dest, brown, { type: 'lowpass', freq: 320, q: 0.5, gain: 0.16, lfoRate: 0.06, lfoDepth: 0.04 }));
      keep(tone(ctx, dest, { freq: 110, wave: 'sine', gain: 0.045, lfoRate: 0.09, lfoDepth: 0.6 }));
      keep(tone(ctx, dest, { freq: 164.81, wave: 'sine', gain: 0.028, lfoRate: 0.07, lfoDepth: 0.8 }));
      keep(tone(ctx, dest, { freq: 220, wave: 'sine', gain: 0.02, lfoRate: 0.11, lfoDepth: 1 }));
      break;
  }
}

export class AmbientEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.bus = null;
    this.buffers = null;
    this.timers = [];
    this.cleanups = [];
    this.label = null;
  }

  isSupported() {
    return typeof window !== 'undefined' && Boolean(window.AudioContext || window.webkitAudioContext);
  }

  ensure() {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = MASTER_GAIN;
    this.master.connect(this.ctx.destination);
    this.buffers = {
      white: buildNoise(this.ctx, false),
      brown: buildNoise(this.ctx, true)
    };
    return this.ctx;
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  play(label) {
    if (!this.isSupported()) return;
    const key = String(label || '').trim().toLowerCase();
    if (!key) return;
    if (key === this.label && this.bus) {
      this.resume();
      return;
    }
    const ctx = this.ensure();
    this.clear(FADE);
    this.label = key;
    const bus = ctx.createGain();
    const now = ctx.currentTime;
    bus.gain.setValueAtTime(0.0001, now);
    bus.gain.exponentialRampToValueAtTime(1, now + FADE);
    bus.connect(this.master);
    this.bus = bus;
    for (const layer of layersForLabel(label)) {
      addLayer(layer, ctx, bus, this.buffers, this.timers, this.cleanups);
    }
    this.resume();
  }

  stop() {
    this.label = null;
    this.clear(FADE);
  }

  clear(fade = 0.2) {
    const ctx = this.ctx;
    const bus = this.bus;
    const timers = this.timers;
    const cleanups = this.cleanups;
    this.bus = null;
    this.timers = [];
    this.cleanups = [];
    for (const stopTimer of timers) stopTimer();
    if (!ctx) return;
    const finish = () => {
      for (const stop of cleanups) {
        try { stop(); } catch { /* already stopped */ }
      }
      try { bus?.disconnect(); } catch { /* already disconnected */ }
    };
    if (bus) {
      try {
        const now = ctx.currentTime;
        bus.gain.cancelScheduledValues(now);
        bus.gain.setValueAtTime(Math.max(bus.gain.value, 0.0001), now);
        bus.gain.exponentialRampToValueAtTime(0.0001, now + fade);
      } catch { /* fade is best effort */ }
    }
    if (fade <= 0) finish();
    else setTimeout(finish, fade * 1000 + 80);
  }
}
