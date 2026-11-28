import { useCallback, useMemo, useRef, useState } from "react";
import { Home } from "./components/Home";
import { Lobby, type LevelRecord as Rec } from "./components/Lobby";
import { GameView } from "./components/GameView";
import { Editor } from "./components/Editor";
import { HeroWave } from "./components/HeroWave";
import { DIFFICULTIES, buildLevel, generateSpec, type DiffId, type LevelSpec, type MiniFreq, type PortalFreq } from "./lib/levelGen";
import { createAudioContext, loadDemoSong, loadSongFromFile, type Song } from "./lib/song";
import type { PlayMode } from "./lib/engine";

type Phase = "home" | "analyzing" | "lobby" | "editor" | "playing";

export default function App() {
  const [phase, setPhase] = useState<Phase>("home");
  const [song, setSong] = useState<Song | null>(null);
  const [progress, setProgress] = useState({ p: 0, label: "" });
  const [error, setError] = useState<string | null>(null);
  const [diffId, setDiffIdRaw] = useState<DiffId>("hard");
  const [portalFreq, setPortalFreqRaw] = useState<PortalFreq>("normal");
  const [miniFreq, setMiniFreqRaw] = useState<MiniFreq>("normal");
  const [sync, setSyncRaw] = useState(100);
  const [mode, setMode] = useState<PlayMode>("play");
  /** the hand-edited level, if any. Changing a generator option throws it away. */
  const [customSpec, setCustomSpec] = useState<LevelSpec | null>(null);
  const [returnTo, setReturnTo] = useState<"lobby" | "editor">("lobby");
  const [testMode, setTestMode] = useState<PlayMode | null>(null);
  const setDiffId = (v: DiffId) => {
    setDiffIdRaw(v);
    setCustomSpec(null);
  };
  const setPortalFreq = (v: PortalFreq) => {
    setPortalFreqRaw(v);
    setCustomSpec(null);
  };
  const setMiniFreq = (v: MiniFreq) => {
    setMiniFreqRaw(v);
    setCustomSpec(null);
  };
  const setSync = (v: number) => {
    setSyncRaw(v);
    setCustomSpec(null);
  };
  const [startTime, setStartTime] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const [records, setRecords] = useState<{ [k: string]: Rec }>({});
  const actxRef = useRef<AudioContext | null>(null);

  const getCtx = () => {
    if (!actxRef.current) actxRef.current = createAudioContext();
    return actxRef.current;
  };

  const run = useCallback(async (job: (ctx: AudioContext, cb: (p: number, l: string) => void) => Promise<Song>) => {
    setError(null);
    setProgress({ p: 0, label: "Starting…" });
    setPhase("analyzing");
    try {
      const ctx = getCtx();
      await ctx.resume().catch(() => undefined);
      const s = await job(ctx, (p, label) => setProgress({ p, label }));
      setSong(s);
      setCustomSpec(null);
      setStartTime(0);
      setRecords({});
      setPhase("lobby");
    } catch (e) {
      console.error(e);
      setError(
        e instanceof Error && e.message.includes("short")
          ? e.message
          : "Sorry, that file couldn't be decoded. Try a different MP3 (or WAV/OGG) file."
      );
      setPhase("home");
    }
  }, []);

  const onFile = (f: File) => run((ctx, cb) => loadSongFromFile(f, ctx, cb));
  const onDemo = () => run((ctx, cb) => loadDemoSong(ctx, cb));

  const diff = useMemo(() => DIFFICULTIES.find((d) => d.id === diffId)!, [diffId]);
  const baseSpec = useMemo(
    () => (song ? generateSpec(song.analysis, diff, portalFreq, miniFreq, sync) : null),
    [song, diff, portalFreq, miniFreq, sync]
  );
  const activeSpec = customSpec ?? baseSpec;
  const level = useMemo(() => (song && activeSpec ? buildLevel(song.analysis, diff, activeSpec) : null), [song, diff, activeSpec]);
  const playMode = testMode ?? mode;

  const key = song ? `${song.id}:${diffId}` : "";
  const onDeath = useCallback(
    (percent: number) => {
      if (playMode !== "play" || startTime > 0 || customSpec) return;
      setRecords((r) => {
        const cur = r[key] ?? { best: 0, done: false };
        const best = Math.max(cur.best, Math.floor(percent));
        return best === cur.best ? r : { ...r, [key]: { ...cur, best } };
      });
    },
    [playMode, startTime, key, customSpec]
  );
  const onComplete = useCallback(() => {
    if (playMode !== "play" || startTime > 0 || customSpec) return;
    setRecords((r) => ({ ...r, [key]: { best: 100, done: true } }));
  }, [playMode, startTime, key, customSpec]);

  return (
    <div className="h-full w-full overflow-y-auto bg-ink">
      {phase === "home" && <Home error={error} onFile={onFile} onDemo={onDemo} />}

      {phase === "analyzing" && (
        <div className="bg-grid relative grid min-h-full place-items-center overflow-hidden px-6">
          <HeroWave className="pointer-events-none absolute inset-0 h-full w-full opacity-40" />
          <div className="relative w-full max-w-md rounded-3xl border border-white/10 bg-panel/90 p-8 text-center shadow-2xl backdrop-blur">
            <div className="mx-auto mb-5 flex h-14 items-end justify-center gap-1.5" aria-hidden>
              {Array.from({ length: 9 }).map((_, i) => (
                <span
                  key={i}
                  className="w-2 origin-bottom rounded-full bg-gradient-to-t from-[#38f2ff] to-[#ff3df0]"
                  style={{ height: "100%", animation: `eq 0.9s ease-in-out ${i * 0.09}s infinite alternate` }}
                />
              ))}
            </div>
            <style>{`@keyframes eq { from { transform: scaleY(0.2) } to { transform: scaleY(1) } }`}</style>
            <div className="font-display text-3xl text-white">Analysing your song…</div>
            <div className="mt-1 min-h-5 text-sm text-white/60">{progress.label}</div>
            <div className="mt-5 h-3 overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#38f2ff] via-[#b66bff] to-[#ff3df0] transition-[width] duration-200"
                style={{ width: `${Math.max(4, progress.p * 100)}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {phase === "lobby" && song && level && (
        <Lobby
          song={song}
          level={level}
          diffId={diffId}
          setDiffId={setDiffId}
          portalFreq={portalFreq}
          setPortalFreq={setPortalFreq}
          miniFreq={miniFreq}
          setMiniFreq={setMiniFreq}
          sync={sync}
          setSync={setSync}
          mode={mode}
          setMode={setMode}
          startTime={Math.min(startTime, level.endTime - 3)}
          setStartTime={setStartTime}
          volume={volume}
          setVolume={setVolume}
          records={records}
          edited={customSpec !== null}
          onEdit={() => setPhase("editor")}
          onResetEdit={() => setCustomSpec(null)}
          onPlay={() => {
            getCtx().resume().catch(() => undefined);
            setTestMode(null);
            setReturnTo("lobby");
            setPhase("playing");
          }}
          onChangeSong={() => {
            setSong(null);
            setPhase("home");
          }}
        />
      )}

      {phase === "editor" && song && level && baseSpec && activeSpec && actxRef.current && (
        <Editor
          key={song.id}
          song={song}
          diff={diff}
          audioCtx={actxRef.current}
          initial={activeSpec}
          base={baseSpec}
          edited={customSpec !== null}
          startTime={Math.min(startTime, level.endTime - 3)}
          setStartTime={setStartTime}
          onChange={setCustomSpec}
          onReset={() => setCustomSpec(null)}
          onExit={() => setPhase("lobby")}
          onTest={(m, t) => {
            getCtx().resume().catch(() => undefined);
            setStartTime(t);
            setTestMode(m);
            setReturnTo("editor");
            setPhase("playing");
          }}
        />
      )}

      {phase === "playing" && song && level && actxRef.current && (
        <GameView
          audioCtx={actxRef.current}
          buffer={song.buffer}
          analysis={song.analysis}
          level={level}
          mode={playMode}
          startTime={Math.min(startTime, level.endTime - 3)}
          volume={volume}
          songName={song.name}
          onExit={() => setPhase(returnTo)}
          onDeath={onDeath}
          onComplete={onComplete}
        />
      )}
    </div>
  );
}
