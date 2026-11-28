import { useRef, useState } from "react";
import { cn } from "../utils/cn";
import { HeroWave } from "./HeroWave";
import { Face } from "./Face";
import { DIFFICULTIES } from "../lib/levelGen";

interface Props {
  error: string | null;
  onFile: (f: File) => void;
  onDemo: () => void;
}

const STEPS = [
  { n: "1", title: "Drop an MP3", text: "We decode it right in your browser – nothing is uploaded anywhere.", color: "#38f2ff" },
  { n: "2", title: "We find the beat", text: "Onset detection + tempo tracking locate every kick, snare and the bar lines.", color: "#b66bff" },
  { n: "3", title: "Fly your song", text: "Turns land on the beat; speed portals and mini-wave portals appear when the energy shifts.", color: "#ff3df0" },
];

export function Home({ error, onFile, onDemo }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  return (
    <div className="bg-grid relative min-h-full overflow-hidden">
      <HeroWave className="pointer-events-none absolute inset-x-0 top-0 h-[560px] w-full opacity-70" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[560px] bg-gradient-to-b from-transparent via-transparent to-[#070616]" />

      <div className="relative mx-auto max-w-5xl px-5 pb-20 pt-10 sm:pt-16">
        <div className="text-center">
          <div className="mx-auto mb-5 inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/30 px-4 py-1.5 text-xs font-semibold tracking-wider text-white/70 backdrop-blur">
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#4dff7a]" /> BEAT-SYNCED WAVE LEVEL GENERATOR
          </div>
          <h1 className="font-display gd-stroke text-6xl leading-[0.95] text-white sm:text-8xl">
            <span className="neon-grad-text" style={{ textShadow: "none", filter: "drop-shadow(0 4px 0 rgba(0,0,0,0.6))" }}>WAVE</span> FORGE
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-white/70 sm:text-lg">
            Turn any song into a Geometry&nbsp;Dash <b className="text-white">wave</b> section. Every turn is placed on the music, speed and mini-wave portals fire on the
            beat, and a <b className="text-[#ffe14d]">sync meter</b> lets you choose how tight the grid is – from loose, human timing to perfectly quantised. Pick
            the difficulty from <span className="text-[#4dd2ff]">Easy</span> to <span className="text-[#ff3b5c]">Extreme Demon</span>.
          </p>
        </div>

        {/* drop zone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) onFile(f);
          }}
          className={cn(
            "mx-auto mt-10 max-w-2xl rounded-[28px] border-2 border-dashed p-8 text-center backdrop-blur transition sm:p-10",
            over ? "scale-[1.02] border-[#38f2ff] bg-[#38f2ff]/10" : "border-white/20 bg-panel/70"
          )}
        >
          <div className="mx-auto mb-4 grid h-16 w-16 animate-float place-items-center rounded-2xl bg-gradient-to-br from-[#38f2ff] to-[#b66bff] shadow-[0_0_40px_rgba(56,242,255,0.4)]">
            <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="#070616" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 18V5l12-2v13" />
              <circle cx="6" cy="18" r="3" fill="#070616" />
              <circle cx="18" cy="16" r="3" fill="#070616" />
            </svg>
          </div>
          <div className="font-display text-3xl text-white">{over ? "Drop it!" : "Drop your MP3 here"}</div>
          <div className="mt-1 text-sm text-white/55">or choose a file – MP3, WAV, OGG, M4A and FLAC all work</div>

          <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <button
              onClick={() => input.current?.click()}
              className="font-display w-full rounded-2xl px-8 py-3.5 text-2xl text-[#06260f] transition active:translate-y-[3px] sm:w-auto"
              style={{ background: "linear-gradient(180deg,#8dffb0,#2fd66a)", boxShadow: "0 6px 0 #0f8a3b, 0 12px 30px rgba(61,255,122,0.3)" }}
            >
              Choose MP3
            </button>
            <button
              onClick={onDemo}
              className="font-display w-full rounded-2xl border border-white/20 bg-white/5 px-6 py-3.5 text-xl text-white/90 transition hover:bg-white/10 sm:w-auto"
            >
              ▶ Try the demo track
            </button>
          </div>
          <input
            ref={input}
            type="file"
            accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onFile(f);
              e.target.value = "";
            }}
          />
          {error && (
            <div className="mx-auto mt-5 max-w-md rounded-xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-sm text-red-200" role="alert">
              {error}
            </div>
          )}
        </div>

        {/* steps */}
        <div className="mt-14 grid gap-4 sm:grid-cols-3">
          {STEPS.map((s) => (
            <div key={s.n} className="rounded-3xl border border-white/10 bg-panel/70 p-5 backdrop-blur">
              <div
                className="font-display mb-3 grid h-10 w-10 place-items-center rounded-xl text-xl text-[#070616]"
                style={{ background: s.color, boxShadow: `0 0 22px ${s.color}66` }}
              >
                {s.n}
              </div>
              <div className="font-display text-2xl text-white">{s.title}</div>
              <p className="mt-1 text-sm leading-relaxed text-white/60">{s.text}</p>
            </div>
          ))}
        </div>

        {/* difficulties */}
        <div className="mt-12 rounded-3xl border border-white/10 bg-panel/60 p-6 backdrop-blur">
          <div className="font-display mb-4 text-center text-2xl text-white/90">8 difficulties</div>
          <div className="grid grid-cols-4 gap-4 sm:grid-cols-8">
            {DIFFICULTIES.map((d, i) => (
              <div key={d.id} className="flex flex-col items-center text-center">
                <Face tier={i} color={d.color} size={54} />
                <div className="font-display mt-1 text-sm leading-tight" style={{ color: d.color }}>
                  {d.name}
                </div>
                <div className="text-[10px] text-white/40">{d.cps} turns/s</div>
              </div>
            ))}
          </div>
        </div>

        <p className="mt-10 text-center text-xs text-white/35">
          Everything runs locally in your browser · Speed portals use the real GD speeds (0.5× · 1× · 2× · 3× · 4×) · the mini wave flies 2× steeper
        </p>
      </div>
    </div>
  );
}
