import type { ReactNode } from "react";
import { cn } from "../utils/cn";
import { Face } from "./Face";
import { LevelMap } from "./LevelMap";
import { DIFFICULTIES, MINI_COLOR, SPEEDS, type DiffId, type Level, type MiniFreq, type PortalFreq } from "../lib/levelGen";
import { fmtTime, type Song } from "../lib/song";
import type { PlayMode } from "../lib/engine";

export interface LevelRecord {
  best: number;
  done: boolean;
}

interface Props {
  song: Song;
  level: Level;
  diffId: DiffId;
  setDiffId: (d: DiffId) => void;
  portalFreq: PortalFreq;
  setPortalFreq: (f: PortalFreq) => void;
  miniFreq: MiniFreq;
  setMiniFreq: (f: MiniFreq) => void;
  sync: number;
  setSync: (v: number) => void;
  mode: PlayMode;
  setMode: (m: PlayMode) => void;
  startTime: number;
  setStartTime: (t: number) => void;
  volume: number;
  setVolume: (v: number) => void;
  records: { [key: string]: LevelRecord };
  edited: boolean;
  onEdit: () => void;
  onResetEdit: () => void;
  onPlay: () => void;
  onChangeSong: () => void;
}

const MODES: { id: PlayMode; label: string; desc: string }[] = [
  { id: "play", label: "Play", desc: "Hold to go up, release to go down" },
  { id: "auto", label: "Watch", desc: "A bot flies the level perfectly" },
  { id: "noclip", label: "No-clip", desc: "Practice without dying" },
];

const FREQS: { id: PortalFreq; label: string }[] = [
  { id: "few", label: "Few" },
  { id: "normal", label: "Normal" },
  { id: "lots", label: "Lots" },
];

const MINI_FREQS: { id: MiniFreq; label: string }[] = [
  { id: "off", label: "Off" },
  { id: "few", label: "Few" },
  { id: "normal", label: "Normal" },
  { id: "lots", label: "Lots" },
];

