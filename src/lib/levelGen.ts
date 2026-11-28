/**
 * Level generator: converts an Analysis (onsets, beat grid, energy) into a
 * Geometry-Dash style wave corridor with speed portals.
 *
 * The wave always travels at 45°, so in "x-space" every segment changes y by
 * exactly ±Δx. A level is therefore just a list of turning points (x,y) plus
 * a speed schedule that maps song time → x.
 */
import { sampleAt, type Analysis } from "./audioAnalysis";

export const UNIT = 30; // world units per block

export interface SpeedDef {
  id: number;
  label: string;
  /** world units per second */
  ups: number;
  color: string;
  hue: number;
  chevrons: number;
  forward: boolean;
}

// Official GD speeds (units / second)
export const SPEEDS: SpeedDef[] = [
  { id: 0, label: "0.5×", ups: 251.16, color: "#ffb02e", hue: 32, chevrons: 1, forward: false },
  { id: 1, label: "1×", ups: 311.58, color: "#3ea6ff", hue: 208, chevrons: 1, forward: true },
  { id: 2, label: "2×", ups: 387.42, color: "#3dff7a", hue: 140, chevrons: 2, forward: true },
  { id: 3, label: "3×", ups: 468, color: "#ff4fd8", hue: 310, chevrons: 3, forward: true },
  { id: 4, label: "4×", ups: 576, color: "#ff3d3d", hue: 358, chevrons: 4, forward: true },
];

export type DiffId =
  | "easy"
  | "medium"
  | "hard"
  | "harder"
  | "insane"
  | "easyDemon"
  | "hardDemon"
  | "extremeDemon";

export interface Difficulty {
  id: DiffId;
  name: string;
  color: string;
  stars: number;
  demon: boolean;
  /** vertical size of the corridor in blocks */
  gapBlocks: number;
  /** target number of turns per second */
  cps: number;
  /** minimum seconds between two turns */
  minGap: number;
  /** finest rhythmic subdivision allowed (0.5 = half notes, 1 = quarter, 2 = eighth, 4 = sixteenth) */
  subdiv: number;
  /** speed ids allowed */
  speeds: number[];
  /** minimum bars between speed portals */
  minPortalBars: number;
  /** fraction of the song (busiest bars) that is flown as the mini wave at "normal" frequency */
  miniShare: number;
  blurb: string;
}

export const DIFFICULTIES: Difficulty[] = [
  {
    id: "easy",
    name: "Easy",
    color: "#4dd2ff",
    stars: 2,
    demon: false,
    gapBlocks: 6.6,
    cps: 1.0,
    minGap: 0.5,
    subdiv: 0.5,
    speeds: [0, 1],
    minPortalBars: 8,
    miniShare: 0.1,
    blurb: "Big corridor, a turn on the strong beats.",
  },
  {
    id: "medium",
    name: "Medium",
    color: "#4dff7a",
    stars: 3,
    demon: false,
    gapBlocks: 5.4,
    cps: 1.5,
    minGap: 0.38,
    subdiv: 1,
    speeds: [1, 2],
    minPortalBars: 6,
    miniShare: 0.14,
    blurb: "Beats and the odd off-beat. Fast portals appear.",
  },
  {
    id: "hard",
    name: "Hard",
    color: "#ffe14d",
    stars: 4,
    demon: false,
    gapBlocks: 4.6,
    cps: 2.2,
    minGap: 0.3,
    subdiv: 1,
    speeds: [1, 2],
    minPortalBars: 6,
    miniShare: 0.18,
    blurb: "Follows the drums closely at 1× and 2×.",
  },
  {
    id: "harder",
    name: "Harder",
    color: "#ff9f2e",
    stars: 6,
    demon: false,
    gapBlocks: 3.9,
    cps: 3.0,
    minGap: 0.24,
    subdiv: 2,
    speeds: [1, 2, 3],
    minPortalBars: 5,
    miniShare: 0.22,
    blurb: "Tighter corridor, 3× speed bursts.",
  },
  {
    id: "insane",
    name: "Insane",
    color: "#ff4fa3",
    stars: 8,
    demon: false,
    gapBlocks: 3.3,
    cps: 4.0,
    minGap: 0.19,
    subdiv: 2,
    speeds: [1, 2, 3],
    minPortalBars: 4,
    miniShare: 0.26,
    blurb: "Eighth-note rhythms and quick portals.",
  },
  {
    id: "easyDemon",
    name: "Easy Demon",
    color: "#b66bff",
    stars: 10,
    demon: true,
    gapBlocks: 3.0,
    cps: 5.0,
    minGap: 0.15,
    subdiv: 4,
    speeds: [1, 2, 3],
    minPortalBars: 4,
    miniShare: 0.28,
    blurb: "Demon precision. Every hit matters.",
  },
  {
    id: "hardDemon",
    name: "Hard Demon",
    color: "#ff4d4d",
    stars: 10,
    demon: true,
    gapBlocks: 2.6,
    cps: 6.2,
    minGap: 0.12,
    subdiv: 4,
    speeds: [2, 3, 4],
    minPortalBars: 3,
    miniShare: 0.32,
    blurb: "Fast speeds, tiny corridor, 16th-note bursts.",
  },
  {
    id: "extremeDemon",
    name: "Extreme Demon",
    color: "#e0003c",
    stars: 10,
    demon: true,
    gapBlocks: 2.2,
    cps: 7.8,
    minGap: 0.095,
    subdiv: 4,
    speeds: [1, 2, 3, 4],
    minPortalBars: 2,
    miniShare: 0.38,
    blurb: "Spam-heavy chaos with constant speed changes.",
  },
];

