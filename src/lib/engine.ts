/**
 * Game engine: plays the song through WebAudio, simulates the wave on the
 * audio clock (so visuals and gameplay stay perfectly in sync with the music)
 * and renders everything to a canvas.
 */
import { MINI_COLOR, MINI_SLOPE, NORMAL_COLOR, SPEEDS, UNIT, type Level, type Portal, type SizePortal } from "./levelGen";
import { sampleAt, type Analysis } from "./audioAnalysis";

export type PlayMode = "play" | "auto" | "noclip";
export type EngineState = "running" | "dead" | "paused" | "complete";

export interface EngineEvent {
  type: "death" | "complete" | "pause" | "resume" | "attempt";
  percent?: number;
  attempt?: number;
}

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  audioCtx: AudioContext;
  buffer: AudioBuffer;
  analysis: Analysis;
  level: Level;
  mode: PlayMode;
  startTime: number;
  volume: number;
  onEvent?: (e: EngineEvent) => void;
}

const GRACE = 0.45; // seconds of forgiveness at the start of every attempt
const HIT_R = 2.5; // wave hit radius in world units
const MINI_K = 0.58; // size of the mini wave relative to the normal one
const VIEW_BLOCKS = 12;
const PLAYER_FRAC = 0.3;
const PLAYER_COLOR = "#38f2ff";
const PLAYER_COLOR2 = "#ff3df0";
const FONT = "'Lilita One', 'Trebuchet MS', 'Arial Rounded MT Bold', sans-serif";

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  rot: number;
  vr: number;
}

