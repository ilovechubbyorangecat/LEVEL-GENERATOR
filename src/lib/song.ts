import { analyzeAudio, mixToMono, type Analysis } from "./audioAnalysis";
import { makeDemoTrack } from "./demoTrack";

export interface Song {
  id: number;
  name: string;
  buffer: AudioBuffer;
  analysis: Analysis;
}

export type Progress = (p: number, label: string) => void;

let counter = 0;

export function createAudioContext(): AudioContext {
  const Ctor: typeof AudioContext =
    window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  return new Ctor({ latencyHint: "interactive" });
}

function decode(actx: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    const p = actx.decodeAudioData(data, resolve, reject);
    if (p && typeof p.catch === "function") p.catch(reject);
  });
}

async function analyseBuffer(buffer: AudioBuffer, onProgress: Progress): Promise<Analysis> {
  const chans: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
  const mono = mixToMono(chans);
  return analyzeAudio(mono, buffer.sampleRate, onProgress);
}

export async function loadSongFromFile(file: File, actx: AudioContext, onProgress: Progress): Promise<Song> {
  onProgress(0.01, "Reading file…");
  const ab = await file.arrayBuffer();
  onProgress(0.03, "Decoding audio…");
  const buffer = await decode(actx, ab);
  if (buffer.duration < 3) throw new Error("That clip is too short – try a track that is at least a few seconds long.");
  const analysis = await analyseBuffer(buffer, onProgress);
  return { id: ++counter, name: file.name.replace(/\.[^.]+$/, ""), buffer, analysis };
}

export async function loadDemoSong(actx: AudioContext, onProgress: Progress): Promise<Song> {
  onProgress(0.02, "Synthesising demo track…");
  await new Promise((r) => setTimeout(r, 30));
  const { data, sr } = makeDemoTrack(44100);
  const buffer = actx.createBuffer(1, data.length, sr);
  buffer.copyToChannel(data, 0);
  const analysis = await analyseBuffer(buffer, onProgress);
  return { id: ++counter, name: "Demo track · 140 BPM", buffer, analysis };
}

export function fmtTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}