export type PortalFreq = "few" | "normal" | "lots";
export type MiniFreq = "off" | "few" | "normal" | "lots";

/** The mini wave travels twice as steep (vertical : horizontal = 2 : 1) */
export const MINI_SLOPE = 2;
export const MINI_COLOR = "#ff3b9d";
export const NORMAL_COLOR = "#c8ff3d";

export interface Portal {
  t: number;
  x: number;
  y: number;
  speed: number; // speed id after the portal
  from: number;
}

export interface SizePortal {
  t: number;
  x: number;
  y: number;
  /** true = shrink to mini wave, false = back to normal size */
  mini: boolean;
}

/**
 * Editable description of a level. Everything (path, corridor, portals) is derived from it by buildLevel().
 * The wave always starts descending and flips direction at every entry of `turns`.
 */
export interface LevelSpec {
  /** sorted song times where the wave flips direction */
  turns: number[];
  speedStart: number;
  speedPortals: { t: number; speed: number }[];
  miniStart: boolean;
  sizePortals: { t: number; mini: boolean }[];
  /** corridor size in blocks */
  gapBlocks: number;
  /** generator diagnostics */
  info?: { bounces: number; skipped: number };
}

export function cloneSpec(s: LevelSpec): LevelSpec {
  return {
    ...s,
    turns: s.turns.slice(),
    speedPortals: s.speedPortals.map((p) => ({ ...p })),
    sizePortals: s.sizePortals.map((p) => ({ ...p })),
  };
}

export class Level {
  diff!: Difficulty;
  duration = 0;
  endTime = 0;
  gap = 0; // units
  half = 0;
  vt!: Float64Array;
  vx!: Float64Array;
  vy!: Float64Array;
  segT!: Float64Array;
  segX!: Float64Array;
  segV!: Float64Array;
  segId!: Uint8Array;
  portals: Portal[] = [];
  sizeT!: Float64Array;
  sizeX!: Float64Array;
  sizeS!: Float64Array;
  sizeSlope!: Float64Array;
  sizePortals: SizePortal[] = [];
  beatX = new Float64Array(0);
  beatIsBar = new Uint8Array(0);
  turnTimes: number[] = [];
  startSpeed = 1;
  stats = { turns: 0, cps: 0, portals: 0, sizePortals: 0, miniShare: 0, speedsUsed: [] as number[], minInterval: 0, bounces: 0, skipped: 0 };

