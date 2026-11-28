import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Engine, type EngineEvent, type PlayMode } from "../lib/engine";
import type { Analysis } from "../lib/audioAnalysis";
import type { Level } from "../lib/levelGen";

interface Props {
  audioCtx: AudioContext;
  buffer: AudioBuffer;
  analysis: Analysis;
  level: Level;
  mode: PlayMode;
  startTime: number;
  volume: number;
  songName: string;
  onExit: () => void;
  onDeath: (percent: number) => void;
  onComplete: () => void;
}

export function GameView(p: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const [paused, setPaused] = useState(false);
  const [done, setDone] = useState(false);
  const [attempts, setAttempts] = useState(1);
  const cb = useRef({ onDeath: p.onDeath, onComplete: p.onComplete });
  cb.current = { onDeath: p.onDeath, onComplete: p.onComplete };

  useEffect(() => {
    const canvas = canvasRef.current!;
    setPaused(false);
    setDone(false);
    const engine = new Engine({
      canvas,
      audioCtx: p.audioCtx,
      buffer: p.buffer,
      analysis: p.analysis,
      level: p.level,
      mode: p.mode,
      startTime: p.startTime,
      volume: p.volume,
      onEvent: (e: EngineEvent) => {
        if (e.type === "pause") setPaused(true);
        else if (e.type === "resume") setPaused(false);
        else if (e.type === "attempt") setAttempts(e.attempt ?? 1);
        else if (e.type === "death") cb.current.onDeath(e.percent ?? 0);
        else if (e.type === "complete") {
          cb.current.onComplete();
          setTimeout(() => setDone(true), 900);
        }
      },
    });
    engineRef.current = engine;
    engine.start();

    const down = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") {
        e.preventDefault();
        if (!e.repeat) {
          engine.press();
          engine.setHold(true);
        }
      } else if (e.code === "Escape" || e.code === "KeyP") {
        e.preventDefault();
        if (engine.state === "paused") engine.resume();
        else engine.pause();
      } else if (e.code === "KeyR" && !e.repeat) {
        engine.restart();
        setDone(false);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") engine.setHold(false);
    };
    const pup = () => engine.setHold(false);
    const vis = () => {
      if (document.hidden) engine.pause();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("pointerup", pup);
    window.addEventListener("pointercancel", pup);
    window.addEventListener("blur", pup);
    document.addEventListener("visibilitychange", vis);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("pointerup", pup);
      window.removeEventListener("pointercancel", pup);
      window.removeEventListener("blur", pup);
      document.removeEventListener("visibilitychange", vis);
      engine.destroy();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.audioCtx, p.buffer, p.analysis, p.level, p.mode, p.startTime]);

  useEffect(() => {
    engineRef.current?.setVolume(p.volume);
  }, [p.volume]);

  const stop = (e: ReactPointerEvent) => e.stopPropagation();

  return (
    <div
      className="fixed inset-0 touch-none select-none overflow-hidden bg-black"
      onPointerDown={() => {
        engineRef.current?.press();
        engineRef.current?.setHold(true);
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

      <div className="absolute left-3 top-3 flex gap-2" onPointerDown={stop}>
        <button
          aria-label="Pause"
          onClick={() => engineRef.current?.pause()}
          className="flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-black/45 text-lg text-white backdrop-blur transition hover:bg-black/70"
        >
          ❚❚
        </button>
        <button
          aria-label="Quit"
          onClick={p.onExit}
          className="flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-black/45 text-lg text-white backdrop-blur transition hover:bg-black/70"
        >
          ✕
        </button>
      </div>

      <div className="pointer-events-none absolute bottom-3 left-0 right-0 text-center text-[11px] text-white/40">
        {p.songName} · {p.level.diff.name} · Space / click / tap = up · Esc = pause · R = restart · attempt {attempts}
      </div>

      {paused && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/65 backdrop-blur-sm" onPointerDown={stop}>
          <div className="w-[min(92vw,380px)] animate-pop rounded-3xl border border-white/15 bg-[#120f33] p-7 text-center shadow-2xl">
            <div className="font-display gd-stroke text-5xl text-white">Paused</div>
            <div className="mt-6 grid gap-3">
              <button
                onClick={() => engineRef.current?.resume()}
                className="font-display rounded-2xl bg-gradient-to-b from-[#6dff9a] to-[#1fbf55] py-3 text-2xl text-[#052b12] shadow-[0_5px_0_#0e7a33] transition active:translate-y-[3px] active:shadow-[0_2px_0_#0e7a33]"
              >
                ▶ Resume
              </button>
              <button
                onClick={() => {
                  engineRef.current?.restart();
                  setDone(false);
                }}
                className="font-display rounded-2xl bg-gradient-to-b from-[#ffe97a] to-[#ffb400] py-3 text-2xl text-[#3a2600] shadow-[0_5px_0_#a36c00] transition active:translate-y-[3px] active:shadow-[0_2px_0_#a36c00]"
              >
                ↻ Restart
              </button>
              <button
                onClick={p.onExit}
                className="font-display rounded-2xl bg-gradient-to-b from-[#ff8a8a] to-[#e03a3a] py-3 text-2xl text-[#3a0505] shadow-[0_5px_0_#8c1717] transition active:translate-y-[3px] active:shadow-[0_2px_0_#8c1717]"
              >
                ✕ Back to menu
              </button>
            </div>
          </div>
        </div>
      )}

      {done && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/55 backdrop-blur-sm" onPointerDown={stop}>
          <div className="w-[min(92vw,430px)] animate-pop rounded-3xl border border-white/15 bg-[#120f33] p-7 text-center shadow-2xl">
            <div className="font-display gd-stroke text-5xl" style={{ color: "#ffe14d" }}>
              Level Complete!
            </div>
            <div className="mt-2 text-sm text-white/70">
              {p.level.diff.name} · {p.mode === "auto" ? "Autoplay" : p.mode === "noclip" ? "No-clip" : `${attempts} attempt${attempts === 1 ? "" : "s"}`}
            </div>
            <div className="mt-6 grid gap-3">
              <button
                onClick={() => {
                  engineRef.current?.restart();
                  setDone(false);
                }}
                className="font-display rounded-2xl bg-gradient-to-b from-[#6dff9a] to-[#1fbf55] py-3 text-2xl text-[#052b12] shadow-[0_5px_0_#0e7a33] transition active:translate-y-[3px] active:shadow-[0_2px_0_#0e7a33]"
              >
                ↻ Play again
              </button>
              <button
                onClick={p.onExit}
                className="font-display rounded-2xl bg-gradient-to-b from-[#9fb0ff] to-[#5a6cff] py-3 text-2xl text-[#0a0f3a] shadow-[0_5px_0_#2b36a8] transition active:translate-y-[3px] active:shadow-[0_2px_0_#2b36a8]"
              >
                Choose another difficulty
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
