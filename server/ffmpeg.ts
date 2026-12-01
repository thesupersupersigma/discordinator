// Optional ffmpeg: still frames and sound out of videos and GIFs. Nothing needs it to be installed.
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";

/** File type by content, never by name or what the sender claims. `demuxer` is forced on ffmpeg. */
const TYPES: { test: (b: Buffer) => boolean; demuxer: string; ext: string; mime: string }[] = [
  { test: (b) => b.toString("latin1", 4, 8) === "ftyp", demuxer: "mov", ext: "mp4", mime: "video/mp4" },
  { test: (b) => b.readUInt32BE(0) === 0x1a45dfa3, demuxer: "matroska", ext: "webm", mime: "video/webm" },
  { test: (b) => b.toString("latin1", 0, 4) === "GIF8", demuxer: "gif", ext: "gif", mime: "image/gif" },
  { test: (b) => b.toString("latin1", 0, 4) === "OggS", demuxer: "ogg", ext: "ogg", mime: "audio/ogg" },
  { test: (b) => b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WAVE", demuxer: "wav", ext: "wav", mime: "audio/wav" },
  { test: (b) => b.toString("latin1", 0, 4) === "fLaC", demuxer: "flac", ext: "flac", mime: "audio/flac" },
  { test: (b) => b.toString("latin1", 0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && b[1] !== 0xd8), demuxer: "mp3", ext: "mp3", mime: "audio/mpeg" },
];
export type FileType = Omit<(typeof TYPES)[number], "test">;
export const fileType = (b: Buffer): FileType | null => (b.length > 12 && TYPES.find((t) => t.test(b))) || null;

function ffmpeg(args: string[], timeoutMs = 20_000): Promise<{ out: Buffer; err: string; ok: boolean }> {
  return new Promise((done) => {
    const p = spawn("ffmpeg", ["-hide_banner", "-nostdin", ...args], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const out: Buffer[] = [];
    let err = "";
    const timer = setTimeout(() => p.kill(), timeoutMs);
    p.stdout.on("data", (c: Buffer) => out.push(c));
    p.stderr.on("data", (c: Buffer) => (err = (err + c).slice(0, 20_000)));
    p.on("error", () => (clearTimeout(timer), done({ out: Buffer.alloc(0), err: "", ok: false })));
    p.on("close", (code) => (clearTimeout(timer), done({ out: Buffer.concat(out), err, ok: code === 0 })));
  });
}

export const findFfmpeg = async () => (await ffmpeg(["-version"], 5000)).ok;

// The files come from strangers. A forced demuxer + file-only protocols: one dressed up as a playlist can't make ffmpeg read other files or the network.
const input = (file: string, type: FileType) => ["-protocol_whitelist", "file", "-f", type.demuxer, "-i", file];

export async function probe(file: string, type: FileType): Promise<{ sec: number | null; hasAudio: boolean }> {
  const { err } = await ffmpeg(input(file, type)); // no output file, so it only prints what's inside
  const d = err.match(/Duration: (\d+):(\d+):([\d.]+)/);
  return { sec: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : null, hasAudio: /Stream #.*Audio:/.test(err) };
}

/** Up to `n` JPEGs spread from start to end. */
export async function frames(file: string, type: FileType, sec: number, n: number): Promise<Buffer[]> {
  const at = Array.from({ length: n }, (_, i) => (sec * 0.95 * i) / (n - 1));
  const shots = await Promise.all(at.map((t) =>
    ffmpeg(["-ss", t.toFixed(2), ...input(file, type), "-frames:v", "1", "-vf", "scale='min(1024,iw)':'min(1024,ih)':force_original_aspect_ratio=decrease", "-f", "image2pipe", "-c:v", "mjpeg", "-q:v", "4", "pipe:1"])));
  return shots.map((s) => s.out).filter((b) => b.length);
}

/** The sound as 16 kHz mono WAV, which every speech-to-text server takes. */
export async function wav(file: string, type: FileType, maxSec: number): Promise<Buffer | null> {
  const out = `${file}.wav`;
  const { ok } = await ffmpeg([...input(file, type), "-t", String(maxSec), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-y", out]);
  return ok ? readFile(out) : null;
}
