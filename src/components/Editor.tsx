import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { cn } from "../utils/cn";
import { sampleAt } from "../lib/audioAnalysis";
import {
  MINI_COLOR,
  NORMAL_COLOR,
  SPEEDS,
  buildLevel,
  cloneSpec,
  type Difficulty,
  type LevelSpec,
} from "../lib/levelGen";
import { fmtTime, type Song } from "../lib/song";
import type { PlayMode } from "../lib/engine";

interface Props {
  song: Song;
  diff: Difficulty;
  audioCtx: AudioContext;
  initial: LevelSpec;
  base: LevelSpec;
  edited: boolean;
  startTime: number;
  setStartTime: (t: number) => void;
  onChange: (s: LevelSpec) => void;
  onReset: () => void;
  onExit: () => void;
  onTest: (mode: PlayMode, startTime: number) => void;
}

type Tool = "select" | "turn" | "speed" | "size";
type Snap = "off" | "4" | "8" | "16" | "hits";
type Hit = { kind: "turn" | "speed" | "size"; index: number } | null;

const RULER = 28;
const ROW = 20;
const WAVE = 64;
const MAX_PPS = 700;
const FONT = "600 11px Inter, system-ui, sans-serif";

const chipW = (label: string) => 12 + label.length * 6.6;