function Card({ title, right, children, className }: { title: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-3xl border border-white/10 bg-panel/80 p-5 shadow-[0_10px_40px_rgba(0,0,0,0.35)] backdrop-blur", className)}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-display text-xl tracking-wide text-white/90">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

function Chip({ label, value, color }: { label: string; value: ReactNode; color?: string }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-white/45">{label}</div>
      <div className="font-display text-xl leading-tight" style={color ? { color } : undefined}>
        {value}
      </div>
    </div>
  );
}

/** how far the generated turns sit from the 16th-note grid, in milliseconds */
function turnOffset(turnTimes: number[], beatOffset: number, beatPeriod: number) {
  const slot = beatPeriod / 4;
  if (!turnTimes.length || !slot) return { avg: 0, max: 0 };
  let sum = 0;
  let worst = 0;
  for (const t of turnTimes) {
    const k = Math.round((t - beatOffset) / slot);
    const d = Math.abs(t - (beatOffset + k * slot)) * 1000;
    sum += d;
    worst = Math.max(worst, d);
  }
  return { avg: sum / turnTimes.length, max: worst };
}

export function Lobby(p: Props) {
  const { song, level } = p;
  const a = song.analysis;
  const diff = level.diff;
  const diffIndex = DIFFICULTIES.findIndex((d) => d.id === diff.id);
  const off = turnOffset(level.turnTimes, a.beatOffset, a.beatPeriod);

  return (
    <div className="bg-grid min-h-full">
      <div className="mx-auto max-w-6xl px-4 pb-16 pt-5 sm:px-6">
        {/* top bar */}
        <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br from-[#38f2ff] to-[#ff3df0] shadow-[0_0_24px_rgba(56,242,255,0.45)]">
              <svg viewBox="0 0 24 24" width="24" height="24">
                <path d="M3 17 L9 7 L13 15 L21 4" fill="none" stroke="#070616" strokeWidth="3" strokeLinejoin="miter" strokeLinecap="butt" />
              </svg>
            </div>
            <div>
              <div className="font-display text-2xl leading-none neon-grad-text">WAVE FORGE</div>
              <div className="text-[11px] text-white/50">MP3 → Geometry Dash wave</div>
            </div>
          </div>
          <button
            onClick={p.onChangeSong}
            className="rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-sm font-semibold text-white/80 transition hover:bg-white/10"
          >
            ♪ Change song
          </button>
        </header>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_410px]">
          {/* LEFT */}
          <div className="min-w-0 space-y-5">
            <Card
              title="Your song"
              right={
                <span
                  className={cn(
                    "rounded-full px-3 py-1 text-xs font-bold",
                    a.gridGood ? "bg-emerald-400/15 text-emerald-300" : "bg-amber-400/15 text-amber-300"
                  )}
                  title={a.gridGood ? "The beat grid matches the hits in the song" : "Tempo is loose – turns follow detected hits instead of a strict grid"}
                >
                  {a.gridGood ? "● Beat locked" : "● Loose tempo"}
                </span>
              }
            >
              <div className="font-display truncate text-3xl text-white" title={song.name}>
                {song.name}
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Chip label="Length" value={fmtTime(a.duration)} />
                <Chip label="Tempo" value={`${a.bpm.toFixed(1)} BPM`} color="#38f2ff" />
                <Chip label="Hits found" value={a.onsets.length} />
                <Chip label="Beat match" value={`${Math.round(a.gridConfidence * 100)}%`} color={a.gridGood ? "#4dff7a" : "#ffb02e"} />
              </div>
            </Card>

            <Card
              title="Level map"
              right={
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {p.startTime > 0 ? (
                    <button
                      onClick={() => p.setStartTime(0)}
                      className="rounded-lg bg-white/10 px-3 py-1 text-xs font-semibold text-white/85 hover:bg-white/20"
                    >
                      Start at {fmtTime(p.startTime)} · reset
                    </button>
                  ) : (
                    <span className="hidden text-xs text-white/45 sm:inline">Click the map to start from a bar</span>
                  )}
                  <button
                    onClick={p.onEdit}
                    className="font-display rounded-lg px-3 py-1 text-base text-[#2b2000] transition active:translate-y-px"
                    style={{ background: "linear-gradient(180deg,#ffe97a,#ffb400)", boxShadow: "0 3px 0 #a36c00" }}
                  >
                    ✎ Edit level
                  </button>
                </div>
              }
            >
              {p.edited && (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#ffe14d]/30 bg-[#ffe14d]/10 px-3 py-2 text-xs text-[#ffe14d]">
                  <span>
                    <b>Custom level</b> – you edited this one by hand. Changing difficulty, portal, mini or sync options will regenerate it.
                  </span>
                  <button onClick={p.onResetEdit} className="rounded-md bg-[#ffe14d]/20 px-2 py-1 font-bold hover:bg-[#ffe14d]/30">
                    Reset to generated
                  </button>
                </div>
              )}
              <LevelMap analysis={a} level={level} startTime={p.startTime} onPick={p.setStartTime} height={160} />
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-white/55">
                <span className="flex items-center gap-1.5">
                  <i className="inline-block h-2 w-4 rounded-sm" style={{ background: diff.color }} /> wave path
                </span>
                <span className="flex items-center gap-1.5">
                  <i className="inline-block h-2 w-4 rounded-sm bg-white/25" /> loudness
                </span>
                {SPEEDS.map((s) => (
                  <span key={s.id} className="flex items-center gap-1.5">
                    <i className="inline-block h-2 w-2 rounded-full" style={{ background: s.color }} />
                    <span style={{ color: s.color }}>{s.label}</span>
                  </span>
                ))}
                <span className="flex items-center gap-1.5">
                  <i className="inline-block h-2 w-4 rounded-sm" style={{ background: MINI_COLOR }} />
                  <span style={{ color: MINI_COLOR }}>mini wave</span>
                </span>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Chip label="Turns" value={level.stats.turns} />
                <Chip label="Taps / sec" value={level.stats.cps.toFixed(1)} />
                <Chip label="Speed portals" value={level.stats.portals} />
                <Chip label="Corridor" value={`${+(level.gap / 30).toFixed(1)} blk`} />
                <Chip
                  label="Mini wave"
                  value={level.stats.miniShare > 0 ? `${Math.round(level.stats.miniShare * 100)}%` : "None"}
                  color={level.stats.miniShare > 0 ? MINI_COLOR : undefined}
                />
                <div className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-white/45">Speeds</div>
                  <div className="font-display flex flex-wrap gap-x-2 text-xl leading-tight">
                    {level.stats.speedsUsed.map((s) => (
                      <span key={s} style={{ color: SPEEDS[s].color }}>
                        {SPEEDS[s].label}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </Card>

            <Card title="Options">
              <div className="grid gap-5 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-white/45">Mode</div>
                  <div className="grid grid-cols-3 gap-2">
                    {MODES.map((m) => (
                      <button
                        key={m.id}
                        onClick={() => p.setMode(m.id)}
                        className={cn(
                          "rounded-xl border px-3 py-2.5 text-left transition",
                          p.mode === m.id ? "border-[#38f2ff] bg-[#38f2ff]/15 text-white" : "border-white/10 bg-white/[0.03] text-white/70 hover:bg-white/[0.07]"
                        )}
                      >
                        <div className="font-display text-lg leading-none">{m.label}</div>
                        <div className="mt-1 hidden text-[11px] leading-snug text-white/50 sm:block">{m.desc}</div>
                      </button>
                    ))}
                  </div>
                  <div className="mt-1.5 text-[11px] text-white/45 sm:hidden">{MODES.find((m) => m.id === p.mode)?.desc}</div>
                </div>
                <div>
                  <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-white/45">Speed portals</div>
                  <div className="grid grid-cols-3 gap-2">
                    {FREQS.map((f) => (
                      <button
                        key={f.id}
                        onClick={() => p.setPortalFreq(f.id)}
                        className={cn(
                          "rounded-xl border py-2 text-sm font-semibold transition",
                          p.portalFreq === f.id ? "border-[#ff3df0] bg-[#ff3df0]/15 text-white" : "border-white/10 bg-white/[0.03] text-white/65 hover:bg-white/[0.07]"
                        )}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-white/45">Mini wave portals</div>
                  <div className="grid grid-cols-4 gap-2">
                    {MINI_FREQS.map((f) => (
                      <button
                        key={f.id}
                        onClick={() => p.setMiniFreq(f.id)}
                        className={cn(
                          "rounded-xl border py-2 text-sm font-semibold transition",
                          p.miniFreq === f.id ? "text-white" : "border-white/10 bg-white/[0.03] text-white/65 hover:bg-white/[0.07]"
                        )}
                        style={p.miniFreq === f.id ? { borderColor: MINI_COLOR, background: MINI_COLOR + "26" } : undefined}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-white/45">
                    <span>Beat sync</span>
                    <span className="font-display text-base tracking-normal text-[#ffe14d]">{p.sync}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={p.sync}
                    onChange={(e) => p.setSync(parseInt(e.target.value, 10))}
                    aria-label="Beat sync"
                    className="h-9 w-full"
                    style={{ accentColor: "#ffe14d" }}
                  />
                  <div className="flex items-center justify-between text-[10px] text-white/40">
                    <span>0 · right on the hit (human timing)</span>
                    <span>100 · every turn on the beat grid</span>
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/10">
                      <div
                        className="h-full rounded-full transition-[width] duration-200"
                        style={{
                          width: `${Math.max(2, Math.min(100, (off.avg / 40) * 100))}%`,
                          background: off.avg < 1 ? "#4dff7a" : off.avg < 6 ? "#ffe14d" : "#ff5a5a",
                        }}
                      />
                    </div>
                    <span className="font-display shrink-0 text-sm text-white/70">
                      {off.avg < 0.05 ? "0.0" : off.avg.toFixed(1)} ms
                    </span>
                  </div>
                  <div className="text-[10px] text-white/40">
                    {off.avg < 1
                      ? "This song already sits on the beat grid, so the meter barely moves."
                      : `Turns sit ${off.avg.toFixed(1)} ms from the beat on average, ${off.max.toFixed(0)} ms at worst.`}
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-white/45">
                    <span>Volume</span>
                    <span className="text-white/60">{Math.round(p.volume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={p.volume}
                    onChange={(e) => p.setVolume(parseFloat(e.target.value))}
                    className="h-10 w-full"
                  />
                </div>
              </div>
            </Card>
          </div>

          {/* RIGHT */}
          <div className="min-w-0 space-y-4 lg:sticky lg:top-4 lg:self-start">
            <Card title="Difficulty">
              <div className="grid gap-2">
                {DIFFICULTIES.map((d, i) => {
                  const sel = d.id === p.diffId;
                  const rec = p.records[`${song.id}:${d.id}`];
                  return (
                    <button
                      key={d.id}
                      onClick={() => p.setDiffId(d.id)}
                      className={cn(
                        "group flex items-center gap-3 rounded-2xl border px-3 py-2 text-left transition",
                        sel ? "bg-white/10" : "border-white/10 bg-white/[0.025] hover:bg-white/[0.07]"
                      )}
                      style={sel ? { borderColor: d.color, boxShadow: `0 0 0 1px ${d.color}, 0 0 26px ${d.color}44` } : undefined}
                    >
                      <div className={cn("shrink-0 transition-transform", sel ? "scale-110" : "group-hover:scale-105")}>
                        <Face tier={i} color={d.color} size={46} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-display text-xl leading-none" style={{ color: d.color }}>
                          {d.name}
                        </div>
                        <div className="mt-1 truncate text-[11px] text-white/50">{d.blurb}</div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="font-display text-base leading-none text-[#ffe14d]">
                          {d.stars} <span className="text-sm">★</span>
                        </div>
                        <div className="mt-1 text-[10px] text-white/45">
                          {d.gapBlocks} gap · {d.cps}/s
                        </div>
                        {rec && (
                          <div className={cn("mt-0.5 text-[10px] font-bold", rec.done ? "text-emerald-300" : "text-white/60")}>
                            {rec.done ? "✓ Complete" : `Best ${rec.best}%`}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </Card>

            <button
              onClick={p.onPlay}
              className="font-display relative w-full overflow-hidden rounded-3xl py-5 text-4xl text-[#06260f] transition active:translate-y-[4px]"
              style={{
                background: "linear-gradient(180deg,#8dffb0 0%,#2fd66a 100%)",
                boxShadow: "0 7px 0 #0f8a3b, 0 14px 40px rgba(61,255,122,0.35)",
              }}
            >
              <span className="relative z-10">▶ {p.mode === "auto" ? "WATCH" : "PLAY"} {diff.name.toUpperCase()}</span>
            </button>
            <p className="px-2 text-center text-[11px] leading-relaxed text-white/45">
              Hold <b className="text-white/70">mouse / touch / Space / ↑</b> to fly up, release to dive. Every turn of the wave is placed on a beat of your song.
              Difficulty {diffIndex + 1}/8.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
