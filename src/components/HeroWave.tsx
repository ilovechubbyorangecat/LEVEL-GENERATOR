import { useEffect, useRef } from "react";

const COLORS = ["#3ea6ff", "#3dff7a", "#ff4fd8", "#ff3d3d", "#ffb02e"];
const LABELS = ["1×", "2×", "3×", "4×", "0.5×"];

/** Decorative animated wave corridor for the landing page. */
export function HeroWave({ className = "" }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current!;
    const c = cv.getContext("2d")!;
    let raf = 0;
    let w = 0;
    let h = 0;
    const resize = () => {
      const r = cv.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = r.width;
      h = r.height;
      cv.width = w * dpr;
      cv.height = h * dpr;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(cv);

    // deterministic infinite zig-zag
    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const verts: { x: number; y: number }[] = [{ x: -400, y: 0 }];
    let dir = 1;
    const extend = (to: number) => {
      while (verts[verts.length - 1].x < to) {
        const l = verts[verts.length - 1];
        const dx = 50 + rnd() * 110;
        const lim = h * 0.3;
        if (Math.abs(l.y + dir * dx) > lim) dir = -dir;
        verts.push({ x: l.x + dx, y: l.y + dir * dx });
        dir = -dir;
      }
    };
    const yAt = (x: number) => {
      let lo = 0;
      let hi = verts.length - 2;
      while (lo < hi) {
        const m = (lo + hi + 1) >> 1;
        if (verts[m].x <= x) lo = m;
        else hi = m - 1;
      }
      const a = verts[lo];
      const b = verts[lo + 1];
      return a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
    };

    const start = performance.now();
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const t = (now - start) / 1000;
      const speed = 260;
      const wx = t * speed;
      const camX = wx - w * 0.28;
      extend(camX + w + 300);
      while (verts.length > 3 && verts[2].x < camX - 300) verts.shift();
      const cy = h / 2;
      const gap = Math.max(70, h * 0.2);
      c.clearRect(0, 0, w, h);

      // corridor
      const line = (off: number) => {
        c.beginPath();
        let first = true;
        for (const v of verts) {
          const X = v.x - camX;
          if (X < -300 || X > w + 300) continue;
          if (first) {
            c.moveTo(X, cy + v.y + off);
            first = false;
          } else c.lineTo(X, cy + v.y + off);
        }
      };
      for (const off of [-gap / 2, gap / 2]) {
        line(off);
        c.lineWidth = 12;
        c.strokeStyle = "rgba(120,110,255,0.18)";
        c.stroke();
        line(off);
        c.lineWidth = 3;
        c.strokeStyle = "#a79bff";
        c.stroke();
      }

      // portals
      const pIdx = Math.floor(camX / 1500);
      for (let k = pIdx; k < pIdx + 4; k++) {
        const px = k * 1500 + 1200;
        const X = px - camX;
        if (X < -80 || X > w + 80) continue;
        const ci = ((k % COLORS.length) + COLORS.length) % COLORS.length;
        const Y = cy + yAt(px);
        c.save();
        c.translate(X, Y);
        c.strokeStyle = COLORS[ci];
        c.fillStyle = COLORS[ci] + "33";
        c.lineWidth = 5;
        c.beginPath();
        c.ellipse(0, 0, 17, gap * 0.95, 0, 0, Math.PI * 2);
        c.fill();
        c.stroke();
        c.fillStyle = "#fff";
        c.font = "20px 'Lilita One', sans-serif";
        c.textAlign = "center";
        c.fillText(LABELS[ci], 0, -gap * 0.95 - 10);
        c.restore();
      }

      // trail + wave
      const y = yAt(wx);
      const trailStart = wx - 420;
      const grad = c.createLinearGradient(trailStart - camX, 0, wx - camX, 0);
      grad.addColorStop(0, "rgba(56,242,255,0)");
      grad.addColorStop(1, "rgba(56,242,255,1)");
      c.beginPath();
      c.moveTo(trailStart - camX, cy + yAt(trailStart));
      for (const v of verts) if (v.x > trailStart && v.x < wx) c.lineTo(v.x - camX, cy + v.y);
      c.lineTo(wx - camX, cy + y);
      c.lineWidth = 8;
      c.strokeStyle = grad;
      c.stroke();
      const slope = yAt(wx + 2) - yAt(wx - 2) > 0 ? 1 : -1;
      c.save();
      c.translate(wx - camX, cy + y);
      c.rotate(slope * (Math.PI / 4));
      c.shadowColor = "#38f2ff";
      c.shadowBlur = 18;
      c.beginPath();
      c.moveTo(18, 0);
      c.lineTo(-13, -12);
      c.lineTo(-6, 0);
      c.lineTo(-13, 12);
      c.closePath();
      c.fillStyle = "#38f2ff";
      c.fill();
      c.shadowBlur = 0;
      c.lineWidth = 2.5;
      c.strokeStyle = "#04121a";
      c.stroke();
      c.beginPath();
      c.moveTo(10, 0);
      c.lineTo(-7, -6.6);
      c.lineTo(-3.5, 0);
      c.lineTo(-7, 6.6);
      c.closePath();
      c.fillStyle = "#ff3df0";
      c.fill();
      c.restore();
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return <canvas ref={ref} className={className} />;
}
