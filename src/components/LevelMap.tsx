import { useEffect, useRef, useState } from "react";
import { sampleAt, type Analysis } from "../lib/audioAnalysis";
import { MINI_COLOR, NORMAL_COLOR, SPEEDS, UNIT, type Level } from "../lib/levelGen";

interface Props {
  analysis: Analysis;
  level: Level;
  startTime: number;
  onPick: (t: number) => void;
  height?: number;
}

/** Overview of the generated level: loudness, wave path, speed zones and portals. Click to choose a start position. */
export function LevelMap({ analysis, level, startTime, onPick, height = 150 }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const dragging = useRef(false);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(200, Math.floor(el.clientWidth))));
    ro.observe(el);
    setW(Math.max(200, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = w * dpr;
    cv.height = height * dpr;
    const c = cv.getContext("2d")!;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const H = height;
    const dur = analysis.duration;
    c.clearRect(0, 0, w, H);

    // speed zones
    for (let i = 0; i < level.segT.length; i++) {
      const t0 = level.segT[i];
      const t1 = i + 1 < level.segT.length ? level.segT[i + 1] : dur;
      c.fillStyle = SPEEDS[level.segId[i]].color + "24";
      c.fillRect((t0 / dur) * w, 0, ((t1 - t0) / dur) * w + 1, H);
      c.fillStyle = SPEEDS[level.segId[i]].color + "88";
      c.fillRect((t0 / dur) * w, H - 3, ((t1 - t0) / dur) * w + 1, 3);
    }

    // mini-wave zones
    for (let i = 0; i < level.sizeT.length; i++) {
      if (level.sizeSlope[i] < 1.5) continue;
      const t0 = level.sizeT[i];
      const t1 = i + 1 < level.sizeT.length ? level.sizeT[i + 1] : dur;
      c.fillStyle = MINI_COLOR + "14";
      c.fillRect((t0 / dur) * w, 0, ((t1 - t0) / dur) * w + 1, H);
      c.fillStyle = MINI_COLOR + "cc";
      c.fillRect((t0 / dur) * w, H - 8, ((t1 - t0) / dur) * w + 1, 4);
    }

    // loudness
    for (let x = 0; x < w; x += 2) {
      const r = Math.min(1, sampleAt(analysis.rms, analysis.frameRate, (x / w) * dur));
      const h = r * H * 0.55;
      c.fillStyle = "rgba(255,255,255,0.09)";
      c.fillRect(x, H - 3 - h, 1.6, h);
    }

    // bar lines
    if (analysis.gridGood) {
      c.fillStyle = "rgba(255,255,255,0.05)";
      const bar = analysis.beatPeriod * 4;
      for (let t = analysis.beatOffset + analysis.downbeat * analysis.beatPeriod; t < dur; t += bar * 4) {
        c.fillRect((t / dur) * w, 0, 1, H);
      }
    }

    // path
    const R = 9 * UNIT;
    const mid = (H - 3) / 2;
    const amp = ((H - 3) * 0.44) / R;
    c.fillStyle = level.diff.color;
    let j = 0;
    const vt = level.vt;
    while (j < vt.length && vt[j] < 0) j++;
    for (let x = 0; x < w; x++) {
      const t0 = (x / w) * dur;
      const t1 = ((x + 1) / w) * dur;
      let mn = Math.min(level.yAtT(t0), level.yAtT(t1));
      let mx = Math.max(level.yAtT(t0), level.yAtT(t1));
      while (j < vt.length && vt[j] < t0) j++;
      for (let k = j; k < vt.length && vt[k] < t1; k++) {
        mn = Math.min(mn, level.vy[k]);
        mx = Math.max(mx, level.vy[k]);
      }
      c.fillRect(x, mid - mx * amp - 0.8, 1.2, (mx - mn) * amp + 1.6);
    }

    // portals
    c.font = "700 11px Inter, sans-serif";
    c.textAlign = "left";
    for (const p of level.portals) {
      const x = (p.t / dur) * w;
      c.fillStyle = SPEEDS[p.speed].color;
      c.fillRect(x - 1, 0, 2, H);
      const label = SPEEDS[p.speed].label;
      const tw = c.measureText(label).width + 8;
      const lx = Math.min(w - tw - 1, x + 2);
      c.fillStyle = SPEEDS[p.speed].color;
      c.fillRect(lx, 4, tw, 15);
      c.fillStyle = "#06050f";
      c.fillText(label, lx + 4, 15.5);
    }

    // size portals
    level.sizePortals.forEach((p, idx) => {
      const x = (p.t / dur) * w;
      const ly = 22 + (idx % 2) * 17; // stagger so close portals don't overlap
      const col = p.mini ? MINI_COLOR : NORMAL_COLOR;
      c.fillStyle = col;
      c.fillRect(x - 0.75, 0, 1.5, H);
      const label = p.mini ? "MINI" : "NORM";
      const tw = c.measureText(label).width + 8;
      const lx = Math.min(w - tw - 1, x + 2);
      c.fillRect(lx, ly, tw, 15);
      c.fillStyle = "#06050f";
      c.fillText(label, lx + 4, ly + 11.5);
    });

    // start marker
    if (startTime > 0.05) {
      const x = (startTime / dur) * w;
      c.fillStyle = "#ffffff";
      c.fillRect(x - 1, 0, 2, H);
      c.beginPath();
      c.moveTo(x - 6, 0);
      c.lineTo(x + 6, 0);
      c.lineTo(x, 9);
      c.closePath();
      c.fill();
    }
  }, [analysis, level, startTime, w, height]);

  const pick = (clientX: number) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    let t = ((clientX - rect.left) / rect.width) * analysis.duration;
    t = Math.max(0, Math.min(level.endTime - 3, t));
    if (analysis.gridGood) {
      const bar = analysis.beatPeriod * 4;
      const first = analysis.beatOffset + analysis.downbeat * analysis.beatPeriod;
      t = Math.max(0, first + Math.round((t - first) / bar) * bar);
    }
    if (t < 1.5) t = 0;
    onPick(t);
  };

  return (
    <div ref={wrap} className="relative w-full min-w-0 max-w-full select-none overflow-hidden rounded-xl border border-white/10 bg-[#0a0920]" style={{ height }}>
      <canvas
        ref={ref}
        style={{ width: "100%", height, touchAction: "none" }}
        className="block cursor-crosshair"
        onPointerDown={(e) => {
          dragging.current = true;
          (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
          pick(e.clientX);
        }}
        onPointerMove={(e) => dragging.current && pick(e.clientX)}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
      />
    </div>
  );
}