function rr(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function lowerBoundNum(arr: ArrayLike<number>, v: number, stride = 1, n = arr.length / stride): number {
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid * stride] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const fmtPrecise = (t: number) => {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, "0")}`;
};

export function Editor(p: Props) {
  const a = p.song.analysis;
  const dur = a.duration;

  const [spec, setSpec] = useState<LevelSpec>(p.initial);
  const level = useMemo(() => buildLevel(a, p.diff, spec), [a, p.diff, spec]);
  const [tool, setTool] = useState<Tool>("select");
  const [snap, setSnap] = useState<Snap>(a.gridGood ? "16" : "hits");
  const [toolSpeed, setToolSpeed] = useState(2);
  const [sel, setSel] = useState<Hit>(null);
  const [view, setView] = useState({ start: 0, pps: 10 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [miniW, setMiniW] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [ticks, setTicks] = useState(true);
  const [hist, setHist] = useState({ undo: 0, redo: 0 });
  const [edited, setEdited] = useState(p.edited);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef(0);
  const flash = (m: string) => {
    setToast(m);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 1700);
  };

  const undoRef = useRef<LevelSpec[]>([]);
  const redoRef = useRef<LevelSpec[]>([]);
  const mainRef = useRef<HTMLCanvasElement>(null);
  const miniRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const miniWrapRef = useRef<HTMLDivElement>(null);
  const hover = useRef<{ x: number; y: number } | null>(null);
  const playhead = useRef<number | null>(null);
  const dragRef = useRef<
    | null
    | { mode: "pan"; x0: number; start0: number; moved: boolean; click: boolean }
    | { mode: "item"; hit: NonNullable<Hit>; before: LevelSpec; moved: boolean }
    | { mode: "mini" }
  >(null);
  const spaceDown = useRef(false);
  const gapStart = useRef<LevelSpec | null>(null);
  const fitAll = useRef(true);
  const rafRef = useRef(0);
  const previewRef = useRef<null | { src: AudioBufferSourceNode; gain: GainNode; base: number; timer: number; raf: number; lastT: number }>(null);

  /* ------------ path points (time-domain) ------------ */
  const pts = useMemo(() => {
    const ts: number[] = [0, level.endTime];
    for (let i = 0; i < level.vt.length; i++) {
      const t = level.vt[i];
      if (t >= 0 && t <= level.endTime) ts.push(t);
    }
    for (const pt of level.portals) ts.push(pt.t);
    ts.sort((x, y) => x - y);
    const arr = new Float64Array(ts.length * 2);
    let ymin = Infinity;
    let ymax = -Infinity;
    ts.forEach((t, i) => {
      const y = level.yc(level.X(t));
      arr[2 * i] = t;
      arr[2 * i + 1] = y;
      ymin = Math.min(ymin, y);
      ymax = Math.max(ymax, y);
    });
    return { arr, n: ts.length, ymin, ymax };
  }, [level]);

  /* ------------ live state mirror for the canvas code ------------ */
  const S = useRef({ a, spec, level, tool, snap, sel, view, size, miniW, pts, startTime: p.startTime, toolSpeed, color: p.diff.color });
  S.current = { a, spec, level, tool, snap, sel, view, size, miniW, pts, startTime: p.startTime, toolSpeed, color: p.diff.color };

  const clampView = useCallback(
    (v: { start: number; pps: number }, w = S.current.size.w) => {
      const minPps = Math.max(0.5, w / dur);
      const pps = Math.max(minPps, Math.min(MAX_PPS, v.pps));
      const start = Math.max(0, Math.min(Math.max(0, dur - w / pps), v.start));
      return { start, pps };
    },
    [dur]
  );

  /* ------------ geometry helpers ------------ */
  const geom = () => {
    const st = S.current;
    const w = st.size.w;
    const h = st.size.h;
    const pathTop = RULER + ROW * 2 + 8;
    const pathBot = h - WAVE - 8;
    const pathH = Math.max(40, pathBot - pathTop);
    const lo = st.pts.ymin - st.level.half;
    const hi = st.pts.ymax + st.level.half;
    const range = Math.max(160, hi - lo);
    const yScale = Math.min(1.6, (pathH - 16) / range);
    const yMid = (lo + hi) / 2;
    const v = st.view;
    return {
      w,
      h,
      pathTop,
      pathBot,
      pathH,
      yScale,
      yMid,
      sx: (t: number) => (t - v.start) * v.pps,
      sy: (y: number) => pathTop + pathH / 2 - (y - yMid) * yScale,
      tAt: (x: number) => v.start + x / v.pps,
    };
  };

  const handlesVisible = () => {
    const st = S.current;
    if (st.view.pps < 14) return false;
    const t0 = st.view.start;
    const t1 = t0 + st.size.w / st.view.pps;
    const i0 = lowerBoundNum(st.spec.turns, t0 - 0.5);
    const i1 = lowerBoundNum(st.spec.turns, t1 + 0.5);
    return i1 - i0 <= 700;
  };

  /* ------------ snapping + labels ------------ */
  const slotLen = () => {
    const sn = S.current.snap;
    const P = a.beatPeriod;
    if (sn === "4") return P;
    if (sn === "8") return P / 2;
    if (sn === "16") return P / 4;
    return 0;
  };

  const snapT = (t: number, portal = false) => {
    const st = S.current;
    if (st.snap === "hits" && !portal) {
      const o = a.onsets;
      const i = lowerBoundNumObj(o, t);
      let best = t;
      let bd = 0.06;
      for (let j = Math.max(0, i - 2); j < Math.min(o.length, i + 2); j++) {
        const d = Math.abs(o[j].t - t);
        if (d < bd) {
          bd = d;
          best = o[j].t;
        }
      }
      return best;
    }
    let slot = st.snap === "hits" ? a.beatPeriod : slotLen();
    if (portal && slot > 0 && slot < a.beatPeriod) slot = a.beatPeriod; // portals always sit on a beat
    if (slot <= 0) return t;
    return a.beatOffset + Math.round((t - a.beatOffset) / slot) * slot;
  };

  const posLabel = (t: number) => {
    const P = a.beatPeriod;
    const k = Math.round(((t - a.beatOffset) / P) * 1e4) / 1e4; // kill float noise so 4.99999 reads as beat 1 of the next bar
    const kb = Math.floor(k);
    const bar = Math.floor((kb - a.downbeat) / 4) + 1;
    const beat = ((((kb - a.downbeat) % 4) + 4) % 4) + 1 + (k - kb);
    return `Bar ${bar} · beat ${beat.toFixed(2)}`;
  };

  /* ------------ hit testing ------------ */
  const hitTest = (mx: number, my: number): Hit => {
    const st = S.current;
    const g = geom();
    const inSpeedRow = my >= RULER && my < RULER + ROW;
    const inSizeRow = my >= RULER + ROW && my < RULER + ROW * 2;
    const inPath = my >= g.pathTop - 4 && my <= g.pathBot + 4;
    let best: Hit = null;
    let bd = Infinity;
    if (inSpeedRow || inPath) {
      st.spec.speedPortals.forEach((pt, i) => {
        const x = g.sx(pt.t);
        const label = SPEEDS[pt.speed].label;
        let d = Math.abs(mx - x);
        if (inSpeedRow && mx >= x - 3 && mx <= x + chipW(label)) d = 0;
        else if (!inPath || d > 6) return;
        if (d < bd) {
          bd = d;
          best = { kind: "speed", index: i };
        }
      });
    }
    if (inSizeRow || inPath) {
      st.spec.sizePortals.forEach((pt, i) => {
        const x = g.sx(pt.t);
        const label = pt.mini ? "MINI" : "NORM";
        let d = Math.abs(mx - x);
        if (inSizeRow && mx >= x - 3 && mx <= x + chipW(label)) d = 0;
        else if (!inPath || d > 6) return;
        if (d < bd) {
          bd = d;
          best = { kind: "size", index: i };
        }
      });
    }
    if (inPath && handlesVisible()) {
      const t0 = g.tAt(mx - 14);
      const t1 = g.tAt(mx + 14);
      const i0 = lowerBoundNum(st.spec.turns, t0);
      const i1 = lowerBoundNum(st.spec.turns, t1);
      let td = 11;
      for (let i = i0; i < i1; i++) {
        const t = st.spec.turns[i];
        const d = Math.hypot(mx - g.sx(t), my - g.sy(st.level.yAtT(t)));
        if (d < td) {
          td = d;
          best = { kind: "turn", index: i };
          bd = -1;
        }
      }
    }
    return best;
  };

  /* ------------ drawing ------------ */
  const draw = useCallback(() => {
    const cv = mainRef.current;
    const st = S.current;
    const { w, h } = st.size;
    if (!cv || w < 10 || h < 10) return;
    const c = cv.getContext("2d")!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const g = geom();
    const { level: lv, spec: sp, view: vw, sel: sl } = st;
    const t0 = vw.start;
    const t1 = t0 + w / vw.pps;
    const half = lv.half;
    c.font = FONT;
    c.textAlign = "left";
    c.textBaseline = "alphabetic";

    c.fillStyle = "#090820";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "rgba(255,255,255,0.03)";
    c.fillRect(0, RULER, w, ROW * 2);

    /* speed + size zones */
    for (let i = 0; i < lv.segT.length; i++) {
      const ts = lv.segT[i];
      const te = i + 1 < lv.segT.length ? lv.segT[i + 1] : dur;
      if (te < t0 || ts > t1) continue;
      const x0 = g.sx(ts);
      const x1 = g.sx(te);
      const col = SPEEDS[lv.segId[i]].color;
      c.fillStyle = col + "16";
      c.fillRect(x0, RULER, x1 - x0, h - RULER);
      c.fillStyle = col + "66";
      c.fillRect(x0, RULER, x1 - x0, ROW - 2);
    }
    for (let i = 0; i < lv.sizeT.length; i++) {
      if (lv.sizeSlope[i] < 1.5) continue;
      const ts = lv.sizeT[i];
      const te = i + 1 < lv.sizeT.length ? lv.sizeT[i + 1] : dur;
      if (te < t0 || ts > t1) continue;
      const x0 = g.sx(ts);
      const x1 = g.sx(te);
      c.fillStyle = MINI_COLOR + "14";
      c.fillRect(x0, RULER + ROW * 2, x1 - x0, h - RULER - ROW * 2);
      c.fillStyle = MINI_COLOR + "77";
      c.fillRect(x0, RULER + ROW, x1 - x0, ROW - 2);
    }

    /* beat grid */
    const P = a.beatPeriod;
    const beatPx = P * vw.pps;
    if (a.gridGood && beatPx > 0.5) {
      const k0 = Math.max(0, Math.floor((t0 - a.beatOffset) / P));
      const k1 = Math.ceil((t1 - a.beatOffset) / P);
      const sub = beatPx / 4 >= 9;
      for (let k = k0; k <= k1; k++) {
        const t = a.beatOffset + k * P;
        const bar = (((k - a.downbeat) % 4) + 4) % 4 === 0;
        const barNo = Math.floor((k - a.downbeat) / 4);
        if (beatPx < 7 && !bar) continue;
        if (beatPx * 4 < 7 && barNo % 4 !== 0) continue;
        const x = g.sx(t);
        c.fillStyle = bar ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.06)";
        c.fillRect(x, g.pathTop - 6, 1, g.pathBot - g.pathTop + 12);
        if (sub) {
          c.fillStyle = "rgba(255,255,255,0.03)";
          for (let q = 1; q < 4; q++) c.fillRect(g.sx(t + (q * P) / 4), g.pathTop - 6, 1, g.pathBot - g.pathTop + 12);
        }
      }
    }

    /* waveform + hits */
    const wy = h - WAVE;
    c.fillStyle = "rgba(0,0,0,0.25)";
    c.fillRect(0, wy, w, WAVE);
    for (let x = 0; x < w; x += 2) {
      const r = Math.min(1, sampleAt(a.rms, a.frameRate, vw.start + x / vw.pps));
      const bh = r * (WAVE - 22);
      c.fillStyle = "rgba(255,255,255,0.13)";
      c.fillRect(x, h - 4 - bh, 1.6, bh);
    }
    {
      const o = a.onsets;
      const i0 = lowerBoundNumObj(o, t0 - 0.1);
      const dense = vw.pps < 20;
      c.fillStyle = dense ? "rgba(255,225,77,0.35)" : "rgba(255,225,77,0.8)";
      for (let i = i0; i < o.length && o[i].t <= t1 + 0.1; i++) {
        const bh = (0.25 + 0.6 * Math.min(1, o[i].s)) * (WAVE - 22);
        c.fillRect(g.sx(o[i].t) - 0.5, h - 4 - bh, dense ? 1 : 1.6, bh);
      }
    }
    c.fillStyle = "rgba(255,255,255,0.45)";
    c.fillText("loudness · detected hits", 8, wy + 13);
    {
      const i0 = lowerBoundNum(sp.turns, t0 - 0.1);
      c.fillStyle = "#38f2ff";
      for (let i = i0; i < sp.turns.length && sp.turns[i] <= t1 + 0.1; i++) c.fillRect(g.sx(sp.turns[i]) - 0.5, wy + 2, 1.2, 10);
    }

    /* corridor */
    {
      const arr = st.pts.arr;
      const n = st.pts.n;
      const i0 = Math.max(0, lowerBoundNum(arr, t0 - 1, 2, n) - 1);
      const i1 = Math.min(n - 1, lowerBoundNum(arr, t1 + 1, 2, n) + 1);
      const dense = (i1 - i0) / Math.max(1, w) > 0.3; // vertices closer than ~3px: draw an envelope instead
      if (dense) {
        // per-pixel envelope of the centre line (and the corridor around it)
        let j = i0;
        for (let x = 0; x < w; x++) {
          const ta = g.tAt(x);
          const tb = g.tAt(x + 1);
          let mn = Math.min(lv.yAtT(ta), lv.yAtT(tb));
          let mx = Math.max(lv.yAtT(ta), lv.yAtT(tb));
          while (j < n && arr[2 * j] < ta) j++;
          for (let k = j; k < n && arr[2 * k] < tb; k++) {
            mn = Math.min(mn, arr[2 * k + 1]);
            mx = Math.max(mx, arr[2 * k + 1]);
          }
          const yTop = g.sy(mx + half);
          const yBot = g.sy(mn - half);
          c.fillStyle = st.color + "30";
          c.fillRect(x, yTop, 1, Math.max(1, yBot - yTop));
          const y0 = g.sy(mx);
          c.fillStyle = st.color;
          c.fillRect(x, y0, 1, Math.max(1.4, g.sy(mn) - y0));
        }
      } else {
        c.beginPath();
        for (let i = i0; i <= i1; i++) {
          const x = g.sx(arr[2 * i]);
          const y = g.sy(arr[2 * i + 1] + half);
          if (i === i0) c.moveTo(x, y);
          else c.lineTo(x, y);
        }
        for (let i = i1; i >= i0; i--) c.lineTo(g.sx(arr[2 * i]), g.sy(arr[2 * i + 1] - half));
        c.closePath();
        c.fillStyle = st.color + "2e";
        c.fill();
        c.lineJoin = "miter";
        for (const off of [half, -half]) {
          c.beginPath();
          for (let i = i0; i <= i1; i++) {
            const x = g.sx(arr[2 * i]);
            const y = g.sy(arr[2 * i + 1] + off);
            if (i === i0) c.moveTo(x, y);
            else c.lineTo(x, y);
          }
          c.lineWidth = 1.2;
          c.strokeStyle = st.color + "bb";
          c.stroke();
        }
        c.beginPath();
        for (let i = i0; i <= i1; i++) {
          const x = g.sx(arr[2 * i]);
          const y = g.sy(arr[2 * i + 1]);
          if (i === i0) c.moveTo(x, y);
          else c.lineTo(x, y);
        }
        c.lineWidth = 1.6;
        c.strokeStyle = "#ffffff";
        c.globalAlpha = 0.85;
        c.stroke();
        c.globalAlpha = 1;
      }
    }

    /* turn handles */
    const showHandles = handlesVisible();
    if (showHandles) {
      const i0 = lowerBoundNum(sp.turns, t0 - 0.2);
      for (let i = i0; i < sp.turns.length && sp.turns[i] <= t1 + 0.2; i++) {
        const t = sp.turns[i];
        const x = g.sx(t);
        const y = g.sy(lv.yAtT(t));
        const isSel = sl?.kind === "turn" && sl.index === i;
        c.beginPath();
        c.arc(x, y, isSel ? 6 : 3.4, 0, Math.PI * 2);
        c.fillStyle = isSel ? "#ffe14d" : "#ffffff";
        c.fill();
        c.lineWidth = 1.5;
        c.strokeStyle = isSel ? "#000" : st.color;
        c.stroke();
      }
    } else {
      c.fillStyle = "rgba(255,255,255,0.55)";
      c.fillText("Scroll to zoom in and edit individual turns", 10, g.pathBot - 4);
    }

    /* portals */
    const drawChip = (x: number, row: number, label: string, col: string, selected: boolean) => {
      const wdt = chipW(label);
      const y = RULER + row * ROW + 1;
      rr(c, x - 1, y, wdt, ROW - 4, 5);
      c.fillStyle = col;
      c.fill();
      if (selected) {
        c.lineWidth = 2;
        c.strokeStyle = "#fff";
        c.stroke();
      }
      c.fillStyle = "#06050f";
      c.fillText(label, x + 5, y + 12.5);
    };
    sp.speedPortals.forEach((pt, i) => {
      const x = g.sx(pt.t);
      if (x < -60 || x > w + 10) return;
      const isSel = sl?.kind === "speed" && sl.index === i;
      const col = SPEEDS[pt.speed].color;
      c.fillStyle = col;
      c.globalAlpha = isSel ? 1 : 0.75;
      c.fillRect(x - (isSel ? 1.5 : 0.75), RULER + ROW * 2, isSel ? 3 : 1.5, h - RULER - ROW * 2);
      c.globalAlpha = 1;
      drawChip(x, 0, SPEEDS[pt.speed].label, col, isSel);
    });
    sp.sizePortals.forEach((pt, i) => {
      const x = g.sx(pt.t);
      if (x < -60 || x > w + 10) return;
      const isSel = sl?.kind === "size" && sl.index === i;
      const col = pt.mini ? MINI_COLOR : NORMAL_COLOR;
      c.fillStyle = col;
      c.globalAlpha = isSel ? 1 : 0.75;
      c.fillRect(x - (isSel ? 1.5 : 0.75), RULER + ROW * 2, isSel ? 3 : 1.5, h - RULER - ROW * 2);
      c.globalAlpha = 1;
      drawChip(x, 1, pt.mini ? "MINI" : "NORM", col, isSel);
    });
    // start labels
    c.fillStyle = "rgba(255,255,255,0.55)";
    if (g.sx(0) > -80) {
      c.fillText(`start ${SPEEDS[sp.speedStart].label}`, Math.max(4, g.sx(0) + 5), RULER + 14);
      c.fillText(sp.miniStart ? "start MINI" : "start normal", Math.max(4, g.sx(0) + 5), RULER + ROW + 14);
    }

    /* start cursor */
    {
      const x = g.sx(st.startTime);
      if (x >= -4 && x <= w + 4) {
        c.fillStyle = "#ffffff";
        c.fillRect(x - 0.75, RULER, 1.5, h - RULER);
        c.beginPath();
        c.moveTo(x - 6, 0);
        c.lineTo(x + 6, 0);
        c.lineTo(x, 9);
        c.closePath();
        c.fill();
      }
    }

    /* hover / tool ghost */
    const hv = hover.current;
    if (hv && hv.x >= 0 && hv.x <= w && hv.y >= 0 && hv.y <= h && !dragRef.current) {
      const tt = g.tAt(hv.x);
      c.fillStyle = "rgba(255,255,255,0.18)";
      c.fillRect(hv.x, RULER, 1, h - RULER);
      if (st.tool !== "select") {
        const gt = snapT(tt, st.tool !== "turn");
        const gx = g.sx(gt);
        const col = st.tool === "turn" ? "#38f2ff" : st.tool === "speed" ? SPEEDS[st.toolSpeed].color : MINI_COLOR;
        c.save();
        c.setLineDash([4, 4]);
        c.strokeStyle = col;
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(gx, RULER);
        c.lineTo(gx, h);
        c.stroke();
        c.restore();
      }
    }

    /* playhead */
    if (playhead.current != null) {
      const x = g.sx(playhead.current);
      c.fillStyle = "#ffe14d";
      c.fillRect(x - 1, RULER, 2, h - RULER);
      const y = g.sy(lv.yAtT(playhead.current));
      c.beginPath();
      c.arc(x, y, 5, 0, Math.PI * 2);
      c.fillStyle = "#ffe14d";
      c.fill();
    }

    /* ruler */
    c.fillStyle = "rgba(8,7,28,0.96)";
    c.fillRect(0, 0, w, RULER);
    c.fillStyle = "rgba(255,255,255,0.12)";
    c.fillRect(0, RULER - 1, w, 1);
    const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    const step = steps.find((s) => s * vw.pps >= 70) ?? 300;
    c.fillStyle = "rgba(255,255,255,0.7)";
    c.textAlign = "left";
    for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) {
      const x = g.sx(t);
      c.fillRect(x, RULER - 7, 1, 7);
      c.fillText(step < 1 ? `${Math.floor(t / 60)}:${(t % 60).toFixed(step < 0.25 ? 2 : 1).padStart(step < 0.25 ? 5 : 4, "0")}` : fmtTime(t), x + 3, 12);
    }
    if (a.gridGood) {
      const barPx = beatPx * 4;
      const every = barPx >= 44 ? 1 : barPx >= 22 ? 2 : barPx >= 11 ? 4 : barPx >= 5.5 ? 8 : 16;
      const first = a.beatOffset + a.downbeat * P;
      const b0 = Math.max(0, Math.floor((t0 - first) / (4 * P)));
      c.fillStyle = "rgba(255,225,77,0.65)";
      for (let b = b0; ; b++) {
        const t = first + b * 4 * P;
        if (t > t1) break;
        if (b % every !== 0) continue;
        c.fillText(String(b + 1), g.sx(t) + 3, 24);
      }
    }
    if (hv && hv.x >= 0 && hv.x <= w && hv.y > 0 && hv.y <= h) {
      const tt = g.tAt(hv.x);
      const label = `${fmtPrecise(tt)} · ${posLabel(tt)}`;
      const tw = c.measureText(label).width + 12;
      const tx = Math.max(2, Math.min(w - tw - 2, hv.x - tw / 2));
      rr(c, tx, 3, tw, 20, 6);
      c.fillStyle = "rgba(255,255,255,0.95)";
      c.fill();
      c.fillStyle = "#08071c";
      c.fillText(label, tx + 6, 17);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const drawMini = useCallback(() => {
    const cv = miniRef.current;
    const st = S.current;
    const w = st.miniW;
    const h = 56;
    if (!cv || w < 10) return;
    const c = cv.getContext("2d")!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const lv = st.level;
    c.fillStyle = "#090820";
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < lv.segT.length; i++) {
      const ts = lv.segT[i];
      const te = i + 1 < lv.segT.length ? lv.segT[i + 1] : dur;
      c.fillStyle = SPEEDS[lv.segId[i]].color + "24";
      c.fillRect((ts / dur) * w, 0, ((te - ts) / dur) * w + 1, h);
      c.fillStyle = SPEEDS[lv.segId[i]].color + "99";
      c.fillRect((ts / dur) * w, h - 3, ((te - ts) / dur) * w + 1, 3);
    }
    for (let i = 0; i < lv.sizeT.length; i++) {
      if (lv.sizeSlope[i] < 1.5) continue;
      const ts = lv.sizeT[i];
      const te = i + 1 < lv.sizeT.length ? lv.sizeT[i + 1] : dur;
      c.fillStyle = MINI_COLOR + "cc";
      c.fillRect((ts / dur) * w, h - 7, ((te - ts) / dur) * w + 1, 3);
    }
    for (let x = 0; x < w; x += 2) {
      const r = Math.min(1, sampleAt(a.rms, a.frameRate, (x / w) * dur));
      c.fillStyle = "rgba(255,255,255,0.1)";
      c.fillRect(x, h - 8 - r * 24, 1.6, r * 24);
    }
    const arr = st.pts.arr;
    const n = st.pts.n;
    const span = Math.max(1, st.pts.ymax - st.pts.ymin);
    const my = (y: number) => 8 + (1 - (y - st.pts.ymin) / span) * (h - 24);
    c.fillStyle = st.color;
    let j = 0;
    for (let x = 0; x < w; x++) {
      const ta = (x / w) * dur;
      const tb = ((x + 1) / w) * dur;
      let mn = Math.min(lv.yAtT(ta), lv.yAtT(tb));
      let mx = Math.max(lv.yAtT(ta), lv.yAtT(tb));
      while (j < n && arr[2 * j] < ta) j++;
      for (let k = j; k < n && arr[2 * k] < tb; k++) {
        mn = Math.min(mn, arr[2 * k + 1]);
        mx = Math.max(mx, arr[2 * k + 1]);
      }
      const y0 = my(mx);
      c.fillRect(x, y0, 1, Math.max(1.2, my(mn) - y0));
    }
    // viewport
    const vx0 = (st.view.start / dur) * w;
    const vx1 = ((st.view.start + st.size.w / st.view.pps) / dur) * w;
    c.fillStyle = "rgba(255,255,255,0.14)";
    c.fillRect(vx0, 0, vx1 - vx0, h);
    c.strokeStyle = "rgba(255,255,255,0.85)";
    c.lineWidth = 1.5;
    c.strokeRect(vx0 + 0.75, 0.75, Math.max(2, vx1 - vx0 - 1.5), h - 1.5);
    // cursor + playhead
    c.fillStyle = "#fff";
    c.fillRect((st.startTime / dur) * w - 0.75, 0, 1.5, h);
    if (playhead.current != null) {
      c.fillStyle = "#ffe14d";
      c.fillRect((playhead.current / dur) * w - 1, 0, 2, h);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const schedule = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      draw();
      drawMini();
    });
  }, [draw, drawMini]);

  /* ------------ sizing ------------ */
  useEffect(() => {
    const el = wrapRef.current;
    const mel = miniWrapRef.current;
    if (!el || !mel) return;
    const ro = new ResizeObserver(() => {
      setSize({ w: Math.floor(el.clientWidth), h: Math.floor(el.clientHeight) });
      setMiniW(Math.floor(mel.clientWidth));
    });
    ro.observe(el);
    ro.observe(mel);
    setSize({ w: Math.floor(el.clientWidth), h: Math.floor(el.clientHeight) });
    setMiniW(Math.floor(mel.clientWidth));
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cv = mainRef.current;
    if (cv && size.w > 0) {
      cv.width = Math.round(size.w * dpr);
      cv.height = Math.round(size.h * dpr);
    }
    if (size.w > 0) {
      setView((v) => (fitAll.current ? { start: 0, pps: size.w / dur } : clampView(v, size.w)));
    }
    schedule();
  }, [size, dur, clampView, schedule]);

  useEffect(() => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cv = miniRef.current;
    if (cv && miniW > 0) {
      cv.width = Math.round(miniW * dpr);
      cv.height = Math.round(56 * dpr);
    }
    schedule();
  }, [miniW, schedule]);

  useEffect(() => {
    schedule();
  }, [spec, level, tool, snap, sel, view, p.startTime, toolSpeed, schedule]);

  /* ------------ history ------------ */
  const syncHist = () => setHist({ undo: undoRef.current.length, redo: redoRef.current.length });
  const pushUndo = (prev: LevelSpec) => {
    undoRef.current.push(prev);
    if (undoRef.current.length > 200) undoRef.current.shift();
    redoRef.current = [];
    syncHist();
  };
  const commitLive = (next: LevelSpec) => {
    setSpec(next);
    setEdited(true);
    p.onChange(next);
  };
  const record = (next: LevelSpec) => {
    pushUndo(S.current.spec);
    commitLive(next);
  };
  const undo = () => {
    const prev = undoRef.current.pop();
    if (!prev) return;
    redoRef.current.push(S.current.spec);
    setSel(null);
    commitLive(prev);
    syncHist();
  };
  const redo = () => {
    const nxt = redoRef.current.pop();
    if (!nxt) return;
    undoRef.current.push(S.current.spec);
    setSel(null);
    commitLive(nxt);
    syncHist();
  };
  const resetAll = () => {
    pushUndo(S.current.spec);
    const fresh = cloneSpec(p.base);
    setSpec(fresh);
    setSel(null);
    setEdited(false);
    p.onReset();
  };

  /* ------------ editing ops ------------ */
  const endT = level.endTime;

  const addTurn = (t: number) => {
    const tt = Math.max(0.1, Math.min(endT - 0.1, snapT(t)));
    if (S.current.spec.turns.some((x) => Math.abs(x - tt) < 0.012)) {
      flash("There is already a turn there – click a free spot, or switch snap to Off");
      return;
    }
    const next = cloneSpec(S.current.spec);
    next.turns.push(tt);
    next.turns.sort((x, y) => x - y);
    record(next);
    setSel({ kind: "turn", index: next.turns.indexOf(tt) });
  };
  const addSpeed = (t: number) => {
    const tt = Math.max(1, Math.min(endT - 1, snapT(t, true)));
    const next = cloneSpec(S.current.spec);
    next.speedPortals.push({ t: tt, speed: S.current.toolSpeed });
    next.speedPortals.sort((x, y) => x.t - y.t);
    record(next);
    setSel({ kind: "speed", index: next.speedPortals.findIndex((x) => x.t === tt) });
  };
  const addSize = (t: number) => {
    const tt = Math.max(1, Math.min(endT - 1, snapT(t, true)));
    const lv = S.current.level;
    const miniNow = lv.slopeAtX(lv.X(tt)) > 1.5;
    const next = cloneSpec(S.current.spec);
    next.sizePortals.push({ t: tt, mini: !miniNow });
    next.sizePortals.sort((x, y) => x.t - y.t);
    record(next);
    setSel({ kind: "size", index: next.sizePortals.findIndex((x) => x.t === tt) });
  };
  const removeItem = (h: NonNullable<Hit>) => {
    const next = cloneSpec(S.current.spec);
    if (h.kind === "turn") next.turns.splice(h.index, 1);
    else if (h.kind === "speed") next.speedPortals.splice(h.index, 1);
    else next.sizePortals.splice(h.index, 1);
    record(next);
    setSel(null);
  };

  const itemTime = (h: NonNullable<Hit>, sp = S.current.spec) =>
    h.kind === "turn" ? sp.turns[h.index] : h.kind === "speed" ? sp.speedPortals[h.index]?.t : sp.sizePortals[h.index]?.t;

  const setItemTime = (base: LevelSpec, h: NonNullable<Hit>, t: number) => {
    const next = cloneSpec(base);
    if (h.kind === "turn") {
      const arr = next.turns;
      const lo = Math.max(0.1, (arr[h.index - 1] ?? 0) + 0.02);
      const hi = Math.min(endT - 0.1, (arr[h.index + 1] ?? endT) - 0.02);
      arr[h.index] = Math.max(lo, Math.min(hi, t));
    } else {
      const arr = h.kind === "speed" ? next.speedPortals : next.sizePortals;
      const lo = Math.max(1, (arr[h.index - 1]?.t ?? 0) + 0.25);
      const hi = Math.min(endT - 1, (arr[h.index + 1]?.t ?? endT) - 0.25);
      arr[h.index].t = Math.max(lo, Math.min(hi, t));
    }
    return next;
  };

  const nudge = (dir: number, fine: boolean) => {
    const h = S.current.sel;
    if (!h) return;
    const t = itemTime(h);
    if (t == null) return;
    const slot = slotLen() || 0.02;
    const step = fine ? 0.01 : h.kind === "turn" ? slot : Math.max(slot, a.beatPeriod);
    record(setItemTime(S.current.spec, h, t + dir * step));
  };

  /* ------------ zoom / pan ------------ */
  const zoomAt = (factor: number, anchorX: number) => {
    setView((v) => {
      const minPps = Math.max(0.5, S.current.size.w / dur);
      const tA = v.start + anchorX / v.pps;
      const pps = Math.max(minPps, Math.min(MAX_PPS, v.pps * factor));
      const nv = clampView({ start: tA - anchorX / pps, pps });
      fitAll.current = nv.pps <= minPps + 1e-6;
      return nv;
    });
  };
  const fit = () => {
    fitAll.current = true;
    setView({ start: 0, pps: Math.max(0.5, S.current.size.w / dur) });
  };

  useEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        fitAll.current = false;
        const d = e.shiftKey && Math.abs(e.deltaX) < 1 ? e.deltaY : e.deltaX;
        setView((v) => clampView({ start: v.start + d / v.pps, pps: v.pps }));
      } else {
        zoomAt(Math.exp(-e.deltaY * 0.0016), x);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clampView]);

  /* ------------ pointer interaction ------------ */
  const local = (e: RPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    const { x, y } = local(e);
    const st = S.current;
    e.currentTarget.setPointerCapture(e.pointerId);
    const g = geom();
    if (e.button === 1 || spaceDown.current) {
      dragRef.current = { mode: "pan", x0: e.clientX, start0: st.view.start, moved: false, click: false };
      return;
    }
    if (e.button !== 0) return;
    const hit = hitTest(x, y);
    const t = g.tAt(x);
    const sameKind = hit && ((st.tool === "turn" && hit.kind === "turn") || (st.tool === "speed" && hit.kind === "speed") || (st.tool === "size" && hit.kind === "size"));
    if (st.tool === "select" || sameKind) {
      if (hit) {
        setSel(hit);
        dragRef.current = { mode: "item", hit, before: st.spec, moved: false };
      } else {
        setSel(null);
        dragRef.current = { mode: "pan", x0: e.clientX, start0: st.view.start, moved: false, click: true };
      }
      return;
    }
    if (y < RULER) return;
    if (st.tool === "turn") addTurn(t);
    else if (st.tool === "speed") addSpeed(t);
    else if (st.tool === "size") addSize(t);
  };

  const onMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const { x, y } = local(e);
    hover.current = { x, y };
    const d = dragRef.current;
    if (d && d.mode === "pan") {
      const dx = e.clientX - d.x0;
      if (Math.abs(dx) > 3) d.moved = true;
      if (d.moved) {
        fitAll.current = false;
        setView((v) => clampView({ start: d.start0 - dx / v.pps, pps: v.pps }));
      }
    } else if (d && d.mode === "item") {
      const g = geom();
      d.moved = true;
      const t = snapT(g.tAt(x), d.hit.kind !== "turn");
      commitLive(setItemTime(d.before, d.hit, t)); // clamped between neighbours, so the selection index stays valid
    }
    schedule();
  };

  const onUp = (e: RPointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d) return;
    const { x } = local(e);
    if (d.mode === "pan" && d.click && !d.moved) {
      const t = Math.max(0, Math.min(endT - 3, snapT(geom().tAt(x), true)));
      p.setStartTime(t < 1.5 ? 0 : t);
    } else if (d.mode === "item" && d.moved) {
      if (d.before !== S.current.spec) pushUndo(d.before);
    }
    schedule();
  };

  const onLeave = () => {
    hover.current = null;
    schedule();
  };

  const onContext = (e: RMouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    const hit = hitTest(e.clientX - r.left, e.clientY - r.top);
    if (hit) removeItem(hit);
  };

  const miniPick = (e: RPointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const t = ((e.clientX - r.left) / r.width) * dur;
    fitAll.current = false;
    setView((v) => clampView({ start: t - S.current.size.w / v.pps / 2, pps: v.pps }));
  };

  /* ------------ audio preview ------------ */
  const stopPreview = useCallback(() => {
    const pv = previewRef.current;
    previewRef.current = null;
    if (pv) {
      clearInterval(pv.timer);
      cancelAnimationFrame(pv.raf);
      try {
        pv.gain.gain.setTargetAtTime(0, p.audioCtx.currentTime, 0.02);
        pv.src.stop(p.audioCtx.currentTime + 0.1);
      } catch {
        /* already stopped */
      }
    }
    playhead.current = null;
    setPlaying(false);
    schedule();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.audioCtx, schedule]);

  const startPreview = () => {
    const ctx = p.audioCtx;
    ctx.resume().catch(() => undefined);
    stopPreview();
    const from = Math.max(0, Math.min(dur - 0.5, S.current.startTime));
    const src = ctx.createBufferSource();
    src.buffer = p.song.buffer;
    const gain = ctx.createGain();
    gain.gain.value = 0.85;
    src.connect(gain);
    gain.connect(ctx.destination);
    const when = ctx.currentTime + 0.06;
    src.start(when, from);
    const pv = { src, gain, base: when - from, timer: 0, raf: 0, lastT: from - 0.001 };
    previewRef.current = pv;
    const click = (at: number) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "square";
      osc.frequency.value = 1700;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.35, at + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.045);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.06);
    };
    pv.timer = window.setInterval(() => {
      const now = ctx.currentTime - pv.base;
      if (!tickRef.current) {
        pv.lastT = now + 0.3;
        return;
      }
      const turns = S.current.spec.turns;
      let i = lowerBoundNum(turns, pv.lastT + 1e-6);
      for (; i < turns.length && turns[i] < now + 0.3; i++) {
        const at = pv.base + turns[i];
        if (at >= ctx.currentTime) click(at);
      }
      pv.lastT = now + 0.3;
    }, 50);
    const loop = () => {
      if (previewRef.current !== pv) return;
      const t = ctx.currentTime - pv.base;
      if (t >= dur) {
        stopPreview();
        return;
      }
      playhead.current = Math.max(from, t);
      // follow the playhead
      const st = S.current;
      const vEnd = st.view.start + st.size.w / st.view.pps;
      if (playhead.current > vEnd - (vEnd - st.view.start) * 0.1 || playhead.current < st.view.start) {
        if (st.view.pps > st.size.w / dur + 1e-6) setView((v) => clampView({ start: playhead.current! - (st.size.w / v.pps) * 0.2, pps: v.pps }));
      }
      schedule();
      pv.raf = requestAnimationFrame(loop);
    };
    pv.raf = requestAnimationFrame(loop);
    setPlaying(true);
  };
  const tickRef = useRef(ticks);
  tickRef.current = ticks;
  const togglePreview = () => (previewRef.current ? stopPreview() : startPreview());

  useEffect(() => () => stopPreview(), [stopPreview]);

  /* ------------ keyboard ------------ */
  const keyRef = useRef<(e: KeyboardEvent, down: boolean) => void>(() => undefined);
  keyRef.current = (e, down) => {
    const tgt = e.target as HTMLElement | null;
    if (tgt && (tgt.tagName === "INPUT" || tgt.tagName === "TEXTAREA")) return;
    if (e.code === "Space") {
      spaceDown.current = down;
      if (down) {
        e.preventDefault();
        if (!e.repeat) togglePreview();
      }
      return;
    }
    if (!down) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.code === "KeyZ") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (mod && e.code === "KeyY") {
      e.preventDefault();
      redo();
    } else if (e.code === "Delete" || e.code === "Backspace") {
      if (S.current.sel) {
        e.preventDefault();
        removeItem(S.current.sel);
      }
    } else if (e.code === "ArrowLeft") {
      e.preventDefault();
      nudge(-1, e.shiftKey);
    } else if (e.code === "ArrowRight") {
      e.preventDefault();
      nudge(1, e.shiftKey);
    } else if (e.code === "Escape") {
      setSel(null);
    } else if (!mod) {
      if (e.code === "KeyV") setTool("select");
      else if (e.code === "KeyT") setTool("turn");
      else if (e.code === "KeyS") setTool("speed");
      else if (e.code === "KeyM") setTool("size");
      else if (e.code === "KeyF") fit();
      else if (e.code === "Equal" || e.code === "NumpadAdd") zoomAt(1.5, S.current.size.w / 2);
      else if (e.code === "Minus" || e.code === "NumpadSubtract") zoomAt(1 / 1.5, S.current.size.w / 2);
    }
  };
  useEffect(() => {
    const kd = (e: KeyboardEvent) => keyRef.current(e, true);
    const ku = (e: KeyboardEvent) => keyRef.current(e, false);
    window.addEventListener("keydown", kd);
    window.addEventListener("keyup", ku);
    return () => {
      window.removeEventListener("keydown", kd);
      window.removeEventListener("keyup", ku);
    };
  }, []);

  /* ------------ UI ------------ */
  const selTime = sel ? itemTime(sel) : undefined;
  const selPrev = sel?.kind === "turn" && sel.index > 0 ? spec.turns[sel.index] - spec.turns[sel.index - 1] : null;
  const st = level.stats;
  const cursorT = p.startTime;

  const toolBtn = (id: Tool, label: string, key: string, color: string) => (
    <button
      key={id}
      onClick={() => setTool(id)}
      className={cn(
        "rounded-lg border px-3 py-1.5 text-sm font-semibold transition",
        tool === id ? "text-white" : "border-white/10 bg-white/[0.03] text-white/65 hover:bg-white/[0.08]"
      )}
      style={tool === id ? { borderColor: color, background: color + "26" } : undefined}
      title={`${label} (${key})`}
    >
      {label} <span className="ml-1 text-[10px] opacity-50">{key}</span>
    </button>
  );

  const btn = "rounded-lg border border-white/12 bg-white/[0.05] px-3 py-1.5 text-sm font-semibold text-white/85 transition hover:bg-white/[0.12] disabled:opacity-35 disabled:hover:bg-white/[0.05]";

  return (
    <div className="fixed inset-0 overflow-y-auto bg-[#070616] text-white lg:overflow-hidden">
    <div className="flex min-h-full flex-col lg:h-full lg:min-h-0">
      {/* header */}
      <header className="flex flex-wrap items-center gap-2 border-b border-white/10 bg-[#0b0a24] px-3 py-2">
        <button onClick={() => { stopPreview(); p.onExit(); }} className={btn}>
          ← Back
        </button>
        <div className="mr-2 min-w-0">
          <div className="font-display truncate text-xl leading-none">
            Level editor <span style={{ color: p.diff.color }}>· {p.diff.name}</span>
            {edited && <span className="ml-2 rounded-full bg-[#ffe14d]/15 px-2 py-0.5 align-middle text-[11px] font-bold text-[#ffe14d]">edited</span>}
          </div>
          <div className="truncate text-[11px] text-white/45">{p.song.name} · {fmtTime(dur)}</div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button onClick={undo} disabled={!hist.undo} className={btn} title="Undo (Ctrl+Z)">↶ Undo</button>
          <button onClick={redo} disabled={!hist.redo} className={btn} title="Redo (Ctrl+Y)">↷ Redo</button>
          <button onClick={resetAll} className={btn} title="Throw away all edits and regenerate">Reset</button>
          <button
            onClick={togglePreview}
            className="rounded-lg px-3 py-1.5 text-sm font-bold text-[#2b2000] transition"
            style={{ background: playing ? "#ff9f2e" : "#ffe14d" }}
          >
            {playing ? "■ Stop" : "♪ Preview"} <span className="text-[10px] opacity-60">Space</span>
          </button>
          <button
            onClick={() => { stopPreview(); p.onTest("auto", cursorT); }}
            className={btn}
          >
            ◉ Watch from {fmtTime(cursorT)}
          </button>
          <button
            onClick={() => { stopPreview(); p.onTest("play", cursorT); }}
            className="font-display rounded-lg px-4 py-1.5 text-lg text-[#06260f] transition active:translate-y-px"
            style={{ background: "linear-gradient(180deg,#8dffb0,#2fd66a)", boxShadow: "0 3px 0 #0f8a3b" }}
          >
            ▶ Play from {fmtTime(cursorT)}
          </button>
        </div>
      </header>

      <div className="flex flex-1 flex-col lg:min-h-0 lg:flex-row">
        {/* main column */}
        <div className="flex min-w-0 flex-col lg:min-h-0 lg:flex-1">
          <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-3 py-2">
            {toolBtn("select", "Select", "V", "#ffffff")}
            {toolBtn("turn", "+ Turn", "T", "#38f2ff")}
            {toolBtn("speed", "+ Speed portal", "S", SPEEDS[toolSpeed].color)}
            {toolBtn("size", "+ Mini portal", "M", MINI_COLOR)}
            <span className="mx-1 hidden h-6 w-px bg-white/15 sm:block" />
            <div className="flex items-center gap-1 text-[11px] text-white/50">
              Snap
              {(["off", "4", "8", "16", "hits"] as Snap[]).map((s) => (
                <button
                  key={s}
                  onClick={() => setSnap(s)}
                  className={cn(
                    "rounded-md border px-2 py-1 text-xs font-semibold",
                    snap === s ? "border-[#ffe14d] bg-[#ffe14d]/15 text-[#ffe14d]" : "border-white/10 text-white/60 hover:bg-white/10"
                  )}
                >
                  {s === "off" ? "Off" : s === "hits" ? "Hits" : `1/${s}`}
                </button>
              ))}
            </div>
            <div className="ml-auto flex items-center gap-1">
              <button onClick={() => zoomAt(1 / 1.6, size.w / 2)} className={btn} aria-label="Zoom out">−</button>
              <button onClick={() => zoomAt(1.6, size.w / 2)} className={btn} aria-label="Zoom in">+</button>
              <button onClick={fit} className={btn}>Fit all</button>
            </div>
          </div>

          <div ref={miniWrapRef} className="h-14 w-full shrink-0 border-b border-white/10">
            <canvas
              ref={miniRef}
              style={{ width: "100%", height: 56, touchAction: "none" }}
              className="block cursor-pointer"
              onPointerDown={(e) => {
                dragRef.current = { mode: "mini" };
                e.currentTarget.setPointerCapture(e.pointerId);
                miniPick(e);
              }}
              onPointerMove={(e) => dragRef.current?.mode === "mini" && miniPick(e)}
              onPointerUp={() => (dragRef.current = null)}
              onPointerCancel={() => (dragRef.current = null)}
            />
          </div>

          <div ref={wrapRef} className="relative h-[420px] min-w-0 shrink-0 overflow-hidden lg:h-auto lg:min-h-[300px] lg:flex-1">
            <canvas
              ref={mainRef}
              style={{ width: size.w, height: size.h, touchAction: "none" }}
              className={cn("absolute inset-0 block", tool === "select" ? "cursor-default" : "cursor-crosshair")}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
              onPointerLeave={onLeave}
              onContextMenu={onContext}
            />
            {toast && (
              <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-full border border-white/20 bg-black/85 px-4 py-1.5 text-sm font-semibold text-white shadow-lg">
                {toast}
              </div>
            )}
          </div>
          <div className="border-t border-white/10 px-3 py-1.5 text-[11px] leading-relaxed text-white/45">
            <b className="text-white/65">Wheel</b> zoom · <b className="text-white/65">drag</b> empty space to pan · <b className="text-white/65">click</b> empty space to set the start cursor ·{" "}
            <b className="text-white/65">drag</b> a dot/portal to move it · <b className="text-white/65">right-click</b> or Del to delete · <b className="text-white/65">← →</b> nudge ·{" "}
            yellow ticks = detected hits, cyan ticks = your turns
          </div>
        </div>

        {/* inspector */}
        <aside className="w-full shrink-0 space-y-3 border-t border-white/10 bg-[#0b0a24] p-3 lg:w-[320px] lg:overflow-y-auto lg:border-l lg:border-t-0">
          <Panel title="Selection">
            {!sel || selTime == null ? (
              <p className="text-sm text-white/45">Nothing selected. Click a turn dot or a portal on the timeline.</p>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="font-display text-lg capitalize" style={{ color: sel.kind === "turn" ? "#38f2ff" : sel.kind === "speed" ? SPEEDS[spec.speedPortals[sel.index].speed].color : spec.sizePortals[sel.index].mini ? MINI_COLOR : NORMAL_COLOR }}>
                    {sel.kind === "turn" ? "Turn" : sel.kind === "speed" ? "Speed portal" : "Size portal"}
                  </div>
                  <div className="text-xs text-white/50">#{sel.index + 1}</div>
                </div>
                <div className="rounded-lg bg-white/[0.05] px-3 py-2 text-sm">
                  <div className="font-mono text-white/90">{fmtPrecise(selTime)}</div>
                  <div className="text-[11px] text-white/50">{posLabel(selTime)}</div>
                  {selPrev != null && <div className="text-[11px] text-white/50">{(selPrev * 1000).toFixed(0)} ms after the previous turn</div>}
                </div>
                {sel.kind === "speed" && (
                  <div>
                    <div className="mb-1 text-[11px] uppercase tracking-wider text-white/45">Speed</div>
                    <div className="grid grid-cols-5 gap-1">
                      {SPEEDS.map((s) => (
                        <button
                          key={s.id}
                          onClick={() => {
                            const next = cloneSpec(spec);
                            next.speedPortals[sel.index].speed = s.id;
                            record(next);
                          }}
                          className={cn("rounded-md border py-1.5 text-sm font-bold", spec.speedPortals[sel.index].speed === s.id ? "text-[#06050f]" : "border-white/10 text-white/70 hover:bg-white/10")}
                          style={spec.speedPortals[sel.index].speed === s.id ? { background: s.color, borderColor: s.color } : { color: s.color }}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {sel.kind === "size" && (
                  <button
                    onClick={() => {
                      const next = cloneSpec(spec);
                      next.sizePortals[sel.index].mini = !next.sizePortals[sel.index].mini;
                      record(next);
                    }}
                    className={btn + " w-full"}
                  >
                    Switch to {spec.sizePortals[sel.index].mini ? "NORMAL" : "MINI"}
                  </button>
                )}
                <div className="grid grid-cols-3 gap-2">
                  <button onClick={() => nudge(-1, false)} className={btn}>◀</button>
                  <button onClick={() => nudge(1, false)} className={btn}>▶</button>
                  <button onClick={() => removeItem(sel)} className={btn + " !border-red-400/40 !text-red-300"}>Delete</button>
                </div>
                <button onClick={() => p.setStartTime(Math.max(0, Math.min(endT - 3, selTime - 1.5)))} className={btn + " w-full"}>
                  Set start cursor just before it
                </button>
              </div>
            )}
          </Panel>

          <Panel title="Speed for new portals">
            <div className="grid grid-cols-5 gap-1">
              {SPEEDS.map((s) => (
                <button
                  key={s.id}
                  onClick={() => {
                    setToolSpeed(s.id);
                    setTool("speed");
                  }}
                  className={cn("rounded-md border py-1.5 text-sm font-bold", toolSpeed === s.id ? "text-[#06050f]" : "border-white/10 hover:bg-white/10")}
                  style={toolSpeed === s.id ? { background: s.color, borderColor: s.color } : { color: s.color }}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[11px] text-white/45">Pick a speed, then click the timeline with the speed tool. Portals snap to the beat.</p>
          </Panel>

          <Panel title="Level settings">
            <div className="mb-3">
              <div className="mb-1 flex items-center justify-between text-[11px] uppercase tracking-wider text-white/45">
                <span>Corridor size</span>
                <span className="font-display text-sm normal-case tracking-normal text-white/80">{spec.gapBlocks.toFixed(1)} blocks</span>
              </div>
              <input
                type="range"
                min={1.2}
                max={8}
                step={0.1}
                value={spec.gapBlocks}
                aria-label="Corridor size"
                className="h-8 w-full"
                onPointerDown={() => {
                  gapStart.current = S.current.spec;
                }}
                onChange={(e) => {
                  const next = cloneSpec(S.current.spec);
                  next.gapBlocks = parseFloat(e.target.value);
                  commitLive(next);
                }}
                onPointerUp={() => {
                  if (gapStart.current && gapStart.current.gapBlocks !== S.current.spec.gapBlocks) pushUndo(gapStart.current);
                  gapStart.current = null;
                }}
              />
            </div>
            <div className="mb-1 text-[11px] uppercase tracking-wider text-white/45">Start speed</div>
            <div className="mb-3 grid grid-cols-5 gap-1">
              {SPEEDS.map((s) => (
                <button
                  key={s.id}
                  onClick={() => {
                    const next = cloneSpec(spec);
                    next.speedStart = s.id;
                    record(next);
                  }}
                  className={cn("rounded-md border py-1.5 text-sm font-bold", spec.speedStart === s.id ? "text-[#06050f]" : "border-white/10 hover:bg-white/10")}
                  style={spec.speedStart === s.id ? { background: s.color, borderColor: s.color } : { color: s.color }}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <label className="flex cursor-pointer items-center justify-between rounded-lg bg-white/[0.04] px-3 py-2 text-sm">
              <span>Start as mini wave</span>
              <input
                type="checkbox"
                checked={spec.miniStart}
                onChange={() => {
                  const next = cloneSpec(spec);
                  next.miniStart = !next.miniStart;
                  record(next);
                }}
                className="h-4 w-4"
              />
            </label>
            <label className="mt-2 flex cursor-pointer items-center justify-between rounded-lg bg-white/[0.04] px-3 py-2 text-sm">
              <span>Tick sound on turns (preview)</span>
              <input type="checkbox" checked={ticks} onChange={() => setTicks((v) => !v)} className="h-4 w-4" />
            </label>
          </Panel>

          <Panel title="Level stats">
            <div className="grid grid-cols-2 gap-2 text-sm">
              <Stat label="Turns" value={st.turns} />
              <Stat label="Taps / sec" value={st.cps.toFixed(1)} />
              <Stat label="Speed portals" value={st.portals} />
              <Stat label="Size portals" value={st.sizePortals} />
              <Stat label="Mini wave" value={`${Math.round(st.miniShare * 100)}%`} />
              <Stat label="Fastest tap" value={st.minInterval ? `${(st.minInterval * 1000).toFixed(0)} ms` : "–"} />
            </div>
          </Panel>
        </aside>
      </div>
      </div>
    </div>
  );
}

function lowerBoundNumObj(o: { t: number }[], t: number): number {
  let lo = 0;
  let hi = o.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (o[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
      <h3 className="font-display mb-2 text-base tracking-wide text-white/85">{title}</h3>
      {children}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-lg bg-white/[0.05] px-2.5 py-1.5">
      <div className="text-[10px] uppercase tracking-wider text-white/40">{label}</div>
      <div className="font-display text-lg leading-tight">{value}</div>
    </div>
  );
}

