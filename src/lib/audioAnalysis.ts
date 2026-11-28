/**
 * Audio analysis: turns raw samples into an onset envelope, a list of onsets,
 * a tempo + beat grid and a loudness curve. Pure TypeScript (no DOM needed) so
 * it can be unit-tested in Node.
 */

export interface Onset {
  /** time in seconds */
  t: number;
  /** relative strength, ~1 = a typical strong hit */
  s: number;
}

export interface Analysis {
  duration: number;
  /** frames per second of the per-frame arrays below */
  frameRate: number;
  /** onset strength per frame (95th percentile = 1) */
  env: Float32Array;
  /** smoothed loudness per frame (95th percentile = 1) */
  rms: Float32Array;
  /** decaying "kick flash" envelope 0..1, for visuals */
  pulse: Float32Array;
  onsets: Onset[];
  bpm: number;
  beatPeriod: number;
  /** time of the first beat on the grid */
  beatOffset: number;
  /** beat index (mod 4) that starts a bar */
  downbeat: number;
  /** 0..1 – how well detected onsets sit on the grid */
  gridConfidence: number;
  gridGood: boolean;
  /** beat grid times */
  beats: number[];
}

/* ------------------------------------------------------------------ */
/* helpers                                                              */
/* ------------------------------------------------------------------ */

export function mixToMono(channels: Float32Array[]): Float32Array {
  const n = channels[0].length;
  if (channels.length === 1) return channels[0];
  const out = new Float32Array(n);
  for (let c = 0; c < channels.length; c++) {
    const ch = channels[c];
    for (let i = 0; i < n; i++) out[i] += ch[i];
  }
  const k = 1 / channels.length;
  for (let i = 0; i < n; i++) out[i] *= k;
  return out;
}

export function downsample(mono: Float32Array, sr: number) {
  const f = Math.max(1, Math.round(sr / 11025));
  if (f === 1) return { data: mono, sr };
  const n = Math.floor(mono.length / f);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    const o = i * f;
    for (let j = 0; j < f; j++) s += mono[o + j];
    out[i] = s / f;
  }
  return { data: out, sr: sr / f };
}

class FFT {
  n: number;
  cos: Float32Array;
  sin: Float32Array;
  rev: Uint32Array;
  constructor(n: number) {
    this.n = n;
    this.cos = new Float32Array(n / 2);
    this.sin = new Float32Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.rev[i] = r;
    }
  }
  transform(re: Float32Array, im: Float32Array) {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const j = this.rev[i];
      if (j > i) {
        const tr = re[i];
        re[i] = re[j];
        re[j] = tr;
        const ti = im[i];
        im[i] = im[j];
        im[j] = ti;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0, tw = 0; k < half; k++, tw += step) {
          const a = start + k;
          const b = a + half;
          const wr = this.cos[tw];
          const wi = -this.sin[tw];
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr;
          im[b] = im[a] - xi;
          re[a] += xr;
          im[a] += xi;
        }
      }
    }
  }
}

function percentile(arr: ArrayLike<number>, p: number): number {
  const n = arr.length;
  if (!n) return 0;
  const copy = Float32Array.from(arr as ArrayLike<number>);
  copy.sort();
  const idx = Math.min(n - 1, Math.max(0, Math.floor(p * (n - 1))));
  return copy[idx];
}

function movingAverage(a: Float32Array, radius: number): Float32Array {
  const n = a.length;
  const out = new Float32Array(n);
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + a[i];
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - radius);
    const hi = Math.min(n, i + radius + 1);
    out[i] = (pre[hi] - pre[lo]) / (hi - lo);
  }
  return out;
}

