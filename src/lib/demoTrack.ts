/**
 * Procedurally synthesised demo song (140 BPM) so people can try the
 * generator without having an MP3 at hand. Pure sample maths – no WebAudio.
 */

export const DEMO_BPM = 140;

export function makeDemoTrack(sr = 44100): { data: Float32Array<ArrayBuffer>; sr: number } {
  const beat = 60 / DEMO_BPM;
  const bar = beat * 4;
  const bars = 52;
  const total = Math.ceil(bars * bar * sr);
  const out = new Float32Array(total);

  // deterministic noise
  let seed = 1337;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };

  const add = (t: number, len: number, fn: (tt: number, i: number) => number, vol = 1) => {
    const s0 = Math.floor(t * sr);
    const n = Math.floor(len * sr);
    for (let i = 0; i < n; i++) {
      const idx = s0 + i;
      if (idx >= total) break;
      out[idx] += fn(i / sr, i) * vol;
    }
  };

  const kick = (t: number, vol = 1) =>
    add(
      t,
      0.38,
      (tt) => {
        const ph = 2 * Math.PI * (48 * tt + (120 / 28) * (1 - Math.exp(-tt * 28)));
        return Math.sin(ph) * Math.exp(-tt * 7.5);
      },
      0.95 * vol
    );
  const snare = (t: number, vol = 1) =>
    add(
      t,
      0.22,
      (tt) => rnd() * 1.6 * Math.exp(-tt * 20) + Math.sin(2 * Math.PI * 190 * tt) * Math.exp(-tt * 26) * 0.6,
      0.6 * vol
    );
  const hat = (t: number, vol = 1, open = false) => {
    let last = 0;
    add(
      t,
      open ? 0.18 : 0.05,
      (tt) => {
        const n = rnd();
        const hp = n - last;
        last = n;
        return hp * Math.exp(-tt * (open ? 16 : 70));
      },
      0.55 * vol
    );
  };
  const bass = (t: number, len: number, hz: number, vol = 1) =>
    add(
      t,
      len,
      (tt) => {
        const env = Math.min(1, tt * 200) * Math.exp(-tt * 3.2);
        const saw = 2 * ((tt * hz) % 1) - 1;
        return (Math.sin(2 * Math.PI * hz * tt) * 0.8 + saw * 0.25) * env;
      },
      0.5 * vol
    );
  const pluck = (t: number, hz: number, vol = 1) =>
    add(
      t,
      0.22,
      (tt) => {
        const env = Math.exp(-tt * 14);
        const sq = Math.sin(2 * Math.PI * hz * tt) > 0 ? 1 : -1;
        return (sq * 0.5 + Math.sin(2 * Math.PI * hz * 2 * tt) * 0.3) * env;
      },
      0.22 * vol
    );
  const pad = (t: number, len: number, hz: number, vol = 1) =>
    add(
      t,
      len,
      (tt) => {
        const env = Math.min(1, tt * 3) * Math.min(1, (len - tt) * 3);
        return (Math.sin(2 * Math.PI * hz * tt) + Math.sin(2 * Math.PI * hz * 1.5 * tt) * 0.6 + Math.sin(2 * Math.PI * hz * 2.01 * tt) * 0.4) * env;
      },
      0.1 * vol
    );

  const root = [55, 55, 65.41, 49]; // A1 A1 C2 G1
  const arp = [1, 1.5, 2, 3, 2, 1.5, 2.5, 2]; // ratios

  for (let b = 0; b < bars; b++) {
    const t0 = b * bar;
    const hz = root[Math.floor(b / 2) % 4];
    // sections: 0-7 intro, 8-15 build, 16-31 drop, 32-39 breakdown, 40-51 drop 2
    const intro = b < 8;
    const build = b >= 8 && b < 16;
    const drop = b >= 16 && b < 32;
    const brk = b >= 32 && b < 40;
    const drop2 = b >= 40;

    pad(t0, bar, hz * 4, intro || brk ? 1.4 : 0.7);

    if (intro) {
      for (let k = 0; k < 8; k++) hat(t0 + k * beat * 0.5, k % 2 ? 0.7 : 0.5);
      if (b >= 4) kick(t0 + 3 * beat, 0.6);
    }
    if (build) {
      for (let k = 0; k < 4; k++) kick(t0 + k * beat, 0.9);
      for (let k = 0; k < 8; k++) hat(t0 + k * beat * 0.5 + beat * 0.25 * (k % 2 ? 0 : 0), 0.6);
      for (let k = 0; k < 8; k++) bass(t0 + k * beat * 0.5, beat * 0.45, hz * 2, 0.8);
      if (b >= 14) for (let k = 0; k < 8; k++) snare(t0 + bar - beat * 0.5 + k * beat * 0.0625, 0.3 + k * 0.07);
    }
    if (drop || drop2) {
      for (let k = 0; k < 4; k++) kick(t0 + k * beat);
      snare(t0 + beat);
      snare(t0 + 3 * beat);
      const sub = drop2 ? 4 : 2;
      for (let k = 0; k < 4 * sub; k++) hat(t0 + (k * beat) / sub, k % sub === 0 ? 0.8 : 0.5);
      hat(t0 + beat * 3.5, 0.9, true);
      for (let k = 0; k < 8; k++) bass(t0 + k * beat * 0.5 + (k % 2 ? 0 : 0), beat * 0.4, hz * (k % 4 === 3 ? 2 : 1), 1);
      const steps = drop2 ? 16 : 8;
      for (let k = 0; k < steps; k++) {
        const r = arp[k % arp.length];
        pluck(t0 + (k * bar) / steps, hz * 4 * r, drop2 ? 1.1 : 0.9);
      }
      if (drop2 && b % 4 === 3) {
        for (let k = 0; k < 8; k++) snare(t0 + 3.5 * beat + k * beat * 0.0625, 0.5);
      }
    }
    if (brk) {
      kick(t0, 0.6);
      if (b % 2 === 1) snare(t0 + 2 * beat, 0.5);
      for (let k = 0; k < 4; k++) pluck(t0 + k * beat, hz * 8 * arp[(k + b) % arp.length], 0.8);
    }
  }

  // normalise + soft clip
  let peak = 0;
  for (let i = 0; i < total; i++) peak = Math.max(peak, Math.abs(out[i]));
  const g = 0.9 / (peak || 1);
  for (let i = 0; i < total; i++) out[i] = Math.tanh(out[i] * g * 1.1);
  return { data: out, sr };
}