function lowerBound(arr: Float64Array, v: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export class Engine {
  state: EngineState = "running";
  attempt = 0;
  mode: PlayMode;

  private o: EngineOptions;
  private level: Level;
  private an: Analysis;
  private actx: AudioContext;
  private c: CanvasRenderingContext2D;
  private canvas: HTMLCanvasElement;
  private ro: ResizeObserver;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private scale = 1;

  private px = 0;
  private py = 0;
  private dir = -1;
  private hold = false;
  private trail: { x: number; y: number }[] = [];
  private particles: Particle[] = [];
  private simT = 0;
  private lastT = 0;
  private graceUntil = 0;
  private base = 0;
  private startTime: number;
  private master: GainNode;
  private src: AudioBufferSourceNode | null = null;
  private srcGain: GainNode | null = null;
  private lastCt = -1;
  private lastCtPerf = 0;
  private camX = 0;
  private camY = 0;
  private hue = 210;
  private shake = 0;
  private flash = 0;
  private deadAt = 0;
  private raf = 0;
  private lastFrame = 0;
  private destroyed = false;
  private crashing = false;
  private mini = false;
  private sparkAcc = 0;
  private endX: number;

  constructor(o: EngineOptions) {
    this.o = o;
    this.level = o.level;
    this.an = o.analysis;
    this.actx = o.audioCtx;
    this.canvas = o.canvas;
    this.mode = o.mode;
    this.startTime = Math.max(0, Math.min(o.startTime, o.level.endTime - 1));
    this.c = o.canvas.getContext("2d")!;
    this.master = this.actx.createGain();
    this.master.gain.value = o.volume;
    this.master.connect(this.actx.destination);
    this.endX = o.level.X(o.level.endTime);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(o.canvas);
    this.resize();
    this.hue = SPEEDS[this.level.speedIdAt(this.startTime)].hue;
  }

  /* ---------------- public API ---------------- */

  start() {
    this.actx.resume().catch(() => undefined);
    this.beginAttempt();
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  setVolume(v: number) {
    this.master.gain.value = v;
  }

  setHold(h: boolean) {
    if (h === this.hold) {
      return;
    }
    this.hold = h;
    if (this.state === "running" && this.mode !== "auto") {
      this.advance(this.songTime());
      if (this.state === "running") this.setDir(h ? 1 : -1);
    }
  }

  /** pointer/key pressed – also used to quickly restart after a crash */
  press() {
    if (this.state === "dead" && performance.now() - this.deadAt > 450) this.beginAttempt();
  }

  restart() {
    if (this.state === "paused") {
      this.actx.resume().catch(() => undefined);
    }
    this.beginAttempt();
  }

  pause() {
    if (this.state !== "running") return;
    this.state = "paused";
    this.actx.suspend().catch(() => undefined);
    this.o.onEvent?.({ type: "pause" });
  }

  resume() {
    if (this.state !== "paused") return;
    this.actx.resume().catch(() => undefined);
    this.lastCt = -1;
    this.state = "running";
    this.graceUntil = Math.max(this.graceUntil, this.lastT + 0.6);
    this.lastFrame = performance.now();
    this.o.onEvent?.({ type: "resume" });
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.stopSource(0);
    try {
      this.master.disconnect();
    } catch {
      /* ignore */
    }
    if (this.actx.state === "suspended") this.actx.resume().catch(() => undefined);
  }

  /* ---------------- audio clock ---------------- */

  private outLatency(): number {
    const l = (this.actx as AudioContext & { outputLatency?: number }).outputLatency;
    return Math.min(0.25, Math.max(0, l || 0));
  }

  private ctxNow(): number {
    const ct = this.actx.currentTime;
    const pn = performance.now();
    if (ct !== this.lastCt) {
      this.lastCt = ct;
      this.lastCtPerf = pn;
      return ct;
    }
    return ct + Math.min(0.04, (pn - this.lastCtPerf) / 1000);
  }

  private songTime(): number {
    return this.ctxNow() - this.base;
  }

  private stopSource(fade = 0.12) {
    const s = this.src;
    const g = this.srcGain;
    this.src = null;
    this.srcGain = null;
    if (!s || !g) return;
    try {
      const now = this.actx.currentTime;
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(g.gain.value, now);
      g.gain.linearRampToValueAtTime(0, now + Math.max(0.005, fade));
      s.stop(now + Math.max(0.01, fade) + 0.02);
    } catch {
      /* already stopped */
    }
    setTimeout(() => {
      try {
        s.disconnect();
        g.disconnect();
      } catch {
        /* ignore */
      }
    }, 400);
  }

  /* ---------------- attempts ---------------- */

  private beginAttempt() {
    this.stopSource(0.02);
    this.attempt++;
    const lv = this.level;
    const lead = this.startTime < 0.05 ? 1.15 : 0.85;
    const now = this.actx.currentTime;
    const when = now + lead;
    const src = this.actx.createBufferSource();
    src.buffer = this.o.buffer;
    const g = this.actx.createGain();
    src.connect(g);
    g.connect(this.master);
    src.start(when, this.startTime);
    this.src = src;
    this.srcGain = g;
    this.base = when - this.startTime + this.outLatency();
    this.lastCt = -1;

    const t0 = this.startTime - lead;
    this.simT = t0;
    this.lastT = t0;
    this.graceUntil = this.startTime + GRACE;
    this.px = this.xAt(t0);
    this.py = lv.yAtT(this.startTime);
    this.dir = this.hold ? 1 : -1;
    this.mini = lv.slopeAtX(lv.X(this.startTime)) > 1.5;
    this.trail = [{ x: this.px, y: this.py }];
    this.particles = particlesKeepSparks(this.particles);
    this.crashing = false;
    this.state = "running";
    this.flash = 0;
    this.shake = 0;
    this.camY = this.py;
    this.camX = this.px - (this.w * PLAYER_FRAC) / this.scale;
    this.o.onEvent?.({ type: "attempt", attempt: this.attempt });
  }

  private xAt(t: number): number {
    if (t >= this.startTime) return this.level.X(t);
    return this.level.X(this.startTime) + this.level.speedAt(this.startTime) * (t - this.startTime);
  }

  private setDir(d: number) {
    if (d === this.dir) return;
    if (this.lastT >= this.startTime) this.trail.push({ x: this.px, y: this.py });
    this.dir = d;
  }

  private advance(t: number) {
    if (this.state !== "running" || t <= this.simT) return;
    const lv = this.level;
    if (t < this.startTime) {
      this.simT = t;
      this.lastT = t;
      this.px = this.xAt(t);
      this.trail[0] = { x: this.xAt(this.startTime - 1.2), y: this.py };
      return;
    }
    const a = Math.max(this.simT, this.startTime);
    if (this.simT < this.startTime) this.px = lv.X(this.startTime);
    const total = t - a;
    const n = Math.max(1, Math.min(600, Math.ceil(total / 0.004)));
    const step = total / n;
    for (let s = 1; s <= n; s++) {
      const tt = a + step * s;
      const nx = lv.X(tt);
      const dy = lv.S(nx) - lv.S(this.px); // vertical travel (steeper while mini)
      this.px = nx;
      this.lastT = tt;
      if (this.mode === "auto") {
        this.py = lv.yc(nx);
        const d = lv.dirAtX(nx);
        if (d !== 0) this.setDir(d);
      } else {
        this.py += this.dir * dy;
      }
      const nowMini = lv.slopeAtX(nx) > 1.5;
      if (nowMini !== this.mini) {
        this.mini = nowMini;
        this.trail.push({ x: this.px, y: this.py });
      }
      const yc = lv.yc(nx);
      if (tt < this.graceUntil && this.mode !== "auto") {
        this.py += (yc - this.py) * (1 - Math.exp(-14 * step));
        continue;
      }
      if (this.mode === "auto") continue;
      const off = Math.abs(this.py - yc);
      const out = off > lv.half - (this.mini ? HIT_R * 0.55 : HIT_R) && tt < lv.endTime;
      if (this.mode === "noclip") {
        this.crashing = out;
      } else if (out) {
        this.simT = tt;
        this.die();
        return;
      }
      if (tt >= lv.endTime) break;
    }
    this.simT = t;
    this.lastT = t;
    if (t >= lv.endTime) this.complete();
  }

  private die() {
    this.state = "dead";
    this.deadAt = performance.now();
    this.stopSource(0.06);
    this.shake = 1;
    this.flash = 1;
    const sx = this.px;
    const sy = this.py;
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 80 + Math.random() * 420;
      this.particles.push({
        x: sx,
        y: sy,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0.6 + Math.random() * 0.7,
        max: 1.3,
        size: 3 + Math.random() * 7,
        color: Math.random() < 0.5 ? PLAYER_COLOR : Math.random() < 0.5 ? "#ffffff" : PLAYER_COLOR2,
        rot: Math.random() * 6,
        vr: (Math.random() - 0.5) * 14,
      });
    }
    const percent = Math.max(0, Math.min(100, (this.lastT / this.level.endTime) * 100));
    this.o.onEvent?.({ type: "death", percent, attempt: this.attempt });
  }

  private complete() {
    if (this.state !== "running") return;
    this.state = "complete";
    this.flash = 0.6;
    for (let i = 0; i < 60; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 100 + Math.random() * 380;
      this.particles.push({
        x: this.px,
        y: this.py,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 0.8 + Math.random() * 0.9,
        max: 1.7,
        size: 3 + Math.random() * 6,
        color: ["#ffe14d", "#38f2ff", "#ff3df0", "#4dff7a"][i % 4],
        rot: Math.random() * 6,
        vr: (Math.random() - 0.5) * 10,
      });
    }
    this.o.onEvent?.({ type: "complete", percent: 100, attempt: this.attempt });
  }

  /* ---------------- frame loop ---------------- */

  private frame = (now: number) => {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.update(dt);
    this.render(dt);
  };

  private resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = Math.max(100, rect.width);
    this.h = Math.max(100, rect.height);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.scale = Math.min(this.h / (VIEW_BLOCKS * UNIT), this.w / (20 * UNIT));
  }

  private update(dt: number) {
    const lv = this.level;
    if (this.state === "running") {
      const t = this.songTime();
      this.advance(t);
      const tc = Math.max(this.lastT, this.startTime);
      // camera: smoothed look-ahead of the centre line
      let s = 0;
      for (let k = -4; k <= 4; k++) s += lv.yAtT(tc + k * 0.1 + 0.05);
      const target = s / 9;
      const lim = Math.max(UNIT, (this.h / this.scale) / 2 - 3.4 * UNIT);
      this.camY += (target - this.camY) * (1 - Math.exp(-dt * 14));
      this.camY = Math.max(this.py - lim, Math.min(this.py + lim, this.camY));
      this.camX = this.px - (this.w * PLAYER_FRAC) / this.scale;
      // wave dust
      this.sparkAcc += dt * 70;
      while (this.sparkAcc >= 1 && this.lastT >= this.startTime) {
        this.sparkAcc -= 1;
        this.particles.push({
          x: this.px - 4,
          y: this.py + (Math.random() - 0.5) * 6,
          vx: -20 - Math.random() * 40,
          vy: (Math.random() - 0.5) * 70,
          life: 0.3 + Math.random() * 0.25,
          max: 0.55,
          size: (1.5 + Math.random() * 2.5) * (this.mini ? 0.6 : 1),
          color: this.crashing ? "#ff4d4d" : Math.random() < 0.3 ? "#ffffff" : PLAYER_COLOR,
          rot: 0,
          vr: 0,
        });
      }
    } else if (this.state === "dead") {
      if (performance.now() - this.deadAt > 950) this.beginAttempt();
    }
    // particles
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      if (this.state === "dead" || this.state === "complete") p.vy -= 260 * dt;
    }
    this.shake = Math.max(0, this.shake - dt * 2.8);
    this.flash = Math.max(0, this.flash - dt * 3.2);
    // trim trail
    while (this.trail.length > 2 && this.trail[1].x < this.px - 16 * UNIT) this.trail.shift();
  }

  /* ---------------- rendering ---------------- */

  private render(dt: number) {
    const c = this.c;
    const lv = this.level;
    const W = this.w;
    const H = this.h;
    const scale = this.scale;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.lineJoin = "miter";
    c.lineCap = "butt";
    c.globalAlpha = 1;

    const t = this.lastT;
    const tp = Math.max(0, t);
    const pulse = sampleAt(this.an.pulse, this.an.frameRate, tp);
    const targetHue = SPEEDS[lv.speedIdAt(Math.max(0, tp))].hue;
    const dh = ((targetHue - this.hue + 540) % 360) - 180;
    this.hue = (this.hue + dh * (1 - Math.exp(-dt * 2.2)) + 360) % 360;
    const hue = this.hue;

    // shake
    let camX = this.camX;
    let camY = this.camY;
    if (this.shake > 0) {
      camX += (Math.random() - 0.5) * this.shake * 14;
      camY += (Math.random() - 0.5) * this.shake * 14;
    }
    const sx = (x: number) => (x - camX) * scale;
    const sy = (y: number) => H / 2 - (y - camY) * scale;

    /* background */
    const bg = c.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, `hsl(${hue}, 62%, ${21 + pulse * 8}%)`);
    bg.addColorStop(1, `hsl(${(hue + 40) % 360}, 70%, ${10 + pulse * 4}%)`);
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);

    // parallax squares
    const span = W + 400;
    for (let i = 0; i < 18; i++) {
      const size = 50 + ((i * 53) % 110);
      const par = camX * scale * (0.1 + (i % 3) * 0.07);
      const x = ((((i * 197) % span) - par) % span + span) % span - 200;
      const y = ((i * 131) % H) - ((camY * scale * 0.12) % H);
      c.fillStyle = `hsla(${hue}, 85%, 62%, ${0.035 + pulse * 0.05})`;
      c.fillRect(x, y, size, size);
    }

    // beat lines
    const viewW = W / scale;
    if (lv.beatX.length) {
      let i = lowerBound(lv.beatX, camX - 10);
      for (; i < lv.beatX.length; i++) {
        const bx = lv.beatX[i];
        if (bx > camX + viewW + 10) break;
        const bar = lv.beatIsBar[i] === 1;
        c.fillStyle = `hsla(${hue}, 90%, 80%, ${(bar ? 0.1 : 0.045) + (bar ? pulse * 0.07 : 0)})`;
        c.fillRect(sx(bx) - (bar ? 2 : 1), 0, bar ? 4 : 2, H);
      }
    }

    /* corridor walls */
    this.drawWalls(c, camX, camY, viewW, hue, pulse, sx, sy);

    /* finish line */
    if (this.endX > camX - 60 && this.endX < camX + viewW + 60) {
      const x = sx(this.endX);
      const y0 = sy(lv.yc(this.endX) + lv.half);
      const y1 = sy(lv.yc(this.endX) - lv.half);
      const sq = 0.5 * UNIT * scale;
      for (let col = 0; col < 3; col++) {
        for (let yy = y0, r = 0; yy < y1; yy += sq, r++) {
          c.fillStyle = (r + col) % 2 ? "#ffffff" : "#111111";
          c.fillRect(x + col * sq, yy, sq, Math.min(sq, y1 - yy));
        }
      }
      c.font = `${Math.max(14, 0.9 * UNIT * scale)}px ${FONT}`;
      c.textAlign = "center";
      c.fillStyle = "#fff";
      c.fillText("FINISH", x + 1.5 * sq, y0 - 12);
    }

    /* portals */
    for (const p of lv.portals) {
      if (p.x < camX - 3 * UNIT || p.x > camX + viewW + 3 * UNIT) continue;
      this.drawPortal(c, p, sx, sy, t);
    }

    for (const p of lv.sizePortals) {
      if (p.x < camX - 3 * UNIT || p.x > camX + viewW + 3 * UNIT) continue;
      this.drawSizePortal(c, p, sx, sy, t);
    }

    /* particles (behind player) */
    for (const p of this.particles) {
      const a = Math.max(0, Math.min(1, p.life / Math.min(p.max, 0.5)));
      c.globalAlpha = a;
      c.fillStyle = p.color;
      const s = p.size * scale;
      if (p.vr !== 0) {
        c.save();
        c.translate(sx(p.x), sy(p.y));
        c.rotate(p.rot);
        c.fillRect(-s / 2, -s / 2, s, s);
        c.restore();
      } else {
        c.fillRect(sx(p.x) - s / 2, sy(p.y) - s / 2, s, s);
      }
    }
    c.globalAlpha = 1;

    /* wave trail + player */
    if (this.state !== "dead") {
      const flat = this.lastT < this.startTime;
      const pts = this.trail;
      const k = this.mini ? MINI_K : 1;
      const tw = 0.27 * UNIT * scale * k;
      const x0 = sx(this.px - 14 * UNIT);
      const grad = c.createLinearGradient(x0, 0, sx(this.px), 0);
      const col = this.crashing ? "255,77,77" : "56,242,255";
      grad.addColorStop(0, `rgba(${col},0)`);
      grad.addColorStop(1, `rgba(${col},1)`);
      const glow = c.createLinearGradient(x0, 0, sx(this.px), 0);
      glow.addColorStop(0, `rgba(${col},0)`);
      glow.addColorStop(1, `rgba(${col},0.3)`);
      c.lineJoin = "miter";
      c.miterLimit = 6;
      c.beginPath();
      c.moveTo(sx(pts[0].x), sy(pts[0].y));
      for (let i = 1; i < pts.length; i++) c.lineTo(sx(pts[i].x), sy(pts[i].y));
      c.lineTo(sx(this.px), sy(this.py));
      c.lineWidth = tw * 2.4;
      c.strokeStyle = glow;
      c.stroke();
      c.lineWidth = tw;
      c.strokeStyle = grad;
      c.stroke();
      c.lineWidth = tw * 0.4;
      c.strokeStyle = `rgba(255,255,255,0.85)`;
      c.stroke();
      const ang = flat ? 0 : -this.dir * Math.atan(this.mini ? MINI_SLOPE : 1);
      this.drawPlayer(c, sx(this.px), sy(this.py), ang, scale * k);
    }

    /* finish / death flash */
    if (this.flash > 0) {
      c.fillStyle = this.state === "complete" ? `rgba(255,255,255,${this.flash * 0.5})` : `rgba(255,255,255,${this.flash * 0.35})`;
      c.fillRect(0, 0, W, H);
    }

    this.drawHud(c, t);
  }

  private drawWalls(
    c: CanvasRenderingContext2D,
    camX: number,
    camY: number,
    viewW: number,
    hue: number,
    pulse: number,
    sx: (x: number) => number,
    sy: (y: number) => number
  ) {
    const lv = this.level;
    const scale = this.scale;
    const H = this.h;
    const x0 = camX - 40;
    const x1 = camX + viewW + 40;
    const pts: number[] = [x0, lv.yc(x0)];
    const i0 = lv.vIndex(x0);
    const first = x0 < lv.vx[0] ? 0 : i0 + 1;
    for (let i = first; i < lv.vx.length && lv.vx[i] < x1; i++) pts.push(lv.vx[i], lv.vy[i]);
    pts.push(x1, lv.yc(x1));

    const half = lv.half;
    const topLine = new Path2D();
    const botLine = new Path2D();
    const topPoly = new Path2D();
    const botPoly = new Path2D();
    const n = pts.length / 2;
    for (let j = 0; j < n; j++) {
      const X = sx(pts[2 * j]);
      const yt = sy(pts[2 * j + 1] + half);
      const yb = sy(pts[2 * j + 1] - half);
      if (j === 0) {
        topLine.moveTo(X, yt);
        botLine.moveTo(X, yb);
        topPoly.moveTo(X, -60);
        botPoly.moveTo(X, H + 60);
      } else {
        topLine.lineTo(X, yt);
        botLine.lineTo(X, yb);
      }
      topPoly.lineTo(X, yt);
      botPoly.lineTo(X, yb);
    }
    const lastX = sx(pts[2 * (n - 1)]);
    topPoly.lineTo(lastX, -60);
    topPoly.closePath();
    botPoly.lineTo(lastX, H + 60);
    botPoly.closePath();

    // block grid
    const grid = new Path2D();
    const gx0 = Math.floor(camX / UNIT) * UNIT;
    for (let gx = gx0; gx < camX + viewW + UNIT; gx += UNIT) {
      const X = sx(gx);
      grid.moveTo(X, 0);
      grid.lineTo(X, H);
    }
    const gy0 = Math.floor((camY - H / scale / 2) / UNIT) * UNIT;
    for (let gy = gy0; gy < camY + H / scale / 2 + UNIT; gy += UNIT) {
      const Y = sy(gy);
      grid.moveTo(0, Y);
      grid.lineTo(this.w, Y);
    }

    const solid = `hsl(${hue}, 55%, ${5 + pulse * 2}%)`;
    const innerGlow = `hsla(${hue}, 100%, 62%, ${0.16 + pulse * 0.22})`;
    const gridCol = `hsla(${hue}, 70%, 65%, 0.07)`;
    const edgeCol = `hsl(${hue}, 100%, ${72 + pulse * 18}%)`;
    const outerGlow = `hsla(${hue}, 100%, 65%, ${0.22 + pulse * 0.2})`;

    for (const [poly, line] of [
      [topPoly, topLine],
      [botPoly, botLine],
    ] as const) {
      c.fillStyle = solid;
      c.fill(poly);
      c.save();
      c.clip(poly);
      c.strokeStyle = gridCol;
      c.lineWidth = 1;
      c.stroke(grid);
      c.lineWidth = 1.6 * UNIT * scale;
      c.strokeStyle = innerGlow;
      c.lineJoin = "miter";
      c.miterLimit = 8;
      c.stroke(line);
      c.lineWidth = 0.55 * UNIT * scale;
      c.strokeStyle = `hsla(${hue}, 100%, 70%, ${0.25 + pulse * 0.25})`;
      c.stroke(line);
      c.restore();
    }
    c.lineJoin = "miter";
    c.miterLimit = 8;
    for (const line of [topLine, botLine]) {
      c.lineWidth = 0.42 * UNIT * scale;
      c.strokeStyle = outerGlow;
      c.stroke(line);
      c.lineWidth = Math.max(2, 0.14 * UNIT * scale);
      c.strokeStyle = edgeCol;
      c.stroke(line);
    }
  }

  private drawPortal(
    c: CanvasRenderingContext2D,
    p: Portal,
    sx: (x: number) => number,
    sy: (y: number) => number,
    t: number
  ) {
    const lv = this.level;
    const scale = this.scale;
    const sp = SPEEDS[p.speed];
    const cx = sx(p.x);
    const cy = sy(p.y);
    const ph = Math.max(4.4 * UNIT, lv.gap + 2.6 * UNIT) * scale;
    const pw = 1.1 * UNIT * scale;
    const u = UNIT * scale;
    c.save();
    c.translate(cx, cy);

    // pass ring
    const since = t - p.t;
    if (since > 0 && since < 0.5) {
      const k = since / 0.5;
      c.globalAlpha = 1 - k;
      c.lineWidth = 0.3 * u;
      c.strokeStyle = sp.color;
      c.beginPath();
      c.ellipse(0, 0, pw * (0.5 + k * 1.6), ph * (0.5 + k * 0.25), 0, 0, Math.PI * 2);
      c.stroke();
      c.globalAlpha = 1;
    }

    // glow
    c.globalAlpha = 0.28;
    c.lineWidth = 0.55 * u;
    c.strokeStyle = sp.color;
    c.beginPath();
    c.ellipse(0, 0, pw * 0.5, ph * 0.5, 0, 0, Math.PI * 2);
    c.stroke();
    // body
    c.globalAlpha = 0.22;
    c.fillStyle = sp.color;
    c.fill();
    c.globalAlpha = 1;
    c.lineWidth = 0.2 * u;
    c.stroke();
    c.lineWidth = 0.06 * u;
    c.strokeStyle = "#ffffff";
    c.beginPath();
    c.ellipse(0, 0, pw * 0.5 - 0.17 * u, ph * 0.5 - 0.17 * u, 0, 0, Math.PI * 2);
    c.stroke();

    // chevrons
    const n = sp.chevrons;
    const stepY = 0.82 * u;
    const startY = (-(n - 1) * stepY) / 2;
    const sgn = sp.forward ? 1 : -1;
    c.strokeStyle = "#ffffff";
    c.lineWidth = 0.17 * u;
    c.lineCap = "round";
    c.lineJoin = "round";
    for (let i = 0; i < n; i++) {
      const y = startY + i * stepY;
      c.beginPath();
      c.moveTo(-0.24 * u * sgn, y - 0.34 * u);
      c.lineTo(0.2 * u * sgn, y);
      c.lineTo(-0.24 * u * sgn, y + 0.34 * u);
      c.stroke();
    }
    c.lineCap = "butt";

    // label
    c.font = `${Math.max(14, 0.78 * u)}px ${FONT}`;
    c.textAlign = "center";
    c.lineWidth = 4;
    c.strokeStyle = "rgba(0,0,0,0.6)";
    c.strokeText(sp.label, 0, -ph / 2 - 0.35 * u);
    c.fillStyle = sp.color;
    c.fillText(sp.label, 0, -ph / 2 - 0.35 * u);
    c.restore();
  }

  private drawSizePortal(
    c: CanvasRenderingContext2D,
    p: SizePortal,
    sx: (x: number) => number,
    sy: (y: number) => number,
    t: number
  ) {
    const lv = this.level;
    const u = UNIT * this.scale;
    const col = p.mini ? MINI_COLOR : NORMAL_COLOR;
    const cx = sx(p.x);
    const cy = sy(p.y);
    const ph = Math.max(3.4 * UNIT, lv.gap + 1.5 * UNIT) * this.scale;
    const pw = 1.35 * u;
    c.save();
    c.translate(cx, cy);

    const since = t - p.t;
    if (since > 0 && since < 0.5) {
      const k = since / 0.5;
      c.globalAlpha = 1 - k;
      c.lineWidth = 0.3 * u;
      c.strokeStyle = col;
      c.beginPath();
      c.ellipse(0, 0, pw * (0.5 + k * 1.6), ph * (0.5 + k * 0.25), 0, 0, Math.PI * 2);
      c.stroke();
      c.globalAlpha = 1;
    }

    // glow + body (squat ellipse so it can't be mistaken for a speed portal)
    c.globalAlpha = 0.28;
    c.lineWidth = 0.55 * u;
    c.strokeStyle = col;
    c.beginPath();
    c.ellipse(0, 0, pw * 0.5, ph * 0.5, 0, 0, Math.PI * 2);
    c.stroke();
    c.globalAlpha = 0.2;
    c.fillStyle = col;
    c.fill();
    c.globalAlpha = 1;
    c.lineWidth = 0.2 * u;
    c.stroke();
    c.lineWidth = 0.06 * u;
    c.strokeStyle = "#ffffff";
    c.beginPath();
    c.ellipse(0, 0, pw * 0.5 - 0.17 * u, ph * 0.5 - 0.17 * u, 0, 0, Math.PI * 2);
    c.stroke();

    // arrows: mini = pointing together, normal = pointing apart
    c.strokeStyle = "#ffffff";
    c.lineWidth = 0.17 * u;
    c.lineCap = "round";
    c.lineJoin = "round";
    const inward = p.mini ? 1 : -1;
    for (const side of [-1, 1]) {
      const yTip = side * (p.mini ? 0.5 : 1.05) * u;
      const yBase = yTip + side * inward * 0.5 * u;
      c.beginPath();
      c.moveTo(-0.34 * u, yBase);
      c.lineTo(0, yTip);
      c.lineTo(0.34 * u, yBase);
      c.stroke();
    }
    // little wave icons showing the size change
    c.fillStyle = "#ffffff";
    const ic = (p.mini ? 0.22 : 0.4) * u;
    c.beginPath();
    c.moveTo(ic * 1.0, 0);
    c.lineTo(-ic * 0.72, -ic * 0.66);
    c.lineTo(-ic * 0.34, 0);
    c.lineTo(-ic * 0.72, ic * 0.66);
    c.closePath();
    c.fill();
    c.lineCap = "butt";

    c.font = `${Math.max(13, 0.7 * u)}px ${FONT}`;
    c.textAlign = "center";
    c.lineWidth = 4;
    c.strokeStyle = "rgba(0,0,0,0.6)";
    const label = p.mini ? "MINI" : "NORMAL";
    c.strokeText(label, 0, -ph / 2 - 0.35 * u);
    c.fillStyle = col;
    c.fillText(label, 0, -ph / 2 - 0.35 * u);
    c.restore();
  }

  private drawPlayer(c: CanvasRenderingContext2D, x: number, y: number, ang: number, scale: number) {
    const u = scale * UNIT * 0.66;
    c.save();
    c.translate(x, y);
    c.rotate(ang);
    const body = (k: number) => {
      c.beginPath();
      c.moveTo(1.0 * u * k, 0);
      c.lineTo(-0.72 * u * k, -0.66 * u * k);
      c.lineTo(-0.34 * u * k, 0);
      c.lineTo(-0.72 * u * k, 0.66 * u * k);
      c.closePath();
    };
    // glow
    c.shadowColor = this.crashing ? "#ff4d4d" : PLAYER_COLOR;
    c.shadowBlur = 16;
    body(1);
    c.fillStyle = this.crashing ? "#ff4d4d" : PLAYER_COLOR;
    c.fill();
    c.shadowBlur = 0;
    c.lineWidth = Math.max(2, 0.12 * u);
    c.strokeStyle = "#04121a";
    c.lineJoin = "round";
    c.stroke();
    body(0.56);
    c.fillStyle = this.crashing ? "#ffd0d0" : PLAYER_COLOR2;
    c.fill();
    c.restore();
  }

  private drawHud(c: CanvasRenderingContext2D, t: number) {
    const lv = this.level;
    const W = this.w;
    const H = this.h;
    const pct = Math.max(0, Math.min(1, t / lv.endTime));

    // progress bar
    const narrow = W < 700;
    const bw = narrow ? Math.max(60, W - 118 - 150) : Math.min(520, W * 0.46);
    const bx = narrow ? 118 : (W - bw) / 2;
    const by = 16;
    c.fillStyle = "rgba(0,0,0,0.45)";
    roundRect(c, bx, by, bw, 11, 6);
    c.fill();
    if (pct > 0) {
      c.fillStyle = lv.diff.color;
      roundRect(c, bx, by, Math.max(10, bw * pct), 11, 6);
      c.fill();
    }
    c.strokeStyle = "rgba(255,255,255,0.35)";
    c.lineWidth = 1.5;
    roundRect(c, bx, by, bw, 11, 6);
    c.stroke();
    c.font = `20px ${FONT}`;
    c.textAlign = "left";
    c.fillStyle = "#fff";
    c.strokeStyle = "rgba(0,0,0,0.6)";
    c.lineWidth = 4;
    const txt = `${Math.floor(pct * 100)}%`;
    c.strokeText(txt, bx + bw + 12, by + 14);
    c.fillText(txt, bx + bw + 12, by + 14);

    // speed badge
    const sp = SPEEDS[lv.speedIdAt(Math.max(0, t))];
    const bwid = 70;
    const bxr = W - bwid - 16;
    c.fillStyle = "rgba(0,0,0,0.5)";
    roundRect(c, bxr, 14, bwid, 32, 10);
    c.fill();
    c.strokeStyle = sp.color;
    c.lineWidth = 2.5;
    roundRect(c, bxr, 14, bwid, 32, 10);
    c.stroke();
    c.font = `20px ${FONT}`;
    c.textAlign = "center";
    c.fillStyle = sp.color;
    c.fillText(sp.label, bxr + bwid / 2, 37);

    if (this.mini) {
      c.fillStyle = "rgba(0,0,0,0.5)";
      roundRect(c, bxr, 52, bwid, 26, 9);
      c.fill();
      c.strokeStyle = MINI_COLOR;
      c.lineWidth = 2.2;
      roundRect(c, bxr, 52, bwid, 26, 9);
      c.stroke();
      c.font = `16px ${FONT}`;
      c.textAlign = "center";
      c.fillStyle = MINI_COLOR;
      c.fillText("MINI", bxr + bwid / 2, 71);
    }

    // mode tag
    if (this.mode !== "play") {
      c.font = `15px ${FONT}`;
      c.textAlign = "center";
      c.fillStyle = this.mode === "auto" ? "#ffe14d" : "#b66bff";
      c.fillText(this.mode === "auto" ? "AUTOPLAY" : this.crashing ? "NO-CLIP · CRASHING" : "NO-CLIP", bx + bw / 2, by + 36);
    }

    // attempt text scrolling with the world
    const sx0 = (lv.X(this.startTime) + 4 * UNIT - this.camX) * this.scale;
    if (sx0 > -300 && sx0 < W + 300) {
      c.font = `${Math.max(34, 1.9 * UNIT * this.scale)}px ${FONT}`;
      c.textAlign = "center";
      c.lineWidth = 8;
      c.strokeStyle = "rgba(0,0,0,0.4)";
      c.fillStyle = "rgba(255,255,255,0.88)";
      const label = `Attempt ${this.attempt}`;
      c.strokeText(label, sx0, H * 0.24);
      c.fillText(label, sx0, H * 0.24);
    }

    // pre-roll hint
    if (this.state === "running" && this.lastT < this.startTime && this.mode !== "auto") {
      c.font = `${Math.max(18, 0.8 * UNIT * this.scale)}px ${FONT}`;
      c.textAlign = "center";
      c.fillStyle = "rgba(255,255,255,0.9)";
      c.strokeStyle = "rgba(0,0,0,0.5)";
      c.lineWidth = 5;
      const msg = "Hold = up · Release = down";
      c.strokeText(msg, W * PLAYER_FRAC + 60, H * 0.72);
      c.fillText(msg, W * PLAYER_FRAC + 60, H * 0.72);
      const d0 = lv.dirAtX(lv.X(this.startTime) + 0.5);
      const msg2 = d0 > 0 ? "▲ The path starts going UP – hold!" : "▼ The path starts going DOWN – let go";
      c.font = `${Math.max(16, 0.7 * UNIT * this.scale)}px ${FONT}`;
      c.fillStyle = d0 > 0 ? "#ffe14d" : "#38f2ff";
      const y2 = H * 0.72 + Math.max(30, 1.2 * UNIT * this.scale);
      c.strokeText(msg2, W * PLAYER_FRAC + 60, y2);
      c.fillText(msg2, W * PLAYER_FRAC + 60, y2);
    }

    if (this.state === "dead") {
      const pc = Math.floor(Math.min(100, (this.lastT / lv.endTime) * 100));
      c.font = `${Math.max(30, 1.6 * UNIT * this.scale)}px ${FONT}`;
      c.textAlign = "center";
      c.lineWidth = 8;
      c.strokeStyle = "rgba(0,0,0,0.6)";
      c.fillStyle = "#ff5a5a";
      c.strokeText(`Crashed at ${pc}%`, W / 2, H * 0.5);
      c.fillText(`Crashed at ${pc}%`, W / 2, H * 0.5);
    }
  }
}

function particlesKeepSparks(p: Particle[]): Particle[] {
  return p.filter((x) => x.vr === 0).slice(-40);
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}