function interp(a: Float32Array, x: number): number {
  if (x < 0 || x >= a.length - 1) return 0;
  const i = Math.floor(x);
  const f = x - i;
  return a[i] * (1 - f) + a[i + 1] * f;
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/* ------------------------------------------------------------------ */
/* main entry                                                           */
/* ------------------------------------------------------------------ */

/** Empirical delay between a transient and the frame where flux peaks (frames of N samples). */
const ONSET_LAG_WINDOWS = 0.62;

export async function analyzeAudio(
  mono: Float32Array,
  sampleRate: number,
  onProgress?: (p: number, label: string) => void
): Promise<Analysis> {
  const { data: x, sr } = downsample(mono, sampleRate);
  const duration = mono.length / sampleRate;
  const N = 512;
  const H = 128;
  const frames = Math.max(8, Math.floor((x.length - N) / H));
  const fr = sr / H;

  // normalise level
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += x[i] * x[i];
  const rmsAll = Math.sqrt(sum / Math.max(1, x.length)) || 1e-6;
  const gain = Math.min(400, 0.1 / rmsAll);

  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));

  const fft = new FFT(N);
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  const prev = new Float32Array(N / 2);
  const fluxL = new Float32Array(frames);
  const fluxM = new Float32Array(frames);
  const fluxH = new Float32Array(frames);
  const loud = new Float32Array(frames);

  const BL = 9; // bins 1..8 -> ~21-170Hz
  const BM = 41; // bins 9..40 -> ~190-860Hz
  const half = N / 2;

  for (let i = 0; i < frames; i++) {
    const off = i * H;
    let e2 = 0;
    for (let j = 0; j < N; j++) {
      const v = (x[off + j] || 0) * gain;
      re[j] = v * win[j];
      im[j] = 0;
      e2 += v * v;
    }
    fft.transform(re, im);
    let sl = 0;
    let sm = 0;
    let sh = 0;
    for (let k = 1; k < half; k++) {
      const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]);
      const L = Math.log(1 + 8 * mag);
      const d = L - prev[k];
      prev[k] = L;
      if (i > 0 && d > 0) {
        if (k < BL) sl += d;
        else if (k < BM) sm += d;
        else sh += d;
      }
    }
    fluxL[i] = sl / (BL - 1);
    fluxM[i] = sm / (BM - BL);
    fluxH[i] = sh / (half - BM);
    loud[i] = Math.sqrt(e2 / N);

    if (i % 400 === 399) {
      onProgress?.(0.05 + 0.65 * (i / frames), "Listening for hits…");
      await tick();
    }
  }

  onProgress?.(0.72, "Detecting onsets…");
  await tick();

  const pl = percentile(fluxL, 0.95) || 1e-6;
  const pm = percentile(fluxM, 0.95) || 1e-6;
  const ph = percentile(fluxH, 0.95) || 1e-6;
  const lowN = new Float32Array(frames);
  const env = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    lowN[i] = fluxL[i] / pl;
    env[i] = 0.42 * lowN[i] + 0.34 * (fluxM[i] / pm) + 0.24 * (fluxH[i] / ph);
  }
  const pe = percentile(env, 0.95) || 1e-6;
  for (let i = 0; i < frames; i++) env[i] /= pe;

  // loudness
  const loudSm = movingAverage(loud, Math.round(0.15 * fr));
  const pr = percentile(loudSm, 0.95) || 1e-6;
  const rms = new Float32Array(frames);
  for (let i = 0; i < frames; i++) rms[i] = Math.min(1.4, loudSm[i] / pr);

  // detrended onset signal
  const mean = movingAverage(env, Math.round(0.35 * fr));
  const d = new Float32Array(frames);
  for (let i = 0; i < frames; i++) d[i] = Math.max(0, env[i] - mean[i] * 1.05);

  // peak picking
  const R = 3;
  const peaksIdx: number[] = [];
  for (let i = R; i < frames - R; i++) {
    const v = d[i];
    if (v < 0.1) continue;
    let ok = true;
    for (let j = 1; j <= R; j++) {
      if (d[i - j] > v || d[i + j] >= v) {
        ok = false;
        break;
      }
    }
    if (ok) peaksIdx.push(i);
  }
  const peakVals = Float32Array.from(peaksIdx.map((i) => d[i]));
  const ref = percentile(peakVals, 0.85) || 1;
  const lagSec = (ONSET_LAG_WINDOWS * N) / sr;
  let onsets: Onset[] = peaksIdx.map((i) => ({
    t: Math.max(0, (i * H) / sr + lagSec),
    s: Math.min(1.8, d[i] / ref),
  }));
  // enforce minimal separation (keep stronger)
  onsets.sort((a, b) => a.t - b.t);
  const cleaned: Onset[] = [];
  for (const o of onsets) {
    const last = cleaned[cleaned.length - 1];
    if (last && o.t - last.t < 0.045) {
      if (o.s > last.s) cleaned[cleaned.length - 1] = o;
    } else cleaned.push(o);
  }
  onsets = cleaned;

  // pulse envelope for visuals
  const pulse = new Float32Array(frames);
  const decay = Math.exp(-1 / (fr * 0.14));
  let pv = 0;
  for (let i = 0; i < frames; i++) {
    pv = Math.max(Math.min(1, d[i] / (ref * 1.2)), pv * decay);
    pulse[i] = pv;
  }

  onProgress?.(0.8, "Finding tempo…");
  await tick();

  /* ---------------- tempo ---------------- */
  const sig = movingAverage(d, 1);
  const n = sig.length;
  const maxLag = Math.ceil((60 * fr) / 60) * 2 + 4;
  const ac = new Float32Array(maxLag + 1);
  for (let l = 1; l <= maxLag; l++) {
    let s = 0;
    for (let i = 0; i + l < n; i++) s += sig[i] * sig[i + l];
    ac[l] = s / Math.max(1, n - l);
  }
  let bestBpm = 120;
  let bestScore = -1;
  for (let bpm = 70; bpm <= 185; bpm += 0.25) {
    const L = (60 * fr) / bpm;
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 125) / 0.55, 2));
    const sc = (interp(ac, L) + 0.55 * interp(ac, 2 * L) + 0.3 * interp(ac, 4 * L) + 0.25 * interp(ac, L / 2)) * prior;
    if (sc > bestScore) {
      bestScore = sc;
      bestBpm = bpm;
    }
  }

  // refine period + phase with a comb filter over the whole track
  const P0 = 60 / bestBpm;
  let bestP = P0;
  let bestPhase = 0;
  let bestComb = -1;
  const combScore = (P: number, phase: number) => {
    let s = 0;
    for (let t = phase; t < duration - 0.05; t += P) s += interp(sig, t * fr);
    return s;
  };
  for (let k = -60; k <= 60; k++) {
    const P = P0 * (1 + k * 0.0005);
    for (let q = 0; q < 40; q++) {
      const phase = (q / 40) * P;
      const sc = combScore(P, phase);
      if (sc > bestComb) {
        bestComb = sc;
        bestP = P;
        bestPhase = phase;
      }
    }
  }
  {
    const base = bestPhase;
    for (let q = -20; q <= 20; q++) {
      const phase = base + (q / 20) * (bestP / 40);
      const ph2 = ((phase % bestP) + bestP) % bestP;
      const sc = combScore(bestP, ph2);
      if (sc > bestComb) {
        bestComb = sc;
        bestPhase = ph2;
      }
    }
  }
  // precision refinement: robust linear regression of strong onsets against the 8th-note grid
  let fitP = bestP;
  let fitOff = bestPhase;
  for (let iter = 0; iter < 4; iter++) {
    const half8 = fitP / 2;
    const tolFit = Math.min(0.045, fitP * 0.12);
    const ks: number[] = [];
    const ts: number[] = [];
    for (const o of onsets) {
      if (o.s < 0.6) continue;
      const k = Math.round((o.t - fitOff) / half8);
      const e = o.t - (fitOff + k * half8);
      if (Math.abs(e) <= tolFit) {
        ks.push(k);
        ts.push(o.t);
      }
    }
    if (ks.length < 12) break;
    const m = ks.length;
    let sk = 0;
    let st = 0;
    for (let i = 0; i < m; i++) {
      sk += ks[i];
      st += ts[i];
    }
    const mk = sk / m;
    const mt = st / m;
    let num = 0;
    let den = 0;
    for (let i = 0; i < m; i++) {
      num += (ks[i] - mk) * (ts[i] - mt);
      den += (ks[i] - mk) * (ks[i] - mk);
    }
    if (den < 1e-9) break;
    const slope = num / den;
    if (Math.abs(slope * 2 - bestP) / bestP > 0.02) break; // fit went somewhere silly
    fitP = slope * 2;
    fitOff = mt - slope * mk;
  }
  const beatPeriod = fitP;
  const bpm = 60 / beatPeriod;
  const beatOffset = ((fitOff % beatPeriod) + beatPeriod) % beatPeriod;
  const beats: number[] = [];
  for (let t = beatOffset; t < duration; t += beatPeriod) beats.push(t);

  // downbeat – low band energy at beats
  const lowSm = movingAverage(lowN, 1);
  const barScore = [0, 0, 0, 0];
  beats.forEach((t, k) => {
    barScore[k % 4] += interp(lowSm, t * fr);
  });
  let downbeat = 0;
  for (let m = 1; m < 4; m++) if (barScore[m] > barScore[downbeat] * 1.04) downbeat = m;

  // grid confidence – strong onsets landing on the eighth-note grid
  const strong = onsets.filter((o) => o.s > 0.7);
  const tol = Math.min(0.05, beatPeriod * 0.1);
  let near = 0;
  let nearBeat = 0;
  for (const o of strong) {
    const ph = (o.t - beatOffset) / beatPeriod;
    const e = Math.abs(ph * 2 - Math.round(ph * 2)) * (beatPeriod / 2);
    if (e <= tol) near++;
    const b = Math.abs(ph - Math.round(ph)) * beatPeriod;
    if (b <= tol) nearBeat++;
  }
  const frac8 = strong.length ? near / strong.length : 0;
  const fracBeat = strong.length ? nearBeat / strong.length : 0;
  const gridConfidence = Math.max(0, Math.min(1, (frac8 - 0.45) / 0.45));
  const gridGood = frac8 >= 0.68 && fracBeat >= 0.3;

  onProgress?.(1, "Done");

  return {
    duration,
    frameRate: fr,
    env,
    rms,
    pulse,
    onsets,
    bpm,
    beatPeriod,
    beatOffset,
    downbeat,
    gridConfidence,
    gridGood,
    beats,
  };
}

/** sample a per-frame array at time t (seconds) */
export function sampleAt(a: Float32Array, frameRate: number, t: number): number {
  const x = t * frameRate;
  if (x <= 0) return a[0] || 0;
  if (x >= a.length - 1) return a[a.length - 1] || 0;
  const i = Math.floor(x);
  const f = x - i;
  return a[i] * (1 - f) + a[i + 1] * f;
}