  /** song time → world x */
  X(t: number): number {
    const n = this.segT.length;
    if (t <= 0) return this.segV[0] * t;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.segT[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    return this.segX[lo] + this.segV[lo] * (t - this.segT[lo]);
  }

  /** world x → song time */
  T(x: number): number {
    const n = this.segX.length;
    if (x <= 0) return x / this.segV[0];
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.segX[mid] <= x) lo = mid;
      else hi = mid - 1;
    }
    return this.segT[lo] + (x - this.segX[lo]) / this.segV[lo];
  }

  speedAt(t: number): number {
    const n = this.segT.length;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.segT[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    return this.segV[lo];
  }

  speedIdAt(t: number): number {
    const n = this.segT.length;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.segT[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    return this.segId[lo];
  }

  private sizeIdx(x: number): number {
    let lo = 0;
    let hi = this.sizeX.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.sizeX[mid] <= x) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** "vertical travel" coordinate: the integral of the wave slope over x (Δy of a straight run = ±ΔS) */
  S(x: number): number {
    if (x <= 0) return x * this.sizeSlope[0];
    const i = this.sizeIdx(x);
    return this.sizeS[i] + this.sizeSlope[i] * (x - this.sizeX[i]);
  }

  /** inverse of S */
  Sinv(u: number): number {
    if (u <= 0) return u / this.sizeSlope[0];
    let lo = 0;
    let hi = this.sizeS.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.sizeS[mid] <= u) lo = mid;
      else hi = mid - 1;
    }
    return this.sizeX[lo] + (u - this.sizeS[lo]) / this.sizeSlope[lo];
  }

  /** wave slope (1 = normal 45°, 2 = mini) at world x */
  slopeAtX(x: number): number {
    return x <= 0 ? this.sizeSlope[0] : this.sizeSlope[this.sizeIdx(x)];
  }

  /** vertical travel at song time t */
  V(t: number): number {
    return this.S(this.X(t));
  }

  /** index of the last vertex with vx <= x */
  vIndex(x: number): number {
    const n = this.vx.length;
    if (x <= this.vx[0]) return 0;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.vx[mid] <= x) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** centre-line y at world x */
  yc(x: number): number {
    const n = this.vx.length;
    if (x <= this.vx[0]) return this.vy[0];
    if (x >= this.vx[n - 1]) return this.vy[n - 1];
    const i = this.vIndex(x);
    const dx = this.vx[i + 1] - this.vx[i];
    if (dx < 1e-9) return this.vy[i];
    return this.vy[i] + ((this.vy[i + 1] - this.vy[i]) * (x - this.vx[i])) / dx;
  }

  /** wave direction (+1 up, -1 down, 0 flat) at world x */
  dirAtX(x: number): number {
    const n = this.vx.length;
    if (x >= this.vx[n - 1]) return 0;
    const i = this.vIndex(x);
    return Math.sign(this.vy[Math.min(n - 1, i + 1)] - this.vy[i]);
  }

  yAtT(t: number): number {
    return this.yc(this.X(Math.max(0, t)));
  }
}

/* ------------------------------------------------------------------ */

function percentRanks(values: number[]): number[] {
  const idx = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const out = new Array<number>(values.length).fill(0);
  idx.forEach((e, r) => {
    out[e.i] = values.length > 1 ? r / (values.length - 1) : 0.5;
  });
  return out;
}

function enforceMinRuns(sp: number[], minLen: number): number[] {
  const out = sp.slice();
  for (let guard = 0; guard < 1000; guard++) {
    const runs: { s: number; a: number; b: number }[] = [];
    for (let i = 0; i < out.length; i++) {
      const last = runs[runs.length - 1];
      if (last && last.s === out[i]) last.b = i + 1;
      else runs.push({ s: out[i], a: i, b: i + 1 });
    }
    if (runs.length <= 1) break;
    let bi = -1;
    let bl = Infinity;
    runs.forEach((r, i) => {
      const l = r.b - r.a;
      if (l < minLen && l < bl) {
        bl = l;
        bi = i;
      }
    });
    if (bi < 0) break;
    const r = runs[bi];
    const left = runs[bi - 1];
    const right = runs[bi + 1];
    let target: number;
    if (!left) target = right.s;
    else if (!right) target = left.s;
    else {
      const dl = Math.abs(left.s - r.s);
      const dr = Math.abs(right.s - r.s);
      if (dl < dr) target = left.s;
      else if (dr < dl) target = right.s;
      else target = left.b - left.a >= right.b - right.a ? left.s : right.s;
    }
    for (let i = r.a; i < r.b; i++) out[i] = target;
  }
  return out;
}

interface Cand {
  t: number;
  score: number;
  w: number;
  /** time of the detected hit behind this turn (== g when there is no hit) */
  raw: number;
  /** beat-grid slot this turn belongs to */
  g: number;
}

export function generateSpec(
  a: Analysis,
  diff: Difficulty,
  portalFreq: PortalFreq = "normal",
  miniFreq: MiniFreq = "normal",
  sync: number = 100
): LevelSpec {
  const lv = new Level();
  lv.diff = diff;
  lv.duration = a.duration;
  lv.endTime = Math.max(2, a.duration - 0.1);
  lv.gap = diff.gapBlocks * UNIT;
  lv.half = lv.gap / 2;
  const P = a.beatPeriod;
  const grid = a.gridGood;
  const fr = a.frameRate;

  /* ---------- 1. bars + speed schedule ---------- */
  const barLen = 4 * P;
  const firstDown = a.beatOffset + a.downbeat * P;
  const barStarts: number[] = [];
  if (grid) {
    if (firstDown > 0.4) barStarts.push(0);
    for (let t = firstDown; t < a.duration - 0.5; t += barLen) barStarts.push(t);
  } else {
    for (let t = 0; t < a.duration - 0.5; t += barLen) barStarts.push(t);
  }
  if (barStarts.length === 0) barStarts.push(0);

  const barEnergy = barStarts.map((s, i) => {
    const e = i + 1 < barStarts.length ? barStarts[i + 1] : a.duration;
    const f0 = Math.max(0, Math.floor(s * fr));
    const f1 = Math.min(a.rms.length, Math.max(f0 + 1, Math.floor(e * fr)));
    let sr = 0;
    let se = 0;
    for (let f = f0; f < f1; f++) {
      sr += a.rms[f];
      se += a.env[f];
    }
    const n = Math.max(1, f1 - f0);
    return 0.6 * (sr / n) + 0.4 * (se / n);
  });
  const smoothE = barEnergy.map((v, i) => {
    const l = barEnergy[Math.max(0, i - 1)];
    const r = barEnergy[Math.min(barEnergy.length - 1, i + 1)];
    return 0.25 * l + 0.5 * v + 0.25 * r;
  });
  const ranks = percentRanks(smoothE);
  const allowed = diff.speeds;
  let perBar = ranks.map((r) => allowed[Math.min(allowed.length - 1, Math.floor(r * allowed.length))]);
  const freqMul = portalFreq === "few" ? 2 : portalFreq === "lots" ? 0.5 : 1;
  const minBars = Math.max(2, Math.round(diff.minPortalBars * freqMul));
  perBar = enforceMinRuns(perBar, minBars);

  const segT: number[] = [0];
  const segV: number[] = [SPEEDS[perBar[0]].ups];
  const segId: number[] = [perBar[0]];
  const portalDefs: { t: number; from: number; to: number }[] = [];
  for (let i = 1; i < perBar.length; i++) {
    if (perBar[i] !== perBar[i - 1] && barStarts[i] > 1.0) {
      segT.push(barStarts[i]);
      segV.push(SPEEDS[perBar[i]].ups);
      segId.push(perBar[i]);
      portalDefs.push({ t: barStarts[i], from: perBar[i - 1], to: perBar[i] });
    }
  }
  const segX: number[] = [0];
  for (let i = 1; i < segT.length; i++) segX.push(segX[i - 1] + segV[i - 1] * (segT[i] - segT[i - 1]));
  lv.segT = Float64Array.from(segT);
  lv.segV = Float64Array.from(segV);
  lv.segX = Float64Array.from(segX);
  lv.segId = Uint8Array.from(segId);
  lv.startSpeed = segId[0];

  /* ---------- 1b. mini-wave sections (rhythmically busiest bars, portals sit on beat 3) ---------- */
  const miniMul = miniFreq === "off" ? 0 : miniFreq === "few" ? 0.5 : miniFreq === "lots" ? 1.8 : 1;
  const share = Math.min(0.7, diff.miniShare * miniMul);
  let perBarMini: number[] = new Array<number>(barStarts.length).fill(0);
  if (share > 0 && barStarts.length > 2) {
    const barEnv = barStarts.map((st, i) => {
      const e = i + 1 < barStarts.length ? barStarts[i + 1] : a.duration;
      const f0 = Math.max(0, Math.floor(st * fr));
      const f1 = Math.min(a.env.length, Math.max(f0 + 1, Math.floor(e * fr)));
      let acc = 0;
      for (let f = f0; f < f1; f++) acc += a.env[f];
      return acc / Math.max(1, f1 - f0);
    });
    const smoothEnv = barEnv.map((v, i) => {
      const l = barEnv[Math.max(0, i - 1)];
      const r = barEnv[Math.min(barEnv.length - 1, i + 1)];
      return 0.25 * l + 0.5 * v + 0.25 * r;
    });
    const envRanks = percentRanks(smoothEnv);
    perBarMini = envRanks.map((r, i) => (r >= 1 - share && barStarts[i] > 5 ? 1 : 0));
    const mm = miniFreq === "few" ? 1.5 : miniFreq === "lots" ? 0.75 : 1;
    perBarMini = enforceMinRuns(perBarMini, Math.max(2, Math.round(diff.minPortalBars * 0.6 * mm)));
  }
  const sizeT: number[] = [0];
  const sizeMini: number[] = [perBarMini[0]];
  const sizeDefs: { t: number; mini: boolean }[] = [];
  {
    let cur = perBarMini[0];
    for (let i = 1; i < perBarMini.length; i++) {
      if (perBarMini[i] === cur) continue;
      const t = barStarts[i] + 2 * P;
      if (t > 1.0 && t < a.duration - 1.0) {
        sizeT.push(t);
        sizeMini.push(perBarMini[i]);
        sizeDefs.push({ t, mini: perBarMini[i] === 1 });
        cur = perBarMini[i];
      }
    }
  }
  const sizeX = sizeT.map((t) => lv.X(t));
  const sizeSlope = sizeMini.map((m) => (m ? MINI_SLOPE : 1));
  const sizeS: number[] = [0];
  for (let i = 1; i < sizeT.length; i++) sizeS.push(sizeS[i - 1] + sizeSlope[i - 1] * (sizeX[i] - sizeX[i - 1]));
  lv.sizeT = Float64Array.from(sizeT);
  lv.sizeX = Float64Array.from(sizeX);
  lv.sizeS = Float64Array.from(sizeS);
  lv.sizeSlope = Float64Array.from(sizeSlope);

  /* ---------- 2. turn candidates ---------- */
  const cands: Cand[] = [];
  // same 16th-note lattice the turn candidates are built on
  const slotAt = (t: number) => a.beatOffset + Math.round((t - a.beatOffset) / (P / 4)) * (P / 4);
  const MIN_T = 0.35;
  const MAX_T = lv.endTime - 0.25;
  const winLen = grid ? barLen : 2.0;
  const winOrigin = grid ? ((firstDown % winLen) + winLen) % winLen : 0;
  const winOf = (t: number) => Math.floor((t - winOrigin) / winLen) + 1;

  if (grid) {
    const g = P / 4;
    const k0 = -Math.floor(a.beatOffset / g);
    const kMax = Math.floor((a.duration - a.beatOffset) / g);
    const map = new Map<number, Cand>();
    const bonus = (k: number) => {
      const kk = ((k % 4) + 4) % 4;
      if (kk === 0) {
        const beatNo = Math.floor(k / 4);
        const isDown = (((beatNo % 4) + 4) % 4) === a.downbeat;
        return 0.6 + (isDown ? 0.15 : 0);
      }
      if (kk === 2) return 0.3;
      return 0.1;
    };
    for (let k = k0; k <= kMax; k++) {
      const t = a.beatOffset + k * g;
      if (t < MIN_T || t > MAX_T) continue;
      const c = { t, score: 0.12 + bonus(k), w: winOf(t), raw: t, g: t };
      map.set(k, c);
    }
    for (const o of a.onsets) {
      if (o.t < MIN_T || o.t > MAX_T) continue;
      const k = Math.round((o.t - a.beatOffset) / g);
      const gt = a.beatOffset + k * g;
      const c = map.get(k);
      if (c && Math.abs(o.t - gt) <= 0.42 * g) {
        const sc = o.s + bonus(k);
        if (sc > c.score) {
          c.score = sc;
          c.raw = o.t; // remember the hit so the sync meter can pull back to it
        }
      } else {
        cands.push({ t: o.t, score: o.s * 0.9, w: winOf(o.t), raw: o.t, g: slotAt(o.t) });
      }
    }
    map.forEach((c) => cands.push(c));
  } else {
    for (const o of a.onsets) {
      if (o.t < MIN_T || o.t > MAX_T) continue;
      cands.push({ t: o.t, score: o.s, w: winOf(o.t), raw: o.t, g: slotAt(o.t) });
    }
  }

  /* ---------- 2b. sync meter ----------
     100 = every turn snapped to the beat grid, 0 = turns land on the detected hits.
     Blending happens before selection so all the spacing rules see the final times. */
  const syncK = Math.max(0, Math.min(1, sync / 100));
  for (const c of cands) {
    c.t = Math.max(0.05, Math.min(a.duration - 0.05, c.g + (c.raw - c.g) * (1 - syncK)));
  }
  cands.sort((p, q) => p.t - q.t);
  // two turns can land on the same slot once quantised – keep the stronger one
  const uniq: Cand[] = [];
  for (const c of cands) {
    const last = uniq[uniq.length - 1];
    if (last && c.t - last.t < 0.005) {
      if (c.score > last.score) uniq[uniq.length - 1] = c;
    } else uniq.push(c);
  }
  cands.length = 0;
  uniq.forEach((c) => cands.push(c));

  /* ---------- 3. greedy selection per window ---------- */
  const byWin = new Map<number, number[]>();
  cands.forEach((c, i) => {
    const arr = byWin.get(c.w);
    if (arr) arr.push(i);
    else byWin.set(c.w, [i]);
  });
  const nWin = winOf(a.duration) + 1;
  const winEnergy: number[] = [];
  for (let w = 0; w < nWin; w++) {
    const s = Math.max(0, winOrigin + (w - 1) * winLen);
    const e = Math.min(a.duration, winOrigin + w * winLen);
    if (e <= s) {
      winEnergy.push(0);
      continue;
    }
    const f0 = Math.floor(s * fr);
    const f1 = Math.max(f0 + 1, Math.min(a.rms.length, Math.floor(e * fr)));
    let acc = 0;
    for (let f = f0; f < f1; f++) acc += 0.6 * a.rms[f] + 0.4 * a.env[f];
    winEnergy.push(acc / Math.max(1, f1 - f0));
  }
  const winRank = percentRanks(winEnergy);
  const selected = new Array<boolean>(cands.length).fill(false);
  // on a reliable grid the spacing rule follows the allowed rhythmic subdivision
  const minGap = grid ? Math.min(diff.minGap, (0.95 * P) / diff.subdiv) : diff.minGap;
  // the mini wave is twice as steep, so turns may sit closer together there
  const minGapAt = (t: number) => (lv.slopeAtX(lv.X(t)) > 1.5 ? minGap * 0.5 : minGap);
  const free = (i: number) => {
    const t = cands[i].t;
    const mg = minGapAt(t);
    for (let j = i - 1; j >= 0 && cands[j].t > t - mg; j--) if (selected[j]) return false;
    for (let j = i + 1; j < cands.length && cands[j].t < t + mg; j++) if (selected[j]) return false;
    return true;
  };
  byWin.forEach((idxs, w) => {
    const mult = 0.65 + 0.7 * (winRank[w] ?? 0.5);
    const K = Math.max(1, Math.round(diff.cps * winLen * mult));
    const order = idxs.slice().sort((p, q) => cands[q].score - cands[p].score || cands[p].t - cands[q].t);
    let count = 0;
    for (const i of order) {
      if (count >= K) break;
      if (free(i)) {
        selected[i] = true;
        count++;
      }
    }
  });
  let times = cands.filter((_, i) => selected[i]).map((c) => c.t);

  /* ---------- 4. fill gaps that are too long ---------- */
  const maxDx = 8.5 * UNIT; // max vertical travel of a single run
  const maxDxAt = (t: number) => (lv.slopeAtX(lv.X(t)) > 1.5 ? 6.5 * UNIT : maxDx); // mini runs stay on screen
  const maxGapSec = 1.2;
  const endT = lv.endTime;
  const midTime = (a0: number, b0: number): number => {
    const target = (lv.V(a0) + lv.V(b0)) / 2;
    let lo = a0;
    let hi = b0;
    for (let k = 0; k < 36; k++) {
      const m = (lo + hi) / 2;
      if (lv.V(m) < target) lo = m;
      else hi = m;
    }
    return (lo + hi) / 2;
  };
  const pick = (a0: number, b0: number): { t: number; raw: number } => {
    const mid0 = midTime(a0, b0);
    const span = b0 - a0;
    const mg = minGapAt(mid0);
    let best = -1;
    let bd = Infinity;
    for (const c of cands) {
      if (c.t < a0 + mg || c.t > b0 - mg) continue;
      const dd = Math.abs(c.t - mid0);
      if (dd < 0.25 * span && dd < bd) {
        bd = dd;
        best = c.t;
      }
    }
    if (best >= 0) return { t: best, raw: best };
    // no hit to borrow: place a filler turn, quantised by the sync meter
    const g = slotAt(mid0);
    return { t: g + (mid0 - g) * (1 - syncK), raw: mid0 };
  };
  const split = (a0: number, b0: number, out: number[], depth = 0) => {
    const tooLong = lv.V(b0) - lv.V(a0) > maxDxAt((a0 + b0) / 2) || b0 - a0 > maxGapSec;
    if (!tooLong || depth > 6) return;
    const cand = pick(a0, b0);
    const ok = (m: number) => {
      const mg = minGapAt(m);
      return m - a0 >= mg * 0.9 && b0 - m >= mg * 0.9;
    };
    // prefer the quantised time, but never at the cost of the spacing rule
    const m = ok(cand.t) ? cand.t : ok(cand.raw) ? cand.raw : -1;
    if (m < 0) return;
    split(a0, m, out, depth + 1);
    out.push(m);
    split(m, b0, out, depth + 1);
  };
  const filled: number[] = [];
  let prevT = 0;
  for (const t of [...times, endT]) {
    split(prevT, t, filled);
    if (t !== endT) filled.push(t);
    prevT = t;
  }
  times = filled;
  lv.turnTimes = times;

  /* ---------- 5. build the path (45° normally, steeper while mini) ---------- */
  const R = 9 * UNIT;
  const vx: number[] = [0];
  const vy: number[] = [0];
  let y = 0;
  let dir = -1; // starts descending – "release"
  let bounces = 0;
  let skipped = 0;
  const sizeBounds = Array.from(lv.sizeX).slice(1);
  /** fly from x0 to x1 in direction d, bouncing off ±R and adding a vertex wherever the slope changes */
  const travel = (x0: number, x1: number, d: number): number => {
    let cx = x0;
    for (let guard = 0; guard < 10000 && cx < x1 - 1e-7; guard++) {
      let nextB = x1;
      for (const b of sizeBounds) {
        if (b > cx + 1e-7) {
          if (b < x1 - 1e-7) nextB = b;
          break;
        }
      }
      const du = lv.S(nextB) - lv.S(cx);
      const room = Math.max(0, d > 0 ? R - y : y + R);
      if (du <= room + 1e-9) {
        y += d * du;
        cx = nextB;
        if (nextB < x1 - 1e-7) {
          vx.push(cx);
          vy.push(y);
        }
      } else {
        cx = lv.Sinv(lv.S(cx) + room);
        y += d * room;
        vx.push(cx);
        vy.push(y);
        bounces++;
        d = -d;
      }
    }
    return d;
  };
  const xs = [...times, endT].map((t) => lv.X(t));
  dir = travel(0, xs[0], dir);
  for (let i = 0; i < times.length; i++) {
    const dS = lv.S(xs[i + 1]) - lv.S(xs[i]);
    const yTurn = y - dir * dS;
    const yKeep = y + dir * dS;
    const turnOk = Math.abs(yTurn) <= R;
    const keepOk = Math.abs(yKeep) <= R;
    // gently avoid drifting to the edges: skip a turn that would end far from centre
    const prefKeep = turnOk && keepOk && Math.abs(yTurn) > 0.7 * R && Math.abs(yKeep) < Math.abs(yTurn) - UNIT;
    if (turnOk && !prefKeep) {
      vx.push(xs[i]);
      vy.push(y);
      dir = travel(xs[i], xs[i + 1], -dir);
    } else if (keepOk) {
      // a skipped turn that sits exactly on a size portal still needs the slope-change vertex
      if (sizeBounds.some((b) => Math.abs(b - xs[i]) < 1e-6)) {
        vx.push(xs[i]);
        vy.push(y);
      }
      dir = travel(xs[i], xs[i + 1], dir);
      skipped++;
    } else {
      vx.push(xs[i]);
      vy.push(y);
      dir = travel(xs[i], xs[i + 1], -dir);
    }
  }
  const xEnd = xs[xs.length - 1];
  vx.push(xEnd);
  vy.push(y);
  vx.push(xEnd + 90 * UNIT);
  vy.push(y);
  lv.vx = Float64Array.from(vx);
  lv.vy = Float64Array.from(vy);
  lv.vt = Float64Array.from(vx.map((x) => lv.T(x)));

  /* ---------- 6. describe the result as an editable spec ---------- */
  const turnList: number[] = [];
  {
    let prev = -1;
    for (let i = 0; i + 1 < vx.length; i++) {
      const d = Math.sign(vy[i + 1] - vy[i]);
      if (d === 0 || Math.abs(vx[i + 1] - vx[i]) < 1e-9) continue;
      if (d !== prev) {
        turnList.push(lv.T(vx[i]));
        prev = d;
      }
    }
  }
  return {
    turns: turnList,
    speedStart: segId[0],
    speedPortals: portalDefs.map((p) => ({ t: p.t, speed: p.to })),
    miniStart: sizeMini[0] === 1,
    sizePortals: sizeDefs.map((p) => ({ t: p.t, mini: p.mini })),
    gapBlocks: diff.gapBlocks,
    info: { bounces, skipped },
  };
}

/** Build the playable geometry for a spec. Cheap enough to run on every editor change. */
export function buildLevel(a: Analysis, diff: Difficulty, spec: LevelSpec): Level {
  const lv = new Level();
  lv.diff = diff;
  lv.duration = a.duration;
  lv.endTime = Math.max(2, a.duration - 0.1);
  lv.gap = spec.gapBlocks * UNIT;
  lv.half = lv.gap / 2;

  // speed schedule
  const sp = spec.speedPortals.filter((p) => p.t > 0).sort((p, q) => p.t - q.t);
  const segT: number[] = [0];
  const segId: number[] = [spec.speedStart];
  const segV: number[] = [SPEEDS[spec.speedStart].ups];
  const speedDefs: { t: number; from: number; to: number }[] = [];
  let curSpeed = spec.speedStart;
  for (const p of sp) {
    segT.push(p.t);
    segId.push(p.speed);
    segV.push(SPEEDS[p.speed].ups);
    speedDefs.push({ t: p.t, from: curSpeed, to: p.speed });
    curSpeed = p.speed;
  }
  const segX: number[] = [0];
  for (let i = 1; i < segT.length; i++) segX.push(segX[i - 1] + segV[i - 1] * (segT[i] - segT[i - 1]));
  lv.segT = Float64Array.from(segT);
  lv.segV = Float64Array.from(segV);
  lv.segX = Float64Array.from(segX);
  lv.segId = Uint8Array.from(segId);
  lv.startSpeed = segId[0];

  // size schedule
  const zs = spec.sizePortals.filter((p) => p.t > 0).sort((p, q) => p.t - q.t);
  const sizeT: number[] = [0];
  const sizeMini: number[] = [spec.miniStart ? 1 : 0];
  for (const p of zs) {
    sizeT.push(p.t);
    sizeMini.push(p.mini ? 1 : 0);
  }
  const sizeX = sizeT.map((t) => lv.X(t));
  const sizeSlope = sizeMini.map((m) => (m ? MINI_SLOPE : 1));
  const sizeS: number[] = [0];
  for (let i = 1; i < sizeT.length; i++) sizeS.push(sizeS[i - 1] + sizeSlope[i - 1] * (sizeX[i] - sizeX[i - 1]));
  lv.sizeT = Float64Array.from(sizeT);
  lv.sizeX = Float64Array.from(sizeX);
  lv.sizeS = Float64Array.from(sizeS);
  lv.sizeSlope = Float64Array.from(sizeSlope);

  // path: start descending, flip at every turn, add a vertex wherever the slope changes
  const xEnd = lv.X(lv.endTime);
  const turns = spec.turns.filter((t) => t > 0 && t < lv.endTime).sort((p, q) => p - q);
  lv.turnTimes = turns;
  const events: { x: number; turn: boolean }[] = turns.map((t) => ({ x: lv.X(t), turn: true }));
  for (let i = 1; i < sizeX.length; i++) if (sizeX[i] < xEnd) events.push({ x: sizeX[i], turn: false });
  events.sort((p, q) => p.x - q.x);
  const vx: number[] = [0];
  const vy: number[] = [0];
  let y = 0;
  let dir = -1;
  let cx = 0;
  for (const ev of events) {
    y += dir * (lv.S(ev.x) - lv.S(cx));
    cx = ev.x;
    vx.push(cx);
    vy.push(y);
    if (ev.turn) dir = -dir;
  }
  y += dir * (lv.S(xEnd) - lv.S(cx));
  vx.push(xEnd);
  vy.push(y);
  vx.push(xEnd + 90 * UNIT);
  vy.push(y);
  lv.vx = Float64Array.from(vx);
  lv.vy = Float64Array.from(vy);
  lv.vt = Float64Array.from(vx.map((x) => lv.T(x)));

  // portals + beat lines
  lv.portals = speedDefs.map((p) => {
    const x = lv.X(p.t);
    return { t: p.t, x, y: lv.yc(x), speed: p.to, from: p.from };
  });
  lv.sizePortals = zs.map((p) => {
    const x = lv.X(p.t);
    return { t: p.t, x, y: lv.yc(x), mini: p.mini };
  });
  if (a.gridGood) {
    const bx: number[] = [];
    const bb: number[] = [];
    a.beats.forEach((t, k) => {
      bx.push(lv.X(t));
      bb.push(k % 4 === a.downbeat ? 1 : 0);
    });
    lv.beatX = Float64Array.from(bx);
    lv.beatIsBar = Uint8Array.from(bb);
  }

  // stats
  let minInt = Infinity;
  for (let i = 1; i < turns.length; i++) minInt = Math.min(minInt, turns[i] - turns[i - 1]);
  let miniTime = 0;
  for (let i = 0; i < sizeT.length; i++) {
    if (!sizeMini[i]) continue;
    const t1 = i + 1 < sizeT.length ? sizeT[i + 1] : a.duration;
    miniTime += t1 - sizeT[i];
  }
  lv.stats = {
    turns: turns.length,
    cps: turns.length / Math.max(1, a.duration),
    portals: lv.portals.length,
    sizePortals: lv.sizePortals.length,
    miniShare: miniTime / Math.max(1, a.duration),
    speedsUsed: [...new Set<number>(segId)].sort(),
    minInterval: isFinite(minInt) ? minInt : 0,
    bounces: spec.info?.bounces ?? 0,
    skipped: spec.info?.skipped ?? 0,
  };
  return lv;
}

/** generate + build in one go */
export function generateLevel(
  a: Analysis,
  diff: Difficulty,
  portalFreq: PortalFreq = "normal",
  miniFreq: MiniFreq = "normal",
  sync: number = 100
): Level {
  return buildLevel(a, diff, generateSpec(a, diff, portalFreq, miniFreq, sync));
}

/** loudness (0..1.4) for the map display */
export function loudnessAt(a: Analysis, t: number): number {
  return sampleAt(a.rms, a.frameRate, t);
}
